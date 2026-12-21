"""Durable, single-worker flow runner. Never hold a DB connection across a plugin call."""

import asyncio
import logging
from datetime import timedelta
from uuid import UUID, uuid4

from sqlalchemy import func, select, update

from . import alerts, rpc, wire
from .downloads import DownloadFailure
from .files import attach
from .markdown import file_ids, normalize
from .models import (
    FlowItem,
    FlowRun,
    GetterState,
    Message,
    NodeExecution,
    NodeSnapshot,
    PushDelivery,
    SourceRecord,
    SystemSettings,
)
from .rpc import Fault, now

log = logging.getLogger(__name__)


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
    if error:
        rec.failures += 1
        rec.last_error = error.message
        if not error.retryable or rec.failures >= 3:
            reason = "failed"
    if reason:
        rec.read_at = now()
        rec.reason = reason
    return rec


async def consume(state, policy, run, index, result, call_id, start):
    node = run.nodes[index]
    iid = UUID(node["instance_id"])
    if isinstance(result, wire.Gone):
        async with state.sessions.begin() as db:
            await source(db, run, iid, result.id, "gone")
        return 0, None
    if isinstance(result, wire.FetchError):
        error = result.error
        async with state.sessions.begin() as db:
            if error.code != "draining":
                rec = await source(db, run, iid, result.id, error=error)
                if rec.read_at or error.code == "action_required":
                    await alerts.report(db, Fault.error(error), node, "fetch_failed")
        return 0, Fault.error(error)
    m = result.message
    if m.ts < now() - timedelta(days=policy.article_max_days):
        async with state.sessions.begin() as db:
            for key in result.covers:
                await source(db, run, iid, key, "expired")
        return 0, None
    payload, refs, warnings = await normalize(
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
        if warnings:
            await alerts.issue(db, "image_degraded", f"{warnings} image(s) unavailable", iid=iid)
    return 1, None


async def getter(state, run, index, policy):
    node = run.nodes[index]
    iid = UUID(node["instance_id"])
    start = now()
    async with state.locks[iid]:
        ids, _ = await rpc.call(state, iid, "/getter/list", policy.getter_list_retry_delays)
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
                return "baseline", len(ids), 0, None
            seen = set(
                await db.scalars(
                    select(SourceRecord.source_id).where(
                        SourceRecord.flow_id == run.flow_id,
                        SourceRecord.getter_instance_id == iid,
                        SourceRecord.read_at.is_not(None),
                        SourceRecord.source_id.in_(ids),
                    )
                )
            )
        fresh = [k for k in ids if k not in seen]
        if not fresh:
            return "success", len(ids), 0, None
        # Transport-level retryable failures are distinct from per-ID errors across polls.
        delays = [min(2 ** min(n, 5), 30) for n in range(policy.getter_fetch_retries)]
        results, key = await rpc.call(state, iid, "/getter/fetch", delays, ids=fresh)
        created = 0
        failure = None
        for result in results:
            try:
                count, error = await consume(state, policy, run, index, result, key, start)
                created += count
                failure = error or failure
            except (DownloadFailure, ValueError) as exc:
                failure = Fault(
                    "Message normalization failed", retryable=isinstance(exc, DownloadFailure)
                )
                async with state.sessions.begin() as db:
                    await alerts.report(db, failure, node, "fetch_failed")
        return "failed" if failure else "success", len(ids), created, failure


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
            payload, refs, warnings = await normalize(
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
                if warnings:
                    await alerts.issue(
                        db, "image_degraded", f"{warnings} image(s) unavailable", iid=iid
                    )
        return not dropped, None
    except (Fault, DownloadFailure, ValueError) as exc:
        failure = (
            exc
            if isinstance(exc, Fault)
            else Fault("Message normalization failed", retryable=isinstance(exc, DownloadFailure))
        )
        async with state.sessions.begin() as db:
            current = await db.get(FlowItem, item.id)
            current.status = "failed"
            current.last_error = str(failure)
            current.retryable = failure.retryable
            current.cursor = index
            snapshot(db, run, index, current, "failed", start, key, error=str(failure))
            await alerts.report(db, failure, node)
        return False, failure


async def begin_delivery(state, run, index, item, node, key, start):
    """Pin the message and delivery mode after waiting for the instance lock."""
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
        if delivery.payload is None:
            delivery.payload = current.payload
        if dry:
            current.push_dry_run = True
        delivery.dry_run = dry
        delivery.preview = None
        delivery.started_at = start
        delivery.finished_at = None
        delivery.call_id = key
        delivery.last_error = None
        delivery.retryable = False
        delivery.status = "sending"
        if not dry:
            delivery.attempts += 1
        return delivery.id, dry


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
            delivery, dry = await begin_delivery(state, run, index, item, node, key, start)
            failure = None
            preview = None
            try:
                prepared = await rpc.prepare(
                    state,
                    iid,
                    "/pusher/push",
                    message=payload,
                    call_id=key,
                    dry_run=dry,
                )
                preview = await rpc.send(state, "/pusher/push", prepared)
            except (Fault, ValueError) as exc:
                failure = exc if isinstance(exc, Fault) else Fault("Invalid files")
            async with state.sessions.begin() as db:
                current = await db.get(FlowItem, item.id)
                record = await db.get(PushDelivery, delivery)
                record.finished_at = now()
                record.last_error = str(failure) if failure else None
                record.retryable = bool(failure and failure.retryable and not dry)
                retry = bool(record.retryable and not failure.uncertain and record.attempts < 3)
                attempt = max(1, record.attempts)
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
                        attempt=attempt,
                        payload=record.payload,
                    )
                    if not retry:
                        await alerts.report(
                            db,
                            failure,
                            node,
                            "push_uncertain" if failure.uncertain else "node_failed",
                        )
                else:
                    record.preview = preview
                    record.status = "dry_run" if dry else "sent"
                    snapshot(
                        db,
                        run,
                        index,
                        current,
                        "dry_run" if dry else "ok",
                        start,
                        key,
                        attempt=attempt,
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


async def finish(db, run, abort=None):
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
            item.retryable = problem.retryable
        elif item.status != "pending":
            continue
        elif abort:
            item.status = "failed"
            item.last_error = abort
            item.retryable = True
        else:
            item.status = "done"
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
    run.finished_at = now()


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
        try:
            if node["role"] == "getter":
                outcome = await getter(state, run, index, policy)
            else:
                outcome = await downstream(state, run, index, policy)
        except Fault as exc:
            outcome = ("failed", 0, 0, exc)
            async with state.sessions.begin() as db:
                await alerts.report(db, exc, node, "fetch_failed")
        status, received, produced, error = outcome
        async with state.sessions.begin() as db:
            record = await db.get(NodeExecution, eid)
            record.status = status
            record.finished_at = now()
            record.duration_ms = elapsed(start)
            record.items_in = received
            record.items_out = produced
            record.retryable = bool(error and error.retryable)
            record.error_message = str(error) if error else None
            await advance(db, run.id, index)
    async with state.sessions.begin() as db:
        await finish(db, await db.get(FlowRun, run.id))


async def interrupted(db, run, reason):
    inflight = list(
        await db.scalars(
            select(PushDelivery)
            .join(FlowItem)
            .where(FlowItem.run_id == run.id, PushDelivery.status == "sending")
        )
    )
    for delivery in inflight:
        outcome = "failed" if delivery.dry_run else "uncertain"
        delivery.status = outcome
        delivery.last_error = reason
        delivery.finished_at = now()
        item = await db.get(FlowItem, delivery.item_id)
        item.cursor = delivery.node_index + 1
        if item.cursor >= len(run.nodes):
            item.status = outcome
            item.last_error = reason
            item.retryable = False
        snapshot(
            db,
            run,
            delivery.node_index,
            item,
            outcome,
            delivery.started_at or now(),
            delivery.call_id,
            error=reason,
            attempt=max(1, delivery.attempts),
            payload=delivery.payload,
        )
        await alerts.issue(
            db,
            "node_failed" if delivery.dry_run else "push_uncertain",
            reason,
            iid=delivery.instance_id,
        )
    execution_status = (
        "uncertain"
        if any(not delivery.dry_run for delivery in inflight)
        else ("failed" if inflight else "skipped")
    )
    await db.execute(
        update(NodeExecution)
        .where(NodeExecution.run_id == run.id, NodeExecution.status == "running")
        .values(status=execution_status, error_message=reason, finished_at=now())
    )


async def execute(state, key, *, recover=False):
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
                if has_input:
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
        log.error("Run %s: %s", key, reason)
        async with state.sessions.begin() as db:
            run = await db.get(FlowRun, key)
            if run:
                await interrupted(db, run, reason)
                await finish(db, run, reason)
                await alerts.issue(db, "node_failed", reason)
