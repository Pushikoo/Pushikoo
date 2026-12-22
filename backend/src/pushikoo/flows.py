"""Flow topology and creation of durable run plans. Plans never embed credentials."""

from collections import defaultdict
from uuid import UUID, uuid4

from fastapi import HTTPException
from pushikoo_sdk.models import Message as Payload
from sqlalchemy import any_, bindparam, delete, func, select
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.dialects.postgresql import UUID as PgUUID

from .files import attach
from .markdown import file_ids
from .models import (
    Flow,
    FlowItem,
    FlowNode,
    FlowRun,
    GetterState,
    Instance,
    Message,
    NodeExecution,
    NodeSnapshot,
    Plugin,
    PushDelivery,
    SystemSettings,
)
from .schemas import FlowItemOut, FlowOut, FlowRunOut, NodeSnapshotOut


async def need(db, model, key, *, lock=False):
    obj = await db.get(model, key, with_for_update=lock)
    if obj is None:
        raise HTTPException(404, f"{model.__name__} not found")
    return obj


async def plan(db, ids, *, push_only=False):
    if not ids or (push_only and len(set(ids)) != len(ids)):
        raise HTTPException(422, "Expected nodes and distinct manual targets")
    by_id = {
        r.id: (r, p)
        for r, p in await db.execute(
            select(Instance, Plugin).join(Plugin).where(Instance.id.in_(ids))
        )
    }
    if len(by_id) != len(set(ids)):
        raise HTTPException(422, "Unknown instance")
    nodes = []
    for key in ids:
        row, p = by_id[key]
        nodes.append(
            {
                "instance_id": str(key),
                "instance_label": f"{p.name}.{row.identifier}",
                "plugin_name": p.name,
                "role": p.role,
            }
        )
    roles = [n["role"] for n in nodes]
    if push_only:
        if set(roles) != {"pusher"}:
            raise HTTPException(422, "Expected pusher targets")
    elif roles[0] != "getter" or "pusher" not in roles:
        raise HTTPException(422, "Start with a getter and include at least one pusher")
    return nodes


async def membership(db, key):
    return list(
        await db.scalars(
            select(FlowNode.instance_id)
            .where(FlowNode.flow_id == key)
            .order_by(FlowNode.node_index)
        )
    )


async def flow_out(db, f):
    baseline = list(
        await db.scalars(
            select(GetterState.getter_instance_id).where(
                GetterState.flow_id == f.id, GetterState.baseline_at.is_not(None)
            )
        )
    )
    return FlowOut(
        **vars(f), nodes=await membership(db, f.id), baseline_completed_getter_ids=baseline
    )


async def edit_flow(db, payload, key=None):
    if key:
        f = await need(db, Flow, key, lock=True)
        if payload.nodes is not None:
            await ensure_idle(db, key)
    else:
        f = Flow(id=uuid4())
        db.add(f)
    for field in ("name", "image_mode"):
        if (v := getattr(payload, field)) is not None:
            setattr(f, field, v)
    await db.flush()
    if payload.nodes is not None:
        nodes = await plan(db, payload.nodes)
        await db.execute(delete(FlowNode).where(FlowNode.flow_id == f.id))
        await db.execute(
            delete(GetterState).where(
                GetterState.flow_id == f.id, GetterState.getter_instance_id.not_in(payload.nodes)
            )
        )
        for index, node in enumerate(nodes):
            db.add(FlowNode(flow_id=f.id, node_index=index, instance_id=UUID(node["instance_id"])))
        f.updated_at = func.now()
    await db.commit()
    await db.refresh(f)
    return await flow_out(db, f)


async def ensure_idle(db, key):
    if await db.scalar(
        select(FlowRun.id)
        .where(FlowRun.flow_id == key, FlowRun.status.in_(["waiting", "running"]))
        .limit(1)
    ):
        raise HTTPException(409, "Flow already active")


async def queue(db, key, kind="manual", include=None):
    f = await need(db, Flow, key, lock=True)
    await ensure_idle(db, key)
    ids = await membership(db, key)
    if include is not None:
        # include_nodes is an instance allowlist, not a replacement plan. Keep
        # every selected occurrence in its original relative order.
        allowed = set(include)
        if not allowed <= set(ids):
            raise HTTPException(422, "Node outside flow")
        ids = [k for k in ids if k in allowed]
    nodes = await plan(db, ids)
    dry = await db.scalar(select(SystemSettings.push_dry_run).with_for_update(read=True))
    run = FlowRun(
        id=uuid4(),
        flow_id=key,
        flow_name=f.name,
        image_mode=f.image_mode,
        nodes=nodes,
        status="waiting",
        kind=kind,
        push_dry_run=dry,
    )
    db.add(run)
    await db.commit()
    return run


async def create_manual(db, payload):
    if bool(payload.message_ids) == bool(payload.item_ids):
        raise HTTPException(422, "Choose messages or items")
    nodes = await plan(db, payload.pusher_ids, push_only=True)
    dry = await db.scalar(select(SystemSettings.push_dry_run).with_for_update(read=True))
    run = FlowRun(
        id=uuid4(),
        flow_name="Manual resend",
        kind="manual",
        status="waiting",
        push_dry_run=dry,
        nodes=nodes,
    )
    db.add(run)
    await db.flush()
    for key in dict.fromkeys(payload.message_ids or payload.item_ids):
        if payload.message_ids:
            msg = await need(db, Message, key)
            body = Payload.model_validate(msg, from_attributes=True).model_dump(mode="json")
            mid = key
        else:
            old = await need(db, FlowItem, key)
            body = old.payload
            mid = old.message_id
        await clone(db, run, mid, body)
    await db.commit()
    return run


async def clone(db, run, mid, payload):
    item = FlowItem(
        id=uuid4(), run_id=run.id, message_id=mid, payload=payload, push_dry_run=run.push_dry_run
    )
    db.add(item)
    await db.flush()
    await attach(db, file_ids(payload["body"]), item=item.id)
    return item


async def retry(db, key, uncertain=False, *, ready=None):
    """`ready` marks an automatic retry and vetoes it while a needed node is unavailable."""
    dry = await db.scalar(select(SystemSettings.push_dry_run).with_for_update(read=True))
    old = await need(db, FlowItem, key, lock=True)
    parent = await need(db, FlowRun, old.run_id)
    expected = "uncertain" if uncertain else "failed"
    if old.status != expected or parent.status in ("waiting", "running"):
        raise HTTPException(409, "Item not eligible")
    # Keep the original indices. Two occurrences of the same instance may have
    # different payloads and independent outcomes. Never poll a getter for an item retry.
    deliveries = {
        d.node_index: d
        for d in await db.scalars(select(PushDelivery).where(PushDelivery.item_id == key))
    }
    replay = {
        idx: d
        for idx, d in deliveries.items()
        if d.status == expected or (not uncertain and d.status == "pending")
    }
    # An item cursor may point back at an earlier failed delivery after traversal.
    # Use persisted outcomes to distinguish later work already performed from
    # a failed processer and its unvisited suffix. Never walk past a drop.
    snapshots = list(
        await db.execute(
            select(NodeSnapshot.node_index, NodeSnapshot.status).where(
                NodeSnapshot.item_id == key, NodeSnapshot.role == "processer"
            )
        )
    )
    completed = {idx for idx, status in snapshots if status == "ok"}
    remaining = set()
    if not any(status == "dropped" for _, status in snapshots):
        remaining = {
            idx
            for idx, node in enumerate(parent.nodes)
            if idx >= old.cursor
            and not node.get("skip")
            and node["role"] != "getter"
            and idx not in completed
            and idx not in deliveries
        }
    positions = set(replay) if uncertain else set(replay) | remaining
    if not positions:
        raise HTTPException(409, "No retry targets")
    if ready and not await ready([parent.nodes[idx] for idx in sorted(positions)]):
        return None
    run = FlowRun(
        id=uuid4(),
        flow_id=parent.flow_id,
        flow_name=parent.flow_name,
        kind="retry",
        status="waiting",
        parent_run_id=parent.id,
        nodes=[{**node, "skip": idx not in positions} for idx, node in enumerate(parent.nodes)],
        cursor=min(positions),
        push_dry_run=dry,
        image_mode=parent.image_mode,
    )
    db.add(run)
    await db.flush()
    # A delivery-only retry should use the actual positional snapshot, not the
    # output of a later processer that was not selected for this retry.
    initial = (
        old.payload if remaining and not uncertain else (replay[run.cursor].payload or old.payload)
    )
    item = await clone(db, run, old.message_id, initial)
    item.cursor = run.cursor
    if ready:
        item.auto_retries = old.auto_retries + 1
        item.auto_retry_since = old.auto_retry_since or old.created_at
    for idx, d in replay.items():
        payload = d.payload or old.payload
        db.add(
            PushDelivery(
                item_id=item.id,
                node_index=idx,
                instance_id=d.instance_id,
                instance_label=d.instance_label,
                payload=payload,
                status="pending",
            )
        )
        await attach(db, file_ids(payload["body"]), item=item.id)
    old.retried_by_run_id = run.id
    old.auto_retry_at = None
    if not (uncertain and dry):
        other_failure = remaining or any(d.status == "failed" for d in deliveries.values())
        old.status = "failed" if uncertain and other_failure else "retried"
    await db.commit()
    return run, item


def selected(column, ids):
    # A single array parameter also works for histories larger than asyncpg's bind limit.
    return column == any_(bindparam("selected_ids", value=list(ids), type_=ARRAY(PgUUID)))


async def runs_out(db, runs):
    if not runs:
        return []
    keys = [r.id for r in runs]
    counts = defaultdict(dict)
    executions = defaultdict(list)
    for key, status, count in await db.execute(
        select(FlowItem.run_id, FlowItem.status, func.count())
        .where(selected(FlowItem.run_id, keys))
        .group_by(FlowItem.run_id, FlowItem.status)
    ):
        counts[key][status] = count
    for record in await db.scalars(
        select(NodeExecution)
        .where(selected(NodeExecution.run_id, keys))
        .order_by(NodeExecution.node_index, NodeExecution.attempt)
    ):
        executions[record.run_id].append(record)
    return [
        FlowRunOut(
            **vars(r),
            node_executions=executions[r.id],
            item_counts=counts[r.id],
            duration_ms=int((r.finished_at - r.started_at).total_seconds() * 1000)
            if r.finished_at and r.started_at
            else None,
        )
        for r in runs
    ]


async def run_out(db, run):
    await db.refresh(run)
    return (await runs_out(db, [run]))[0]


async def items_out(db, items):
    if not items:
        return []
    keys = [i.id for i in items]
    parents = {
        r.id: r
        for r in await db.scalars(
            select(FlowRun).where(selected(FlowRun.id, {i.run_id for i in items}))
        )
    }
    snapshots = defaultdict(list)
    deliveries = defaultdict(list)
    for s in await db.scalars(
        select(NodeSnapshot)
        .where(selected(NodeSnapshot.item_id, keys))
        .order_by(NodeSnapshot.node_index, NodeSnapshot.attempt)
    ):
        snapshots[s.item_id].append(s)
    for d in await db.scalars(
        select(PushDelivery)
        .where(selected(PushDelivery.item_id, keys))
        .order_by(PushDelivery.node_index)
    ):
        deliveries[d.item_id].append(d)
    return [
        item_view(i, parents[i.run_id], snapshots[i.id], deliveries[i.id])
        for i in items
        if i.run_id in parents
    ]


async def item_out(db, item):
    await db.refresh(item)
    return (await items_out(db, [item]))[0]


def item_view(item, run, snaps, targets):
    node = run.nodes[item.cursor] if item.cursor < len(run.nodes) else {}
    return FlowItemOut(
        **vars(item),
        flow_id=run.flow_id,
        current_node_id=node.get("instance_id"),
        current_node_label=node.get("instance_label"),
        preview_title=item.payload.get("title") or "",
        preview_excerpt=item.payload["body"][:160],
        deliveries=targets,
        snapshots=[
            NodeSnapshotOut(
                **vars(snapshot),
                body=(snapshot.payload or {}).get("body"),
                title=(snapshot.payload or {}).get("title"),
                details=(snapshot.payload or {}).get("details", []),
            )
            for snapshot in snaps
        ],
    )
