"""Event-based alert lifecycle, notification batching, and durable delivery."""

import asyncio
import re
from datetime import timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from pushikoo_sdk.markdown import escape
from sqlalchemy import case, delete, exists, func, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert

from .models import (
    Alert,
    AlertDelivery,
    AlertNotification,
    AlertNotificationEvent,
    AlertRecipient,
    Flow,
    FlowItem,
    FlowNode,
    FlowRun,
    Instance,
    Plugin,
    SourceRecord,
    SystemSettings,
)
from .rpc import Fault, now, prepare, send

MERGE_WINDOW = timedelta(seconds=60)
ESCALATION_AFTER = timedelta(minutes=10)
REMINDER_AFTER = timedelta(hours=6)
RETRY_ALERT_AFTER = timedelta(hours=1)
ABANDONED = "已放弃："
EVENT_RETENTION = timedelta(days=30)
ONE_SHOT_RETENTION = timedelta(hours=24)
FAILED_ROUNDS = 3
DUPLICATE_QUIET = timedelta(minutes=2)

KIND_SEVERITY = {
    "action_required": "critical",
    "fetch_failed": "critical",
    "node_failed": "critical",
    "duplicate_instance": "info",
    "image_degraded": "info",
}
PLUGIN_KINDS = {"plugin_offline", "config_invalid", "duplicate_instance"}
ONE_SHOT = {"push_uncertain", "duplicate_instance", "image_degraded"}
SUGGESTIONS = {
    "plugin_offline": "请检查插件容器是否在运行。",
    "config_invalid": "请打开插件配置并修正错误。",
    "action_required": "请按链接完成人工处理。",
    "fetch_failed": "请检查抓取插件和来源；临时失败会自动重试，最长 3 天。",
    "node_failed": "请检查流程执行记录；临时失败会自动重试，最长 24 小时。",
    "push_uncertain": "请检查推送插件的投递状态。",
    "duplicate_instance": "请停止多余的插件进程，只保留一个。",
    "image_degraded": "请检查图片来源或网络设置。",
}
NAMES = {
    "action_required": "需要人工处理",
    "plugin_offline": "插件离线",
    "config_invalid": "配置需修正",
    "fetch_failed": "抓取失败",
    "node_failed": "流程执行失败",
    "push_uncertain": "推送结果不确定",
    "duplicate_instance": "插件重复运行",
    "image_degraded": "图片处理降级",
}


def _severity(kind, iid=None, flow=None):
    if kind == "node_failed" and flow and not iid:
        return "normal"  # An aborted run, not a failing instance.
    return KIND_SEVERITY.get(kind, "normal")


def _merge_key(kind, plugin, iid, flow=None):
    if kind in PLUGIN_KINDS:
        target = plugin or "global"
    elif iid:
        target = f"instance:{iid}"
    elif flow:
        target = f"flow:{flow}"
    else:
        target = plugin or "global"
    return f"{kind}:{target}"


def _title(kind, severity="normal", count=1, resolved=False):
    name = NAMES[kind]
    prefix = "已恢复：" if resolved else ("【严重】" if severity == "critical" else "")
    return f"{prefix}{name}" if count == 1 else f"{prefix}{count} 个{name}"


async def _event_target(db, event):
    if event.instance_id:
        instance = await db.get(Instance, event.instance_id)
        return (
            f"{instance.plugin_name}.{instance.identifier}" if instance else str(event.instance_id)
        )
    if event.flow_id:
        flow = await db.get(Flow, event.flow_id)
        return f"流程 {flow.name}" if flow else f"流程 {event.flow_id}"
    return event.plugin_name or "主程序"


async def _notification_title(db, events, stage, severity):
    event = events[0]
    name = NAMES[event.kind]
    if len(events) > 1:
        subject = f"{len(events)} 个{name}"
    elif event.instance_id:
        subject = f"{name}（{await _event_target(db, event)}）"
    elif event.plugin_name:
        subject = f"{name}：{event.plugin_name}"
    elif event.flow_id:
        subject = f"{name}（{await _event_target(db, event)}）"
    else:
        subject = name
    if stage == "resolved":
        return f"已恢复：{subject}"
    if stage == "reminder":
        return f"仍未恢复：{subject}"
    if stage == "escalated":
        return f"【严重】{subject}超过 10 分钟"
    return subject


def _reason(message):
    return {
        "Three missed heartbeats": "连续三次心跳未收到",
        "Plugin unavailable": "插件不可用",
        "Plugin unreachable": "主程序无法连接插件，请检查插件地址和网络",
        "Plugin timed out": "插件请求超时",
        "Run or recovery timed out": "流程或恢复等待超时",
        "Two plugin processes keep replacing each other": "两个插件进程在交替登记",
        "Configuration needs repair": "配置不符合插件要求",
        "Configuration migration pending": "配置还没迁移到新版本，会自动重试",
        "Run aborted: stuck again after recovery": "流程恢复后再次卡住，已中止",
    }.get(message, message)


def _autolink(url):
    """A clickable link; bare URLs are text in pushikoo-md-1."""
    if re.fullmatch(r"[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*", url):
        return f"<{url}>"
    return escape(url)


def _line(alert, target, timezone="Asia/Shanghai", resolved=False, show_link=True):
    timestamp = alert.created_at.astimezone(ZoneInfo(timezone)).strftime("%m-%d %H:%M")
    target = escape(target)
    count = f"，累计 {alert.occurrence_count} 次" if alert.occurrence_count > 1 else ""
    reason = escape(_reason(alert.message))
    suffix = ""
    if resolved:
        seconds = max(0, int((alert.resolved_at - alert.created_at).total_seconds()))
        duration = f"{seconds // 3600} 小时" if seconds >= 3600 else f"{seconds // 60} 分钟"
        suffix = f"，已恢复，持续 {duration}"
    link = f" {_autolink(alert.action_url)}" if show_link and alert.action_url else ""
    return f"{target}：{timestamp}{count}，原因：{reason}{suffix}{link}"


async def _notification_text(db, events, stage, timezone):
    if not events:
        return ""
    kind = events[0].kind
    all_resolved = all(event.status == "resolved" for event in events)
    lines = []
    for event in events[:20]:
        lines.append(
            _line(
                event,
                await _event_target(db, event),
                timezone,
                resolved=stage == "resolved" or event.status == "resolved",
                show_link=not all_resolved,
            )
        )
    if len(events) > 20:
        lines.append(f"另有 {len(events) - 20} 个")
    if not all_resolved:
        lines.append(SUGGESTIONS[kind])
    elif kind in ("action_required", "fetch_failed", "node_failed"):
        lines.append("已放弃的内容不会自动补发。")
    return "\\\n".join(lines)


async def _recipients(db, severity, resolved=False):
    q = select(AlertRecipient, Instance).join(Instance)
    rows = await db.execute(q)
    return [
        (r, i)
        for r, i in rows
        if (not resolved or r.notify_resolved)
        and (severity == "critical" or r.min_severity == "normal")
    ]


async def _make_notification(db, events, stage):
    if not events:
        return None
    severity = "critical" if any(e.severity == "critical" for e in events) else events[0].severity
    # Good news is never urgent, unless something was lost on the way.
    if stage == "resolved" or all(
        e.status == "resolved" and not e.message.startswith(ABANDONED) for e in events
    ):
        severity = "normal"
    settings = await db.get(SystemSettings, 1)
    notification = AlertNotification(
        id=uuid4(),
        stage=stage,
        kind=events[0].kind,
        severity=severity,
        title=await _notification_title(db, events, stage, severity),
        message=await _notification_text(db, events, stage, settings.timezone),
    )
    db.add(notification)
    await db.flush()
    for event in events:
        db.add(AlertNotificationEvent(notification_id=notification.id, alert_id=event.id))
        if stage != "resolved":
            event.last_notified_at = now()
        event.pending_stage = None
        event.pending_since = None
    for _recipient, instance in await _recipients(db, severity, stage == "resolved"):
        dry = settings.push_dry_run
        db.add(
            AlertDelivery(
                notification_id=notification.id,
                recipient_instance_id=instance.id,
                recipient_label=f"{instance.plugin_name}.{instance.identifier}",
                status="dry_run" if dry else "pending",
                dry_run=dry,
                next_retry_at=None if dry else now(),
            )
        )
    return notification


async def issue(
    db,
    kind,
    message,
    *,
    plugin=None,
    iid=None,
    flow=None,
    action_url=None,
    expired=False,
    preserve_action_url=False,
    count=1,
):
    if iid and not plugin:
        instance = await db.get(Instance, iid)
        plugin = instance.plugin_name if instance else None
    if kind in PLUGIN_KINDS:
        iid = None
    message = _reason(message)
    severity = _severity(kind, iid, flow)
    key = _merge_key(kind, plugin, iid, flow)
    # A later transient failure in the same batch must not hide a final loss.
    updated_message = message
    if not message.startswith(ABANDONED) and kind in (
        "fetch_failed",
        "node_failed",
        "action_required",
    ):
        updated_message = case(
            (Alert.pending_stage.is_not(None) & Alert.message.startswith(ABANDONED), Alert.message),
            else_=message,
        )
    stmt = (
        insert(Alert)
        .values(
            id=uuid4(),
            kind=kind,
            title=_title(kind, severity),
            message=message,
            plugin_name=plugin,
            instance_id=iid,
            flow_id=flow,
            action_url=action_url,
            severity=severity,
            status="open",
            merge_key=key,
            occurrence_count=count,
            last_occurred_at=now(),
            created_at=now(),
            pending_stage=None if severity == "info" else "opened",
            pending_since=None if severity == "info" else now(),
        )
        .on_conflict_do_update(
            index_elements=["merge_key"],
            index_where=text("status = 'open'"),
            set_={
                "message": updated_message,
                "action_url": Alert.action_url if preserve_action_url else action_url,
                "occurrence_count": Alert.occurrence_count + 1,
                "last_occurred_at": now(),
                "severity": "critical" if severity == "critical" else Alert.severity,
            },
        )
        .returning(Alert.id)
    )
    alert_id = await db.scalar(stmt)
    row = await db.get(Alert, alert_id, populate_existing=True)
    if (
        expired
        and row.last_notified_at
        and not row.pending_stage
        and now() - row.last_notified_at >= RETRY_ALERT_AFTER
    ):
        row.pending_stage = "reminder"
        row.pending_since = now()
    return row


def classify(exc, default="node_failed"):
    if exc.uncertain:
        return "push_uncertain"
    if exc.code in ("action_required", "config_invalid"):
        return exc.code
    if exc.code == "plugin_offline" and not exc.from_plugin:
        return "plugin_offline"
    return default


async def report(
    db,
    exc,
    node,
    default="node_failed",
    *,
    abandoned=False,
    expired=False,
    preserve_action_url=False,
    count=1,
):
    kind = classify(exc, default)
    message = _reason(str(exc))
    await issue(
        db,
        kind,
        ABANDONED + message if abandoned else message,
        iid=node.get("instance_id"),
        plugin=node.get("plugin_name"),
        action_url=exc.action_url,
        expired=expired,
        preserve_action_url=preserve_action_url,
        count=count,
    )


async def report_failed_round(db, exc, node):
    """A whole getter poll failed. Alert once polls have kept failing for an hour."""
    if classify(exc, "fetch_failed") != "fetch_failed":
        await report(db, exc, node, "fetch_failed")
        return
    current = now()
    row = (
        await db.execute(
            update(Instance)
            .where(Instance.id == UUID(node["instance_id"]))
            .values(
                failed_rounds=Instance.failed_rounds + 1,
                failing_since=func.coalesce(Instance.failing_since, current),
                updated_at=Instance.updated_at,
            )
            .returning(Instance.failed_rounds, Instance.failing_since)
        )
    ).one_or_none()
    # Scheduled polls drift by seconds, so an hourly one must not just miss the hour.
    if (
        row
        and row.failed_rounds >= FAILED_ROUNDS
        and current - row.failing_since >= RETRY_ALERT_AFTER - timedelta(minutes=1)
    ):
        await report(db, exc, node, "fetch_failed", count=row.failed_rounds)


async def reset_failed_rounds(db, iid):
    await db.execute(
        update(Instance)
        .where(Instance.id == iid, Instance.failed_rounds > 0)
        .values(failed_rounds=0, failing_since=None, updated_at=Instance.updated_at)
    )


async def resolve(db, alert, *, notify=True):
    if alert.status == "resolved":
        return alert
    alert.status = "resolved"
    alert.resolved_at = now()
    if not notify:
        alert.pending_stage = None
        alert.pending_since = None
    elif alert.last_notified_at:
        alert.pending_stage = "resolved"
        alert.pending_since = now()
    elif alert.kind in ("plugin_offline", "config_invalid"):
        alert.pending_stage = None
        alert.pending_since = None
    elif alert.pending_stage != "opened":
        alert.pending_stage = None
        alert.pending_since = None
    return alert


async def resolve_instance(db, iid, *, getter=False):
    kinds = ("action_required", "fetch_failed", "node_failed")
    if getter and await db.scalar(
        select(
            exists().where(
                SourceRecord.getter_instance_id == iid,
                SourceRecord.read_at.is_(None),
                SourceRecord.failures > 0,
            )
        )
    ):
        kinds = ("node_failed",)
    rows = list(
        await db.scalars(
            select(Alert).where(
                Alert.status == "open", Alert.instance_id == iid, Alert.kind.in_(kinds)
            )
        )
    )
    for row in rows:
        await resolve(db, row)


async def resolve_flow(db, flow_id):
    rows = list(
        await db.scalars(
            select(Alert).where(
                Alert.status == "open", Alert.kind == "node_failed", Alert.flow_id == flow_id
            )
        )
    )
    for row in rows:
        await resolve(db, row)


async def reconcile(state):
    async with state.sessions.begin() as db:
        current = now()
        for row in await db.scalars(select(Alert).where(Alert.status == "open")):
            if row.kind in ONE_SHOT and current - row.last_occurred_at >= ONE_SHOT_RETENTION:
                await resolve(db, row, notify=False)
                continue
            if row.flow_id is None and row.merge_key.startswith("node_failed:flow:"):
                await resolve(db, row, notify=False)
                continue
            if row.instance_id and row.kind in PLUGIN_KINDS:
                # Older open events can still refer to the reporting instance.
                row.instance_id = None
            if row.instance_id:
                instance = await db.get(Instance, row.instance_id)
                used = await db.scalar(
                    select(FlowNode.instance_id).where(FlowNode.instance_id == row.instance_id)
                )
                if not instance or (
                    row.kind
                    in (
                        "action_required",
                        "fetch_failed",
                        "node_failed",
                        "push_uncertain",
                        "image_degraded",
                    )
                    and not used
                ):
                    await resolve(db, row, notify=False)
                    continue
            plugin = await db.get(Plugin, row.plugin_name) if row.plugin_name else None
            if row.plugin_name and not row.instance_id and not plugin:
                await resolve(db, row, notify=False)
                continue
            if row.kind == "duplicate_instance" and plugin:
                # Two live processes re-register on every heartbeat, so quiet means one is gone.
                if plugin.registered_at and current - plugin.registered_at >= DUPLICATE_QUIET:
                    plugin.duplicate_instance = False
                if not plugin.duplicate_instance:
                    await resolve(db, row, notify=False)
            if row.kind == "plugin_offline":
                if plugin and plugin.status == "online":
                    await resolve(db, row)
            elif row.kind == "config_invalid":
                if plugin and not plugin.needs_config_fix and not plugin.migration_pending:
                    broken = await db.scalar(
                        select(Instance.id).where(
                            Instance.plugin_name == plugin.name,
                            (Instance.needs_config_fix | Instance.migration_pending),
                        )
                    )
                    if not broken:
                        await resolve(db, row)


async def _prepare_notifications_unlocked(state):
    async with state.sessions.begin() as db:
        current = now()
        open_events = list(await db.scalars(select(Alert).where(Alert.status == "open")))
        for event in open_events:
            if (
                event.kind == "plugin_offline"
                and event.severity == "normal"
                and current - event.created_at >= ESCALATION_AFTER
            ):
                event.severity = "critical"
                event.title = _title(event.kind, "critical", event.occurrence_count)
                event.pending_stage = "escalated"
                event.pending_since = current
            elif (
                event.kind not in ONE_SHOT
                and event.severity != "info"
                and event.last_notified_at
                and current - event.last_notified_at >= REMINDER_AFTER
                and not event.pending_stage
            ):
                event.pending_stage = "reminder"
                event.pending_since = current
        groups = {}
        for event in await db.scalars(
            select(Alert).where(Alert.pending_stage.is_not(None), Alert.severity != "info")
        ):
            severity = "normal" if event.pending_stage == "resolved" else event.severity
            key = (event.pending_stage, event.kind, severity)
            groups.setdefault(key, []).append(event)
        for (stage, _, _), events in groups.items():
            if any(e.pending_since and current - e.pending_since >= MERGE_WINDOW for e in events):
                await _make_notification(db, events, stage)


async def _prepare_notifications(state):
    async with state.alert_notification_lock:
        await _prepare_notifications_unlocked(state)


async def freeze_pending(db, state):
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
        .values(status="dry_run", dry_run=True, next_retry_at=None, lease_id=None, lease_until=None)
    )


async def claim(state, key, manual=False):
    async with state.sessions.begin() as db:
        dry = await db.scalar(select(SystemSettings.push_dry_run).with_for_update(read=True))
        delivery = await db.get(AlertDelivery, key, with_for_update=True)
        if (
            not delivery
            or delivery.status in ("sent", "dry_run")
            or (delivery.lease_until and delivery.lease_until > now())
        ):
            return None
        if not manual and (delivery.status != "pending" or delivery.next_retry_at > now()):
            return None
        if dry:
            delivery.status = "dry_run"
            delivery.dry_run = True
            delivery.next_retry_at = delivery.lease_id = delivery.lease_until = None
            return None
        delivery.status = "pending"
        delivery.lease_id = uuid4()
        delivery.lease_until = now() + timedelta(minutes=5)
        return delivery


async def notify(state, key, manual=False):
    await _prepare_notifications(state)
    delivery = await claim(state, key, manual)
    if not delivery:
        return
    iid, error, terminal = delivery.recipient_instance_id, None, False
    lock = state.locks[iid]
    try:
        await asyncio.wait_for(lock.acquire(), timeout=60)
        try:
            async with state.sessions() as db:
                notification = await db.get(AlertNotification, delivery.notification_id)
                current = await db.get(AlertDelivery, key)
                if not current or current.lease_id != delivery.lease_id:
                    return
                if not notification or not await db.get(AlertRecipient, iid):
                    raise Fault("Recipient removed")
                body = notification.message
                message = {
                    "source_id": str(notification.id),
                    "title": notification.title,
                    "body": body,
                    "ts": notification.created_at.isoformat(),
                }
            prepared = await prepare(state, iid, "/pusher/push", message=message)
            async with state.sessions.begin() as db:
                dry = await db.scalar(
                    select(SystemSettings.push_dry_run).with_for_update(read=True)
                )
                row = await db.get(AlertDelivery, key, with_for_update=True)
                if not row or row.lease_id != delivery.lease_id:
                    return
                if dry:
                    row.status = "dry_run"
                    row.dry_run = True
                    row.lease_id = row.lease_until = row.next_retry_at = None
                    return
                row.lease_until = now() + timedelta(seconds=prepared[-1] + 60)
                state.sending_alerts.add(delivery.lease_id)
            await send(state, "/pusher/push", prepared)
        finally:
            lock.release()
    except (TimeoutError, Fault, ValueError) as exc:
        error = str(exc) or "Recipient lock timeout"
        terminal = isinstance(exc, Fault) and not exc.replayable
    finally:
        state.sending_alerts.discard(delivery.lease_id)
    async with state.sessions.begin() as db:
        policy = await db.get(SystemSettings, 1)
        row = await db.get(AlertDelivery, key, with_for_update=True)
        if not row or row.lease_id != delivery.lease_id:
            return
        row.lease_id = row.lease_until = None
        row.last_error = error
        row.attempts += 1
        if error is None:
            row.status = "sent"
            row.sent_at = now()
            row.next_retry_at = None
        elif terminal or now() - row.created_at >= timedelta(hours=policy.warning_retry_max_hours):
            row.status = "failed"
            row.next_retry_at = None
        else:
            row.next_retry_at = now() + timedelta(
                minutes=(1, 5, 15, 30, 60)[min(4, row.attempts - 1)]
            )


async def dispatch_due(state):
    await reconcile(state)
    await _prepare_notifications(state)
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
                Alert.status == "resolved",
                Alert.resolved_at < now() - EVENT_RETENTION,
                ~exists(
                    select(AlertDelivery.id)
                    .join(
                        AlertNotificationEvent,
                        AlertNotificationEvent.notification_id == AlertDelivery.notification_id,
                    )
                    .where(
                        AlertNotificationEvent.alert_id == Alert.id,
                        AlertDelivery.status == "pending",
                    )
                ),
            )
        )
        await db.execute(
            delete(AlertNotification).where(
                ~exists(
                    select(AlertNotificationEvent.notification_id).where(
                        AlertNotificationEvent.notification_id == AlertNotification.id
                    )
                )
            )
        )
