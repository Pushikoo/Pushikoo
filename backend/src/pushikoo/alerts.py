import asyncio
from datetime import timedelta
from uuid import uuid4

from pushikoo_sdk.markdown import escape
from sqlalchemy import delete, exists, null, or_, select, update

from .models import (
    Alert,
    AlertDelivery,
    AlertRecipient,
    FlowItem,
    FlowRun,
    Instance,
    SystemSettings,
)
from .rpc import Fault, now, prepare, send


async def issue(db, kind, message, *, plugin=None, iid=None, action_url=None):
    alert = Alert(
        id=uuid4(),
        kind=kind,
        title=kind.replace("_", " ").title(),
        message=message,
        plugin_name=plugin,
        instance_id=iid,
        action_url=action_url,
    )
    db.add(alert)
    await db.flush()
    dry = await db.scalar(select(SystemSettings.push_dry_run).with_for_update(read=True))
    for i in await db.scalars(select(Instance).join(AlertRecipient)):
        db.add(
            AlertDelivery(
                alert_id=alert.id,
                recipient_instance_id=i.id,
                recipient_label=f"{i.plugin_name}.{i.identifier}",
                status="dry_run" if dry else "pending",
                next_retry_at=null() if dry else now(),
            )
        )
    return alert


async def report(db, exc, node, default="node_failed"):
    code = exc.code if isinstance(exc, Fault) else default
    kind = (
        code
        if code in ("action_required", "plugin_offline", "config_invalid", "push_uncertain")
        else default
    )
    await issue(
        db,
        kind,
        str(exc),
        iid=node["instance_id"],
        plugin=node["plugin_name"],
        action_url=getattr(exc, "action_url", None),
    )


async def freeze_pending(db, state):
    # Caller holds the singleton settings lock. The latch is monotonic for a live run.
    live = FlowRun.status.in_(["running", "waiting"])
    await db.execute(update(FlowRun).where(live).values(push_dry_run=True))
    await db.execute(
        update(FlowItem)
        .where(FlowItem.run_id.in_(select(FlowRun.id).where(live)), FlowItem.status == "pending")
        .values(push_dry_run=True)
    )
    await db.execute(
        update(AlertDelivery)
        .where(
            AlertDelivery.status == "pending",
            or_(
                AlertDelivery.lease_id.is_(None),
                AlertDelivery.lease_id.not_in(list(state.sending_alerts)),
            ),
        )
        .values(status="dry_run", next_retry_at=None, lease_id=None, lease_until=None)
    )


async def claim(state, key, manual=False):
    async with state.sessions.begin() as db:
        dry = await db.scalar(select(SystemSettings.push_dry_run).with_for_update(read=True))
        d = await db.get(AlertDelivery, key, with_for_update=True)
        if not d or d.status in ("sent", "dry_run") or (d.lease_until and d.lease_until > now()):
            return None
        if not manual and (d.status != "pending" or d.next_retry_at > now()):
            return None
        if dry:
            d.status = "dry_run"
            d.next_retry_at = d.lease_id = d.lease_until = None
            return None
        d.status = "pending"
        d.lease_id = uuid4()
        d.lease_until = now() + timedelta(minutes=5)
        return d


async def notify(state, key, manual=False):
    d = await claim(state, key, manual)
    if not d:
        return
    iid = d.recipient_instance_id
    lock = state.locks[iid]
    error = None
    terminal = False
    try:
        await asyncio.wait_for(lock.acquire(), timeout=60)
        try:
            async with state.sessions() as db:
                a = await db.get(Alert, d.alert_id)
                if not a or not await db.get(AlertRecipient, iid):
                    raise Fault("Recipient removed")
                body = escape(a.message)
                if a.action_url:
                    body += "\n\n<" + a.action_url + ">"
                msg = {
                    "source_id": str(a.id),
                    "title": a.title,
                    "body": body,
                    "ts": a.created_at.isoformat(),
                }
            prepared = await prepare(state, iid, "/pusher/push", message=msg)
            async with state.sessions.begin() as db:
                dry = await db.scalar(
                    select(SystemSettings.push_dry_run).with_for_update(read=True)
                )
                row = await db.get(AlertDelivery, key, with_for_update=True)
                if not row or row.lease_id != d.lease_id:
                    return
                if dry:
                    row.status = "dry_run"
                    row.lease_id = row.lease_until = row.next_retry_at = None
                    return
                row.lease_until = now() + timedelta(seconds=prepared[-1] + 60)
                state.sending_alerts.add(d.lease_id)
            await send(state, "/pusher/push", prepared)
        finally:
            lock.release()
    except (TimeoutError, Fault, ValueError) as ex:
        error = str(ex) or "Recipient lock timeout"
        terminal = isinstance(ex, Fault) and not ex.retryable and ex.code != "plugin_offline"
    finally:
        state.sending_alerts.discard(d.lease_id)
    async with state.sessions.begin() as db:
        policy = await db.get(SystemSettings, 1)
        row = await db.get(AlertDelivery, key, with_for_update=True)
        if not row or row.lease_id != d.lease_id:
            return
        row.lease_id = row.lease_until = None
        row.last_error = error
        row.attempts += 1
        if error is None:
            row.status = "sent"
            row.sent_at = now()
            row.next_retry_at = None
        elif policy.push_dry_run:
            row.status = "dry_run"
            row.next_retry_at = None
        elif terminal or now() - row.created_at >= timedelta(hours=policy.warning_retry_max_hours):
            row.status = "failed"
            row.next_retry_at = None
        else:
            row.next_retry_at = now() + timedelta(
                minutes=(1, 5, 15, 30, 60)[min(4, row.attempts - 1)]
            )


async def dispatch_due(state):
    async with state.sessions() as db:
        ids = list(
            await db.scalars(
                select(AlertDelivery.id)
                .where(
                    AlertDelivery.status == "pending",
                    AlertDelivery.next_retry_at <= now(),
                    or_(AlertDelivery.lease_until.is_(None), AlertDelivery.lease_until <= now()),
                )
                .order_by(AlertDelivery.next_retry_at)
                .limit(100)
            )
        )
    for key in ids:
        if key not in state.delivering:
            state.delivering.add(key)
            state.spawn(notify(state, key)).add_done_callback(
                lambda _, k=key: state.delivering.discard(k)
            )


async def cleanup(state):
    async with state.sessions.begin() as db:
        await db.execute(
            delete(Alert).where(
                Alert.created_at < now() - timedelta(days=30),
                ~exists(
                    select(AlertDelivery.id).where(
                        AlertDelivery.alert_id == Alert.id, AlertDelivery.status == "pending"
                    )
                ),
            )
        )
