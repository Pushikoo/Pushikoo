"""Durable, single-worker flow runner. Never hold a DB connection across a plugin call."""

import asyncio
import logging
from datetime import timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from pushikoo_sdk import models as wire
from sqlalchemy import delete, func, select, update

from . import alerts, flows, rpc
from .downloads import DownloadFailure
from .files import attach
from .markdown import file_ids, image_warning, normalize
from .models import (
    FlowItem,
    FlowRun,
    GetterState,
    Instance,
    Message,
    NodeExecution,
    NodeSnapshot,
    Plugin,
    PushDelivery,
    SourceRecord,
    SystemSettings,
)
from .rpc import Fault, now

log = logging.getLogger(__name__)

STUCK_AFTER = timedelta(seconds=60)
AUTO_RETRY_DELAY = timedelta(seconds=30)
AUTO_RETRY_CAP = timedelta(hours=1)
DETAIL_WINDOW = timedelta(days=3)
DETAIL_TOLERANCE = timedelta(seconds=30)
AUTO_RETRY_WINDOW = timedelta(hours=24)
AUTO_RETRY_BATCH = 20
LIST_RETRY_DELAYS = (5, 10, 50)
RUN_RETENTION = timedelta(days=30)


def did_real_work(node, status, produced, dry_run):
    if status not in ("success", "baseline"):
        return False
    if node["role"] == "getter":
        return True
    if node["role"] == "processer":
        return produced > 0
    return produced > 0 and not dry_run


def identity(node, index):
    return dict(
        instance_id=UUID(node["instance_id"]),
        node_index=index,
        instance_label=node["instance_label"],
        role=node["role"],
    )


def elapsed(start):
    return max(0, int((now() - start).total_seconds() * 1000))


def snapshot(
    db,
    run,
    index,
    item,
    status,
    start,
    call_id=None,
    *,
    reason=None,
    error=None,
    attempt=1,
    payload=None,
):
    db.add(
        NodeSnapshot(
            **identity(run.nodes[index], index),
            item_id=item.id,
            status=status,
            recorded_at=now(),
            payload=item.payload if payload is None else payload,
            duration_ms=elapsed(start),
            call_id=call_id,
            reason=reason,
            error=error,
            attempt=attempt,
        )
    )


async def source(db, run, iid, key, reason=None, error=None):
    pk = (run.flow_id, iid, key)
    rec = await db.get(SourceRecord, pk)
    if not rec:
        rec = SourceRecord(flow_id=run.flow_id, getter_instance_id=iid, source_id=key, failures=0)
        db.add(rec)
    current = now()
    if error:
        rec.failures += 1
        rec.last_error = str(error)
        if error.retryable:
            rec.first_failed_at = rec.first_failed_at or current
            deadline = rec.first_failed_at + DETAIL_WINDOW
            if current < deadline:
                cap = 30 if error.code == "action_required" else 360
                minutes = min(5 * 2 ** min(rec.failures - 1, 7), cap)
                rec.next_attempt_at = min(current + timedelta(minutes=minutes), deadline)
            else:
                reason = "failed"
        else:
            reason = "failed"
    if reason:
        rec.read_at = current
        rec.reason = reason
        rec.next_attempt_at = None
    return rec


async def detail_failure(db, run, node, ids, error):
    if error.code == "draining":
        return
    iid = UUID(node["instance_id"])
    records = [await source(db, run, iid, key, error=error) for key in ids]
    abandoned = any(r.read_at for r in records)
    if (
        abandoned
        or error.code == "action_required"
        or any(now() - r.first_failed_at >= alerts.RETRY_ALERT_AFTER for r in records)
    ):
        await alerts.report(
            db,
            error,
            node,
            "fetch_failed",
            abandoned=abandoned,
            expired=abandoned and error.retryable,
        )


async def consume(state, policy, run, index, result, call_id, start):
    node = run.nodes[index]
    iid = UUID(node["instance_id"])
    if isinstance(result, wire.Gone):
        async with state.sessions.begin() as db:
            await source(db, run, iid, result.id, "gone")
        return 0, None, 0
    if isinstance(result, wire.FetchError):
        error = Fault.error(result.error)
        async with state.sessions.begin() as db:
            await detail_failure(db, run, node, [result.id], error)
        return 0, error, 0
    m = result.message
    if m.ts < now() - timedelta(days=policy.article_max_days):
        async with state.sessions.begin() as db:
            for key in result.covers:
                await source(db, run, iid, key, "expired")
        return 0, None, 1
    payload, refs, failures = await normalize(
        state, policy, call_id, m.model_dump(mode="json"), set(), run.image_mode == "strict"
    )
    async with state.sessions.begin() as db:
        for key in result.covers:
            await source(db, run, iid, key, "message")
        msg = Message(
            id=uuid4(),
            covers=result.covers,
            getter_instance_id=iid,
            getter_plugin=node["plugin_name"],
            getter_instance_label=node["instance_label"],
            **{**payload, "ts": m.ts},
        )
        db.add(msg)
        await db.flush()
        dry = await db.scalar(select(FlowRun.push_dry_run).where(FlowRun.id == run.id))
        item = FlowItem(
            id=uuid4(),
            message_id=msg.id,
            run_id=run.id,
            payload=payload,
            cursor=index + 1,
            push_dry_run=dry,
        )
        db.add(item)
        await db.flush()
        snapshot(db, run, index, item, "ok", start, call_id)
        await attach(db, refs, message=msg.id, item=item.id)
        if failures:
            await alerts.issue(db, "image_degraded", image_warning(failures), iid=iid)
    return 1, None, 0


def unusable(exc):
    if isinstance(exc, DownloadFailure):
        return f"图片下载失败：{exc}"
    log.warning("Plugin message rejected", exc_info=exc)
    return "Message normalization failed"


async def getter(state, run, index, policy):
    node = run.nodes[index]
    iid = UUID(node["instance_id"])
    start = now()
    async with state.locks[iid]:
        ids, _ = await rpc.call(state, iid, "/getter/list", LIST_RETRY_DELAYS)
        async with state.sessions.begin() as db:
            scope = (run.flow_id, iid)
            gs = await db.get(GetterState, scope)
            if not gs or not gs.baseline_at:
                if not gs:
                    gs = GetterState(flow_id=run.flow_id, getter_instance_id=iid)
                    db.add(gs)
                    await db.flush()
                gs.baseline_at = now()
                for key in ids:
                    await source(db, run, iid, key, "baseline")
                await db.execute(
                    update(FlowRun).where(FlowRun.id == run.id).values(is_baseline=True)
                )
                return "baseline", len(ids), 0, None, 0
            cutoff = now() + DETAIL_TOLERANCE
            records = await db.scalars(
                select(SourceRecord)
                .where(
                    SourceRecord.flow_id == run.flow_id,
                    SourceRecord.getter_instance_id == iid,
                    SourceRecord.source_id.in_(ids)
                    | (SourceRecord.read_at.is_(None) & (SourceRecord.failures > 0)),
                )
                .order_by(SourceRecord.source_id)
            )
            fresh = dict.fromkeys(ids)
            for record in records:
                if record.read_at or (record.next_attempt_at and record.next_attempt_at > cutoff):
                    fresh.pop(record.source_id, None)
                elif record.failures:
                    fresh[record.source_id] = None
        if not fresh:
            return "success", len(ids), 0, None, 0
        # Transport-level retryable failures are distinct from per-ID errors across polls.
        delays = [min(2 ** min(n, 5), 30) for n in range(policy.getter_fetch_retries)]
        results, key = await rpc.call(state, iid, "/getter/fetch", delays, ids=list(fresh))
        created = expired = 0
        failure = None
        for result in results:
            try:
                count, error, old = await consume(state, policy, run, index, result, key, start)
                created += count
                expired += old
                failure = error or failure
            except (DownloadFailure, ValueError) as exc:
                failure = Fault(unusable(exc), retryable=True)
                async with state.sessions.begin() as db:
                    await detail_failure(db, run, node, result.covers, failure)
        return "failed" if failure else "success", len(ids), created, failure, expired


async def failure_persisted(db, item, index):
    # A processer can block a later position for hours before its very first failure.
    # Follow only automatic parents and count failures of this exact position.
    if not item.auto_retries:
        return False
    columns = (FlowItem.id, FlowItem.run_id, FlowItem.auto_retries)
    chain = select(*columns).where(FlowItem.id == item.id).cte(recursive=True)
    chain = chain.union_all(
        select(*columns)
        .select_from(chain)
        .join(FlowRun, FlowRun.id == chain.c.run_id)
        .join(FlowItem, FlowItem.run_id == FlowRun.parent_run_id)
        .where(chain.c.auto_retries > 0, FlowItem.retried_by_run_id == chain.c.run_id)
    )
    overdue = (
        select(NodeSnapshot.id)
        .join(chain, chain.c.id == NodeSnapshot.item_id)
        .where(
            NodeSnapshot.node_index == index,
            NodeSnapshot.status == "failed",
            NodeSnapshot.recorded_at <= now() - alerts.RETRY_ALERT_AFTER,
        )
    )
    return await db.scalar(select(overdue.exists()))


async def report_downstream(db, item, index, failure, node):
    # A mixed failure can still cancel replay in finish, even before the threshold.
    if (
        not failure.replayable
        or failure.code in ("action_required", "config_invalid")
        or (failure.code == "plugin_offline" and not failure.from_plugin)
        or await failure_persisted(db, item, index)
    ):
        await alerts.report(
            db, failure, node, abandoned=not failure.replayable and not failure.uncertain
        )


async def process(state, run, index, item, policy):
    node = run.nodes[index]
    iid = UUID(node["instance_id"])
    start = now()
    key = None
    try:
        async with state.locks[iid]:
            result, key = await rpc.call(
                state, iid, "/processer/process", (1, 2), message=item.payload
            )
        dropped = isinstance(result, wire.Dropped)
        if not dropped:
            payload, refs, failures = await normalize(
                state,
                policy,
                key,
                result.message.model_dump(mode="json"),
                file_ids(item.payload["body"]),
                run.image_mode == "strict",
            )
        async with state.sessions.begin() as db:
            current = await db.get(FlowItem, item.id)
            if dropped:
                current.status = "dropped"
                snapshot(db, run, index, current, "dropped", start, key, reason=result.reason)
            else:
                current.payload = payload
                current.cursor = index + 1
                snapshot(db, run, index, current, "ok", start, key)
                await attach(db, refs, item=item.id)
                if failures:
                    await alerts.issue(db, "image_degraded", image_warning(failures), iid=iid)
        return not dropped, None
    except (Fault, DownloadFailure, ValueError) as exc:
        failure = (
            exc
            if isinstance(exc, Fault)
            else Fault(unusable(exc), retryable=isinstance(exc, DownloadFailure))
        )
        async with state.sessions.begin() as db:
            current = await db.get(FlowItem, item.id)
            current.status = "failed"
            current.last_error = str(failure)
            current.error_code = failure.stored_code
            current.retryable = failure.replayable
            current.cursor = index
            snapshot(db, run, index, current, "failed", start, key, error=str(failure))
            await report_downstream(db, current, index, failure, node)
        return False, failure


async def mark_delivery(state, run, index, item, node, key, start, preflight_error):
    """Linearize dispatch with the system switch, after waiting for the instance lock."""
    async with state.sessions.begin() as db:
        dry = await db.scalar(select(SystemSettings.push_dry_run).with_for_update(read=True))
        current = await db.get(FlowItem, item.id, with_for_update=True)
        latched = await db.scalar(select(FlowRun.push_dry_run).where(FlowRun.id == run.id))
        dry = dry or latched or current.push_dry_run
        delivery = await db.scalar(
            select(PushDelivery).where(
                PushDelivery.item_id == item.id, PushDelivery.node_index == index
            )
        )
        if not delivery:
            delivery = PushDelivery(
                id=uuid4(),
                item_id=item.id,
                instance_id=UUID(node["instance_id"]),
                instance_label=node["instance_label"],
                node_index=index,
                attempts=0,
            )
            db.add(delivery)
        # A replay has already pinned the message as it was at this position.
        if delivery.payload is None:
            delivery.payload = current.payload
        delivery.started_at = start
        delivery.dry_run = dry
        if dry:
            current.push_dry_run = True
            current.cursor = index + 1
            delivery.status = "dry_run"
            delivery.finished_at = now()
            delivery.call_id = None
            attempt = delivery.attempts + 1
            delivery.attempts = 0
            delivery.last_error = delivery.error_code = None
            delivery.retryable = False
            snapshot(
                db,
                run,
                index,
                current,
                "dry_run",
                start,
                attempt=attempt,
                payload=delivery.payload,
            )
            return None
        if preflight_error:
            current.cursor = index + 1
            delivery.status = "failed"
            delivery.last_error = str(preflight_error)
            delivery.error_code = preflight_error.stored_code
            delivery.finished_at = now()
            delivery.retryable = preflight_error.replayable
            snapshot(
                db,
                run,
                index,
                current,
                "failed",
                start,
                error=delivery.last_error,
                attempt=delivery.attempts + 1,
                payload=delivery.payload,
            )
            await report_downstream(db, current, index, preflight_error, node)
            return False
        delivery.call_id = key
        delivery.attempts += 1
        delivery.status = "sending"
        delivery.error_code = None
        return delivery.id


async def push(state, run, index, item):
    node = run.nodes[index]
    iid = UUID(node["instance_id"])
    payload = item.payload
    if run.kind == "retry":
        async with state.sessions() as db:
            pinned = await db.scalar(
                select(PushDelivery.payload).where(
                    PushDelivery.item_id == item.id, PushDelivery.node_index == index
                )
            )
        if pinned is not None:
            payload = pinned
    async with state.locks[iid]:
        while True:
            start = now()
            key = str(uuid4())
            failure = None
            try:
                prepared = await rpc.prepare(
                    state, iid, "/pusher/push", message=payload, call_id=key
                )
            except (Fault, ValueError) as exc:
                failure = exc if isinstance(exc, Fault) else Fault("Invalid files")
            delivery = await mark_delivery(state, run, index, item, node, key, start, failure)
            if delivery is None:
                return True, None
            if delivery is False:
                return False, failure
            try:
                await rpc.send(state, "/pusher/push", prepared)
            except Fault as exc:
                failure = exc
            async with state.sessions.begin() as db:
                current = await db.get(FlowItem, item.id)
                record = await db.get(PushDelivery, delivery)
                record.finished_at = now()
                record.last_error = str(failure) if failure else None
                record.error_code = failure.stored_code if failure else None
                record.retryable = bool(failure and failure.replayable)
                retry = bool(
                    failure
                    and failure.retryable
                    and not failure.uncertain
                    and failure.code != "action_required"
                    and record.attempts < 3
                )
                if failure:
                    outcome = "uncertain" if failure.uncertain else "failed"
                    record.status = "pending" if retry else outcome
                    snapshot(
                        db,
                        run,
                        index,
                        current,
                        outcome,
                        start,
                        key,
                        error=str(failure),
                        attempt=record.attempts,
                        payload=record.payload,
                    )
                    if not retry:
                        await report_downstream(db, current, index, failure, node)
                else:
                    record.status = "sent"
                    snapshot(
                        db,
                        run,
                        index,
                        current,
                        "ok",
                        start,
                        key,
                        attempt=record.attempts,
                        payload=record.payload,
                    )
                if not retry:
                    current.cursor = index + 1
            if not retry:
                return not failure, failure
            await asyncio.sleep(record.attempts)


async def downstream(state, run, index, policy):
    is_push = run.nodes[index]["role"] == "pusher"
    async with state.sessions() as db:
        items = list(
            await db.scalars(
                select(FlowItem)
                .where(
                    FlowItem.run_id == run.id,
                    FlowItem.status == "pending",
                    FlowItem.cursor == index,
                )
                .order_by(FlowItem.created_at, FlowItem.id)
            )
        )
    failure = None
    count = 0
    for item in items:
        if is_push:
            ok, err = await push(state, run, index, item)
        else:
            ok, err = await process(state, run, index, item, policy)
        count += int(ok)
        if err and (not failure or err.uncertain):
            failure = err
    status = "success" if not failure else ("uncertain" if failure.uncertain else "failed")
    return status, len(items), count, failure


async def report_abandoned(db, run, reasons, *, expired):
    for index, code, message, replayable in reasons:
        if not replayable and not expired:
            continue  # Already reported at the node.
        if not expired and code in ("plugin_offline", "migration_pending", "config_invalid"):
            continue  # Already reported against the plugin.
        failure = Fault(message, "action_required" if code == "action_required" else "node_failed")
        # Stored failures have no action URL; only a fresh plugin response can replace it.
        await alerts.report(
            db, failure, run.nodes[index], abandoned=True, expired=expired, preserve_action_url=True
        )


def failed_deliveries(deliveries):
    return [
        (d.node_index, d.error_code, d.last_error, d.retryable)
        for d in deliveries
        if d.status == "failed"
    ]


async def finish(db, run, abort=None):
    current = now()
    for item in await db.scalars(
        select(FlowItem).where(
            FlowItem.run_id == run.id, FlowItem.status.in_(["pending", "failed", "dropped"])
        )
    ):
        deliveries = list(
            await db.scalars(
                select(PushDelivery)
                .where(PushDelivery.item_id == item.id)
                .order_by(PushDelivery.node_index)
            )
        )
        # Keep the processer failure before the displayed error is replaced by a delivery.
        reasons = failed_deliveries(deliveries)
        if item.status == "failed":
            reasons.append((item.cursor, item.error_code, item.last_error, item.retryable))
        interrupted_item = abort and item.status == "pending" and item.cursor < len(run.nodes)
        problem = next((d for d in deliveries if d.status == "uncertain"), None) or next(
            (d for d in deliveries if d.status == "failed"), None
        )
        if problem:
            # A later drop/failure cannot erase a previous delivery requiring attention.
            # Keep a failed processor's cursor so retry can also resume its suffix.
            if item.status != "failed" and not abort:
                item.cursor = problem.node_index
            item.status = problem.status
            item.last_error = problem.last_error
            item.error_code = problem.error_code
            item.retryable = problem.retryable
        elif item.status == "pending":
            if abort:
                item.status = "failed"
                item.last_error = abort
                item.retryable = True
            else:
                item.status = "done"
        if reasons:
            since = item.auto_retry_since or item.created_at
            deadline = since + AUTO_RETRY_WINDOW
            eligible = (
                item.status == "failed"
                and not interrupted_item
                and not run.push_dry_run
                and not item.push_dry_run
                and all(replayable for _, _, _, replayable in reasons)
            )
            expired = eligible and current >= deadline
            if eligible and not expired:
                delay = min(AUTO_RETRY_DELAY * 2 ** min(item.auto_retries, 7), AUTO_RETRY_CAP)
                item.auto_retry_at = min(current + delay, deadline)
            else:
                await report_abandoned(db, run, reasons, expired=expired)
    statuses = set(await db.scalars(select(FlowItem.status).where(FlowItem.run_id == run.id)))
    failed = await db.scalar(
        select(NodeExecution.id)
        .where(NodeExecution.run_id == run.id, NodeExecution.status == "failed")
        .limit(1)
    )
    run.status = (
        "uncertain"
        if "uncertain" in statuses
        else ("failed" if failed or abort or "failed" in statuses else "completed")
    )
    run.finished_at = current


async def advance(db, run_id, index):
    # Existing items simply pass through getters (including a failed or baseline
    # getter). New items are already at index + 1. Retry plans retain skipped slots.
    await db.execute(
        update(FlowItem)
        .where(FlowItem.run_id == run_id, FlowItem.status == "pending", FlowItem.cursor == index)
        .values(cursor=index + 1)
    )
    await db.execute(update(FlowRun).where(FlowRun.id == run_id).values(cursor=index + 1))


def skipped(run, node):
    # Retry plans written before positional retries may still contain a getter.
    return node.get("skip", False) or (run.kind == "retry" and node["role"] == "getter")


async def run_nodes(state, run, policy):
    for index in range(run.cursor, len(run.nodes)):
        node = run.nodes[index]
        if skipped(run, node):
            async with state.sessions.begin() as db:
                await advance(db, run.id, index)
            continue
        start = now()
        async with state.sessions.begin() as db:
            prev = await db.scalar(
                select(func.max(NodeExecution.attempt)).where(
                    NodeExecution.run_id == run.id, NodeExecution.node_index == index
                )
            )
            eid = uuid4()
            db.add(
                NodeExecution(
                    id=eid,
                    run_id=run.id,
                    **identity(node, index),
                    status="running",
                    attempt=(prev or 0) + 1,
                )
            )
        expired = 0
        try:
            if node["role"] == "getter":
                *outcome, expired = await getter(state, run, index, policy)
                async with state.sessions.begin() as db:
                    await alerts.reset_failed_rounds(db, UUID(node["instance_id"]))
            else:
                outcome = await downstream(state, run, index, policy)
        except Fault as exc:
            outcome = ("failed", 0, 0, exc)
            async with state.sessions.begin() as db:
                await alerts.report_failed_round(db, exc, node)
        status, received, produced, error = outcome
        async with state.sessions.begin() as db:
            record = await db.get(NodeExecution, eid)
            record.status = status
            record.finished_at = now()
            record.duration_ms = elapsed(start)
            record.items_in = received
            record.items_out = produced
            if node["role"] == "getter":
                record.items_expired = expired
                record.article_max_days = policy.article_max_days
            record.retryable = bool(error and error.retryable)
            record.error_message = str(error) if error else None
            did_work = did_real_work(
                node,
                status,
                produced,
                await db.scalar(select(FlowRun.push_dry_run).where(FlowRun.id == run.id)),
            )
            if did_work:
                await alerts.resolve_instance(
                    db, UUID(node["instance_id"]), getter=node["role"] == "getter"
                )
            await advance(db, run.id, index)
    async with state.sessions.begin() as db:
        current = await db.get(FlowRun, run.id)
        await finish(db, current)
        if current.flow_id:
            await alerts.resolve_flow(db, current.flow_id)


async def interrupted(db, run, reason):
    inflight = list(
        await db.scalars(
            select(PushDelivery)
            .join(FlowItem)
            .where(FlowItem.run_id == run.id, PushDelivery.status == "sending")
        )
    )
    for delivery in inflight:
        delivery.status = "uncertain"
        delivery.last_error = reason
        delivery.error_code = None
        delivery.finished_at = now()
        item = await db.get(FlowItem, delivery.item_id)
        item.cursor = delivery.node_index + 1
        if item.cursor >= len(run.nodes):
            item.status = "uncertain"
            item.last_error = reason
            item.error_code = None
            item.retryable = False
        snapshot(
            db,
            run,
            delivery.node_index,
            item,
            "uncertain",
            delivery.started_at or now(),
            delivery.call_id,
            error=reason,
            attempt=max(1, delivery.attempts),
            payload=delivery.payload,
        )
        await alerts.issue(db, "push_uncertain", reason, iid=delivery.instance_id)
    await db.execute(
        update(NodeExecution)
        .where(NodeExecution.run_id == run.id, NodeExecution.status == "running")
        .values(
            status="uncertain" if inflight else "skipped", error_message=reason, finished_at=now()
        )
    )


async def abort(state, key, reason):
    """Fail a run that will not execute any further. A finished run is left alone."""
    async with state.sessions.begin() as db:
        run = await db.get(FlowRun, key)
        if run and run.status in ("waiting", "running"):
            await interrupted(db, run, reason)
            await finish(db, run, reason)
            await alerts.issue(db, "node_failed", reason, flow=run.flow_id)


async def execute(state, key, *, recover=False):
    # Single worker: membership means a task in this process is driving the run.
    if key in state.active_runs:
        return
    state.active_runs.add(key)
    try:
        await _execute(state, key, recover)
    finally:
        state.active_runs.discard(key)


async def cleanup(state):
    """Drop finished runs with their items and logs. Messages and read marks stay."""
    async with state.sessions.begin() as db:
        await db.execute(
            delete(FlowRun).where(
                FlowRun.created_at < now() - RUN_RETENTION,
                FlowRun.status.not_in(["waiting", "running"]),
            )
        )


async def recover_stuck(state):
    """Pick up runs left behind without a task, e.g. when the database went away."""
    # A run that ends while the query is in flight is in this earlier copy.
    active = set(state.active_runs)
    async with state.sessions() as db:
        keys = list(
            await db.scalars(
                select(FlowRun.id).where(
                    FlowRun.status.in_(["waiting", "running"]),
                    FlowRun.created_at < now() - STUCK_AFTER,
                )
            )
        )
    for key in keys:
        if key in active or key in state.active_runs:
            continue
        if key not in state.recovered_runs:
            state.recovered_runs.add(key)
            state.spawn(execute(state, key, recover=True))
            continue
        # One recovery per process, so a broken run cannot replay forever.
        try:
            log.error("Run %s is stuck again after recovery", key)
            await abort(state, key, "Run aborted: stuck again after recovery")
        except Exception:
            log.error("Run %s could not be aborted", key, exc_info=True)


async def available(state, db, nodes):
    """Whether every node could be called now: plugin online and config migrated."""
    for node in nodes:
        row = (
            await db.execute(
                select(Instance, Plugin)
                .join(Plugin)
                .where(Instance.id == UUID(node["instance_id"]))
            )
        ).one_or_none()
        if not row:
            return False
        instance, plugin = row
        if not rpc.online(state, plugin) or plugin.migration_pending or instance.migration_pending:
            return False
    return True


async def retry_due(state, key):
    async with state.sessions() as db:
        # Both locks last until flows.retry commits: a dry run cannot swallow the
        # message, and a concurrent manual retry or dismissal wins or loses whole.
        dry = await db.scalar(select(SystemSettings.push_dry_run).with_for_update(read=True))
        item = await db.get(FlowItem, key, with_for_update=True)
        if not item or item.status != "failed" or not item.auto_retry_at:
            return None
        if now() - (item.auto_retry_since or item.created_at) >= AUTO_RETRY_WINDOW:
            run = await db.get(FlowRun, item.run_id)
            reasons = failed_deliveries(
                await db.scalars(select(PushDelivery).where(PushDelivery.item_id == item.id))
            )
            if not reasons:
                reasons.append((item.cursor, item.error_code, item.last_error, True))
            elif item.cursor < len(run.nodes) and run.nodes[item.cursor]["role"] == "processer":
                # A delivery masks a later failed processer's display error.
                error = await db.scalar(
                    select(NodeSnapshot.error).where(
                        NodeSnapshot.item_id == item.id,
                        NodeSnapshot.node_index == item.cursor,
                        NodeSnapshot.status == "failed",
                    )
                )
                if error:
                    reasons.append((item.cursor, None, error, True))
            await report_abandoned(db, run, reasons, expired=True)
            item.auto_retry_at = None
            await db.commit()
            return None
        if dry:
            return None
        created = await flows.retry(db, key, ready=lambda nodes: available(state, db, nodes))
        return created[0] if created else None


async def auto_retry(state):
    """Replay due items whose failures were all safe to retry."""
    async with state.sessions() as db:
        keys = list(
            await db.scalars(
                select(FlowItem.id)
                .where(FlowItem.status == "failed", FlowItem.auto_retry_at <= now())
                .order_by(FlowItem.auto_retry_at, FlowItem.created_at, FlowItem.id)
            )
        )
    started = 0
    # The batch counts retries, so items still waiting for a plugin cannot starve others.
    for key in keys:
        if started == AUTO_RETRY_BATCH:
            break
        try:
            run = await retry_due(state, key)
        except HTTPException:  # No longer eligible.
            continue
        except Exception:
            log.error("Item %s could not be retried", key, exc_info=True)
            continue
        if run:
            started += 1
            state.spawn(execute(state, run.id))


async def _execute(state, key, recover):
    try:
        async with state.sessions.begin() as db:
            run = await db.get(FlowRun, key)
            if not run or run.status not in ("waiting", "running"):
                return
            if recover:
                await interrupted(db, run, "Interrupted by host restart")
                # Older runs did not explicitly advance existing items past getters.
                # Catch those up, never rewind an item that already completed this node.
                await db.execute(
                    update(FlowItem)
                    .where(
                        FlowItem.run_id == key,
                        FlowItem.status == "pending",
                        FlowItem.cursor < run.cursor,
                    )
                    .values(cursor=run.cursor)
                )
            policy = await db.get(SystemSettings, 1)
            first_pending = (
                await db.scalar(
                    select(func.min(FlowItem.cursor)).where(
                        FlowItem.run_id == key, FlowItem.status == "pending"
                    )
                )
                if recover
                else None
            )
        if recover:
            pending = set()
            has_input = False
            for idx in range(run.cursor, len(run.nodes)):
                node = run.nodes[idx]
                if skipped(run, node):
                    continue
                # A later getter can introduce new work even with no pending items now.
                has_input |= node["role"] == "getter" or (
                    first_pending is not None and idx >= first_pending
                )
                if has_input and not (run.push_dry_run and node["role"] == "pusher"):
                    pending.add(node["plugin_name"])
            async with asyncio.timeout(state.settings.recovery_wait_seconds):
                while not pending.issubset(state.tokens):
                    state.registration.clear()
                    await state.registration.wait()
        async with state.sessions.begin() as db:
            await db.execute(
                update(FlowRun)
                .where(FlowRun.id == key)
                .values(status="running", started_at=run.started_at or now())
            )
        async with asyncio.timeout(policy.flow_timeout_seconds):
            await run_nodes(state, run, policy)
    except Exception as exc:
        reason = (
            "Run or recovery timed out"
            if isinstance(exc, TimeoutError)
            else f"Run aborted: {type(exc).__name__}"
        )
        log.error("Run %s: %s", key, reason, exc_info=True)
        await abort(state, key, reason)
