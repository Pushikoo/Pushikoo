from datetime import datetime, timedelta
from urllib.parse import urlparse
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse
from sqlalchemy import case, delete, exists, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from . import alerts, engine, files, flows, runtime
from .api import instances, plugins
from .auth import protected
from .auth import router as auth_router
from .database import session
from .flows import need
from .models import (
    Alert,
    AlertDelivery,
    AlertNotification,
    AlertNotificationEvent,
    AlertRecipient,
    Cron,
    Flow,
    FlowItem,
    FlowNode,
    FlowRun,
    Instance,
    Message,
    Plugin,
    PushDelivery,
    SystemSettings,
)
from .pagination import paginate
from .rpc import now
from .schemas import (
    AlertOut,
    AlertRecipientCreate,
    AlertRecipientOut,
    AlertRecipientUpdate,
    CronCreate,
    CronOut,
    CronUpdate,
    ErrorOut,
    ExecuteInput,
    FileOut,
    FlowCreate,
    FlowItemOut,
    FlowOut,
    FlowRunOut,
    FlowUpdate,
    ManualSendInput,
    MessageOut,
    Page,
    PruneOut,
    RunIdOut,
    SummaryOut,
    SystemPolicy,
    SystemSettingsInput,
    SystemSettingsOut,
)
from .states import AlertSeverity, AlertStatus, FileStatus, ItemStatus, RunKind, RunStatus
from .version import PROTOCOL_VERSION


def system_output(request: Request, row: SystemSettings) -> SystemSettingsOut:
    return SystemSettingsOut(
        proxy={
            "http_proxy": row.http_proxy,
            "https_proxy": row.https_proxy,
            "no_proxy": row.no_proxy,
        },
        policy=SystemPolicy(
            article_max_days=row.article_max_days,
            getter_failure_alert_after=row.getter_failure_alert_after,
            getter_fetch_retries=row.getter_fetch_retries,
            run_on_startup=row.run_on_startup,
            flow_timeout_seconds=row.flow_timeout_seconds,
            warning_retry_max_hours=row.warning_retry_max_hours,
        ),
        timezone=row.timezone,
        public_base_url=row.public_base_url,
        push_dry_run=row.push_dry_run,
        capabilities={
            "host_version": "1.0.0.dev0",
            "protocol_version": PROTOCOL_VERSION,
            "host_boot_id": getattr(request.app.state, "boot_id", "not-started"),
            "markdown": "pushikoo-md-1",
            "max_upload_bytes": request.app.state.settings.max_upload_bytes,
            "public_url_enabled": bool(row.public_base_url),
            "ui_proxy_enabled": True,
        },
    )


api = APIRouter(prefix="/api")
v1 = APIRouter(
    prefix="/v1",
    tags=["management"],
    dependencies=[Depends(protected)],
    responses={n: {"model": ErrorOut} for n in (400, 401, 403, 404, 409, 422, 500)},
)

# Static token login is intentionally outside protected management routes.
api.include_router(auth_router)


# Plugin routes live in api.py and are registered below to keep schemas importable.
v1.include_router(plugins)
v1.include_router(instances)


async def alerts_out(db, rows):
    if not rows:
        return []
    ids = [row.id for row in rows]
    ranked = (
        select(
            AlertNotificationEvent.alert_id.label("alert_id"),
            AlertDelivery.id.label("id"),
            AlertDelivery.notification_id.label("notification_id"),
            AlertNotification.stage.label("stage"),
            AlertDelivery.recipient_instance_id.label("recipient_instance_id"),
            AlertDelivery.recipient_label.label("recipient_label"),
            AlertDelivery.status.label("status"),
            AlertDelivery.attempts.label("attempts"),
            AlertDelivery.next_retry_at.label("next_retry_at"),
            AlertDelivery.sent_at.label("sent_at"),
            AlertDelivery.last_error.label("last_error"),
            AlertDelivery.dry_run.label("dry_run"),
            AlertDelivery.created_at.label("created_at"),
            func.count(AlertDelivery.id)
            .over(partition_by=AlertNotificationEvent.alert_id)
            .label("delivery_count"),
            func.row_number()
            .over(
                partition_by=AlertNotificationEvent.alert_id,
                order_by=(AlertDelivery.created_at.desc(), AlertDelivery.id.desc()),
            )
            .label("position"),
        )
        .join(
            AlertNotification,
            AlertNotification.id == AlertNotificationEvent.notification_id,
        )
        .join(
            AlertDelivery,
            AlertDelivery.notification_id == AlertNotification.id,
        )
        .where(AlertNotificationEvent.alert_id.in_(ids))
        .subquery()
    )
    delivery_rows = await db.execute(
        select(ranked)
        .where(ranked.c.position <= 20)
        .order_by(ranked.c.alert_id, ranked.c.created_at, ranked.c.id)
    )
    grouped = {key: [] for key in ids}
    counts = dict.fromkeys(ids, 0)
    excluded = {"alert_id", "delivery_count", "position", "created_at"}
    for delivery in delivery_rows.mappings():
        key = delivery["alert_id"]
        counts[key] = delivery["delivery_count"]
        grouped[key].append(
            {name: value for name, value in delivery.items() if name not in excluded}
        )
    return [
        AlertOut(**vars(row), deliveries=grouped[row.id], delivery_count=counts[row.id])
        for row in rows
    ]


async def alert_out(db, row):
    return (await alerts_out(db, [row]))[0]


async def save_cron(request, db, row):
    with db.no_autoflush:
        await need(db, Flow, row.flow_id)
        timezone = (await db.get(SystemSettings, 1)).timezone
        runtime.trigger(row.expression, timezone)
    await db.commit()
    await runtime.reload_crons(request.app.state)
    await db.refresh(row)
    return CronOut(**vars(row), timezone=timezone)


@v1.get("/flows", response_model=list[FlowOut])
async def list_flows(getter_instance_id: UUID | None = None, db: AsyncSession = Depends(session)):
    query = select(Flow).order_by(Flow.created_at)
    if getter_instance_id is not None:
        query = query.where(
            exists(
                select(FlowNode.flow_id)
                .join(Instance)
                .join(Plugin)
                .where(
                    FlowNode.flow_id == Flow.id,
                    FlowNode.instance_id == getter_instance_id,
                    Plugin.role == "getter",
                )
            )
        )
    return [await flows.flow_out(db, f) for f in await db.scalars(query)]


@v1.post("/flows", response_model=FlowOut, status_code=201)
async def create_flow(payload: FlowCreate, db: AsyncSession = Depends(session)):
    return await flows.edit_flow(db, payload)


@v1.put("/flows/{flow_id}", response_model=FlowOut)
async def update_flow(
    flow_id: UUID,
    payload: FlowUpdate,
    db: AsyncSession = Depends(session),
):
    return await flows.edit_flow(db, payload, flow_id)


@v1.delete("/flows/{flow_id}", status_code=204, response_model=None)
async def delete_flow(request: Request, flow_id: UUID, db: AsyncSession = Depends(session)):
    row = await need(db, Flow, flow_id, lock=True)
    await flows.ensure_idle(db, flow_id)
    await db.delete(row)
    await db.commit()
    await runtime.reload_crons(request.app.state)


@v1.post("/flows/{flow_id}/execute", response_model=FlowRunOut, status_code=202)
async def execute_flow(
    request: Request,
    flow_id: UUID,
    payload: ExecuteInput | None = None,
    db: AsyncSession = Depends(session),
):
    run = await flows.queue(db, flow_id, include=payload.include_nodes if payload else None)
    request.app.state.spawn(engine.execute(request.app.state, run.id))
    return await flows.run_out(db, run)


@v1.get("/flows/instances", response_model=Page[FlowRunOut])
async def list_flow_runs(
    flow_id: UUID | None = None,
    status: RunStatus | None = None,
    kind: RunKind | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(session),
):
    q = select(FlowRun).order_by(FlowRun.created_at.desc(), FlowRun.id)
    if status:
        q = q.where(FlowRun.status == status)
    if kind:
        q = q.where(FlowRun.kind == kind)
    if flow_id:
        q = q.where(FlowRun.flow_id == flow_id)
    rows, total = await paginate(db, q, limit, offset)
    return {"items": await flows.runs_out(db, rows), "total": total}


@v1.get("/flows/instances/{run_id}/detail", response_model=FlowRunOut)
async def get_flow_run(run_id: UUID, db: AsyncSession = Depends(session)):
    return await flows.run_out(db, await need(db, FlowRun, run_id))


@v1.get("/flows/items", response_model=Page[FlowItemOut])
async def list_flow_items(
    flow_id: UUID | None = None,
    run_id: UUID | None = None,
    status: ItemStatus | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(session),
):
    q = (
        select(FlowItem)
        .join(FlowRun, FlowItem.run_id == FlowRun.id)
        .order_by(FlowItem.created_at.desc(), FlowItem.id)
    )
    if flow_id:
        q = q.where(FlowRun.flow_id == flow_id)
    if run_id:
        q = q.where(FlowItem.run_id == run_id)
    if status:
        q = q.where(FlowItem.status == status)
    rows, total = await paginate(db, q, limit, offset)
    return {"items": await flows.items_out(db, rows), "total": total}


@v1.post("/flows/items/manual-send", response_model=RunIdOut, status_code=202)
async def manual_send(
    request: Request, payload: ManualSendInput, db: AsyncSession = Depends(session)
):
    run = await flows.create_manual(db, payload)
    request.app.state.spawn(engine.execute(request.app.state, run.id))
    return RunIdOut(run_id=run.id)


@v1.post("/flows/items/{item_id}/retry", response_model=FlowRunOut, status_code=202)
async def retry_flow_item(request: Request, item_id: UUID, db: AsyncSession = Depends(session)):
    run, _item = await flows.retry(db, item_id)
    request.app.state.spawn(engine.execute(request.app.state, run.id))
    return await flows.run_out(db, run)


@v1.post("/flows/items/{item_id}/dismiss", response_model=FlowItemOut)
async def dismiss_flow_item(item_id: UUID, db: AsyncSession = Depends(session)):
    item = await need(db, FlowItem, item_id, lock=True)
    if item.status not in ("failed", "uncertain"):
        raise HTTPException(409, "Item not eligible")
    item.status = "dismissed"
    item.auto_retry_at = None
    await db.execute(
        update(PushDelivery)
        .where(PushDelivery.item_id == item_id, PushDelivery.status.in_(["failed", "uncertain"]))
        .values(status="dismissed")
    )
    await db.commit()
    await db.refresh(item)
    return await flows.item_out(db, item)


@v1.post("/flows/items/{item_id}/resend", response_model=FlowItemOut, status_code=202)
async def resend_uncertain_item(
    request: Request, item_id: UUID, db: AsyncSession = Depends(session)
):
    run, item = await flows.retry(db, item_id, uncertain=True)
    request.app.state.spawn(engine.execute(request.app.state, run.id))
    return await flows.item_out(db, item)


@v1.get("/flows/{flow_id}", response_model=FlowOut)
async def get_flow(flow_id: UUID, db: AsyncSession = Depends(session)):
    return await flows.flow_out(db, await need(db, Flow, flow_id))


@v1.get("/crons", response_model=list[CronOut])
async def list_crons(flow_id: UUID | None = None, db: AsyncSession = Depends(session)):
    q = select(Cron).order_by(Cron.created_at)
    if flow_id:
        q = q.where(Cron.flow_id == flow_id)
    tz = (await db.get(SystemSettings, 1)).timezone
    return [CronOut(**vars(c), timezone=tz) for c in await db.scalars(q)]


@v1.post("/crons", response_model=CronOut, status_code=201)
async def create_cron(request: Request, payload: CronCreate, db: AsyncSession = Depends(session)):
    row = Cron(**payload.model_dump())
    db.add(row)
    return await save_cron(request, db, row)


@v1.patch("/crons/{cron_id}", response_model=CronOut)
async def update_cron(
    request: Request,
    cron_id: UUID,
    payload: CronUpdate,
    db: AsyncSession = Depends(session),
):
    row = await need(db, Cron, cron_id, lock=True)
    for field, value in payload.model_dump(exclude_unset=True).items():
        if value is None:
            raise HTTPException(422, "Null cron field")
        setattr(row, field, value)
    return await save_cron(request, db, row)


@v1.delete("/crons/{cron_id}", status_code=204, response_model=None)
async def delete_cron(request: Request, cron_id: UUID, db: AsyncSession = Depends(session)):
    await db.delete(await need(db, Cron, cron_id))
    await db.commit()
    await runtime.reload_crons(request.app.state)


@v1.get("/messages", response_model=Page[MessageOut])
async def list_messages(
    search: str | None = None,
    getter_instance_id: UUID | None = None,
    ts_from: datetime | None = None,
    ts_to: datetime | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(session),
):
    q = select(Message).order_by(Message.ts.desc(), Message.id)
    if search:
        q = q.where(
            Message.body.icontains(search, autoescape=True)
            | Message.title.icontains(search, autoescape=True)
        )
    if getter_instance_id:
        q = q.where(Message.getter_instance_id == getter_instance_id)
    if any(t and t.tzinfo is None for t in [ts_from, ts_to]):
        raise HTTPException(422, "Timestamp must include timezone")
    if ts_from:
        q = q.where(Message.ts >= ts_from)
    if ts_to:
        q = q.where(Message.ts <= ts_to)
    rows, total = await paginate(db, q, limit, offset)
    return {"items": list(rows), "total": total}


@v1.get("/messages/{message_id}", response_model=MessageOut)
async def get_message(message_id: UUID, db: AsyncSession = Depends(session)):
    return await need(db, Message, message_id)


@v1.get("/files", response_model=Page[FileOut])
async def list_files(
    request: Request,
    status: FileStatus | None = None,
    search: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(session),
):
    records, total = await files.list_records(
        request.app.state, db, status, search, limit=limit, offset=offset
    )
    return {"items": records, "total": total}


@v1.get("/files/{file_id}", response_model=FileOut)
async def get_file(request: Request, file_id: UUID, db: AsyncSession = Depends(session)):
    records = await files.list_records(request.app.state, db, key=file_id)
    if not records:
        raise HTTPException(404, "File not found")
    return records[0]


@v1.get("/files/{file_id}/content", response_class=FileResponse)
async def file_content(request: Request, file_id: UUID, db: AsyncSession = Depends(session)):
    return await files.content(request.app.state, db, file_id)


@v1.get("/alerts", response_model=Page[AlertOut])
async def list_alerts(
    status: AlertStatus | None = None,
    severity: AlertSeverity | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(session),
):
    query = select(Alert).order_by(
        case((Alert.status == "open", 0), else_=1),
        Alert.last_occurred_at.desc(),
        Alert.id,
    )
    if status:
        query = query.where(Alert.status == status)
    if severity:
        query = query.where(Alert.severity == severity)
    rows, total = await paginate(db, query, limit, offset)
    return {"items": await alerts_out(db, rows), "total": total}


@v1.get("/summary", response_model=SummaryOut)
async def summary(db: AsyncSession = Depends(session)):
    counts = (
        await db.execute(
            select(
                select(func.count())
                .where(FlowItem.status == "failed")
                .scalar_subquery()
                .label("items_failed"),
                select(func.count())
                .where(FlowItem.status == "uncertain")
                .scalar_subquery()
                .label("items_uncertain"),
                select(func.count())
                .where(Alert.status == "open")
                .scalar_subquery()
                .label("alerts_open"),
                select(func.count())
                .where(Alert.status == "open", Alert.severity == "critical")
                .scalar_subquery()
                .label("alerts_open_critical"),
                select(func.count())
                .select_from(AlertDelivery)
                .where(AlertDelivery.status == "failed")
                .scalar_subquery()
                .label("alert_deliveries_failed"),
            )
        )
    ).one()
    return SummaryOut.model_validate(counts._mapping)


@v1.post("/alerts/{alert_id}/deliveries/{delivery_id}/retry", response_model=AlertOut)
async def retry_alert(
    request: Request,
    alert_id: UUID,
    delivery_id: UUID,
    db: AsyncSession = Depends(session),
):
    delivery = await need(db, AlertDelivery, delivery_id)
    belongs = await db.scalar(
        select(AlertNotificationEvent.alert_id)
        .where(
            AlertNotificationEvent.notification_id == delivery.notification_id,
            AlertNotificationEvent.alert_id == alert_id,
        )
        .limit(1)
    )
    if not belongs:
        raise HTTPException(404, "Unknown delivery")
    if delivery.status in ("sent", "dry_run"):
        raise HTTPException(409, "Delivery already complete")
    await db.commit()
    await alerts.notify(request.app.state, delivery_id, manual=True)
    db.expire_all()
    return await alert_out(db, await need(db, Alert, alert_id))


@v1.post("/alerts/{alert_id}/resolve", response_model=AlertOut)
async def resolve_alert(alert_id: UUID, db: AsyncSession = Depends(session)):
    row = await need(db, Alert, alert_id, lock=True)
    await alerts.resolve(db, row, notify=False)
    await db.commit()
    return await alert_out(db, row)


@v1.get("/alerts/recipients", response_model=list[AlertRecipientOut])
async def list_alert_recipients(db: AsyncSession = Depends(session)):
    return [
        AlertRecipientOut(**vars(r), plugin_name=i.plugin_name, identifier=i.identifier)
        for r, i in await db.execute(select(AlertRecipient, Instance).join(Instance))
    ]


@v1.post("/alerts/recipients", response_model=AlertRecipientOut, status_code=201)
async def add_alert_recipient(payload: AlertRecipientCreate, db: AsyncSession = Depends(session)):
    i = await need(db, Instance, payload.instance_id)
    if (await need(db, Plugin, i.plugin_name)).role != "pusher":
        raise HTTPException(422, "Pusher required")
    row = AlertRecipient(
        instance_id=i.id,
        min_severity=payload.min_severity,
        notify_resolved=payload.notify_resolved,
    )
    db.add(row)
    await db.commit()
    return AlertRecipientOut(**vars(row), plugin_name=i.plugin_name, identifier=i.identifier)


@v1.patch("/alerts/recipients/{instance_id}", response_model=AlertRecipientOut)
async def update_alert_recipient(
    instance_id: UUID,
    payload: AlertRecipientUpdate,
    db: AsyncSession = Depends(session),
):
    row = await need(db, AlertRecipient, instance_id, lock=True)
    for key, value in payload.model_dump(exclude_none=True).items():
        setattr(row, key, value)
    instance = await need(db, Instance, instance_id)
    await db.commit()
    return AlertRecipientOut(
        **vars(row), plugin_name=instance.plugin_name, identifier=instance.identifier
    )


@v1.delete("/alerts/recipients/{instance_id}", status_code=204, response_model=None)
async def remove_alert_recipient(instance_id: UUID, db: AsyncSession = Depends(session)):
    await db.delete(await need(db, AlertRecipient, instance_id))
    await db.execute(
        update(AlertDelivery)
        .where(
            AlertDelivery.recipient_instance_id == instance_id, AlertDelivery.status == "pending"
        )
        .values(
            status="failed",
            last_error="Recipient removed",
            next_retry_at=None,
            lease_id=None,
            lease_until=None,
        )
    )
    await db.commit()


@v1.get("/system/settings", response_model=SystemSettingsOut)
async def get_system_settings(request: Request, db: AsyncSession = Depends(session)):
    row = await db.get(SystemSettings, 1)
    if row is None:
        row = SystemSettings(id=1)
        db.add(row)
        await db.commit()
        await db.refresh(row)
    return system_output(request, row)


@v1.patch("/system/settings", response_model=SystemSettingsOut)
async def update_system_settings(
    request: Request,
    payload: SystemSettingsInput,
    db: AsyncSession = Depends(session),
):
    row = await db.get(SystemSettings, 1, with_for_update=True)
    changes = payload.model_dump(exclude_unset=True)
    if any(changes[k] is None for k in ("policy", "timezone", "push_dry_run") if k in changes):
        raise HTTPException(422, "Cannot clear policy, timezone or switch")
    if "proxy" in changes:
        proxy = changes["proxy"]
        if proxy is None:
            proxy = dict.fromkeys(["http_proxy", "https_proxy", "no_proxy"])
        for key, value in proxy.items():
            setattr(row, key, value or "")
    if "policy" in changes:
        policy = changes["policy"]
        for key, value in policy.items():
            setattr(row, key, value)
    if "timezone" in changes:
        try:
            ZoneInfo(changes["timezone"])
        except (ZoneInfoNotFoundError, TypeError, ValueError):
            raise HTTPException(422, "Unknown IANA timezone") from None
        row.timezone = changes["timezone"]
    if "public_base_url" in changes:
        address = changes["public_base_url"]
        parsed = urlparse(address) if address else None
        if parsed and (
            parsed.scheme not in ("http", "https")
            or not parsed.netloc
            or parsed.username
            or parsed.password
            or parsed.path not in ("", "/")
            or parsed.query
            or parsed.fragment
        ):
            raise HTTPException(422, "PUBLIC_BASE_URL must be an HTTP(S) origin")
        row.public_base_url = address or ""
    if "push_dry_run" in changes:
        row.push_dry_run = changes["push_dry_run"]
        if row.push_dry_run:
            await alerts.freeze_pending(db, request.app.state)
    await db.commit()
    if "timezone" in changes:
        await runtime.reload_crons(request.app.state)
    await db.refresh(row)
    return system_output(request, row)


@v1.post("/system/prune", response_model=PruneOut)
async def prune_executions(db: AsyncSession = Depends(session)):
    result = await db.execute(
        delete(FlowRun).where(
            FlowRun.created_at < now() - timedelta(days=14),
            FlowRun.status.in_(["completed", "failed", "cancelled"]),
            ~exists(
                select(FlowItem.id).where(
                    FlowItem.run_id == FlowRun.id,
                    FlowItem.status.in_(["failed", "uncertain", "pending"]),
                )
            ),
        )
    )
    await db.commit()
    return PruneOut(pruned_count=result.rowcount)


api.include_router(v1)
