from datetime import datetime
from urllib.parse import urlparse
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from .api import instances, plugins, unavailable
from .auth import protected
from .auth import router as auth_router
from .database import session
from .models import SystemSettings
from .schemas import (
    AlertOut,
    AlertRecipientCreate,
    AlertRecipientOut,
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
    RunIdOut,
    SystemPolicy,
    SystemSettingsInput,
    SystemSettingsOut,
)


def system_output(request: Request, row: SystemSettings) -> SystemSettingsOut:
    settings = request.app.state.settings
    return SystemSettingsOut(
        proxy={
            "http_proxy": row.http_proxy,
            "https_proxy": row.https_proxy,
            "no_proxy": row.no_proxy,
        },
        policy=SystemPolicy(
            article_max_days=row.article_max_days,
            getter_list_retry_delays=row.getter_list_retry_delays,
            getter_fetch_retries=row.getter_fetch_retries,
            run_on_startup=row.run_on_startup,
            flow_timeout_seconds=row.flow_timeout_seconds,
            warning_retry_max_hours=row.warning_retry_max_hours,
        ),
        timezone=row.timezone,
        public_base_url=row.public_base_url or settings.origin,
        push_dry_run=row.push_dry_run,
        capabilities={
            "host_version": "1.0.0.dev0",
            "protocol": 1,
            "host_boot_id": getattr(request.app.state, "boot_id", "not-started"),
            "markdown": "pushikoo-md-1",
            "max_upload_bytes": 52428800,
            "public_url_enabled": bool(row.public_base_url),
            "ui_proxy_enabled": True,
        },
    )


api = APIRouter(prefix="/api")
v1 = APIRouter(
    prefix="/v1",
    tags=["management"],
    dependencies=[Depends(protected)],
    responses={501: {"model": ErrorOut}},
)

# Static token login is intentionally outside protected management routes.
api.include_router(auth_router)


# Plugin routes live in api.py and are registered below to keep schemas importable.
v1.include_router(plugins)
v1.include_router(instances)


@v1.get("/flows", response_model=list[FlowOut])
async def list_flows(_: dict = Depends(protected), db: AsyncSession = Depends(session)):
    unavailable()


@v1.post("/flows", response_model=FlowOut, status_code=201)
async def create_flow(
    payload: FlowCreate, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.put("/flows/{flow_id}", response_model=FlowOut)
async def update_flow(
    flow_id: UUID,
    payload: FlowUpdate,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    unavailable()


@v1.delete("/flows/{flow_id}", status_code=204, response_model=None)
async def delete_flow(
    flow_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.post("/flows/{flow_id}/execute", response_model=FlowRunOut, status_code=202)
async def execute_flow(
    flow_id: UUID,
    payload: ExecuteInput | None = None,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    unavailable()


@v1.get("/flows/instances", response_model=list[FlowRunOut])
async def list_flow_runs(
    flow_id: UUID | None = None,
    status: str | None = None,
    kind: str | None = None,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    unavailable()


@v1.get("/flows/instances/{run_id}/detail", response_model=FlowRunOut)
async def get_flow_run(
    run_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.get("/flows/items", response_model=list[FlowItemOut])
async def list_flow_items(
    flow_id: UUID | None = None,
    run_id: UUID | None = None,
    status: str | None = None,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    unavailable()


@v1.post("/flows/items/manual-send", response_model=RunIdOut, status_code=202)
async def manual_send(
    payload: ManualSendInput, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    if bool(payload.item_ids) == bool(payload.message_ids):
        raise HTTPException(422, "Exactly one of message_ids or item_ids is required")
    unavailable()


@v1.post("/flows/items/{item_id}/retry", response_model=FlowRunOut, status_code=202)
async def retry_flow_item(
    item_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.post("/flows/items/{item_id}/dismiss", response_model=FlowItemOut)
async def dismiss_flow_item(
    item_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.post("/flows/items/{item_id}/resend", response_model=FlowItemOut, status_code=202)
async def resend_uncertain_item(
    item_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.get("/flows/{flow_id}", response_model=FlowOut)
async def get_flow(
    flow_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.get("/crons", response_model=list[CronOut])
async def list_crons(
    flow_id: UUID | None = None, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.post("/crons", response_model=CronOut, status_code=201)
async def create_cron(
    payload: CronCreate, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.patch("/crons/{cron_id}", response_model=CronOut)
async def update_cron(
    cron_id: UUID,
    payload: CronUpdate,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    unavailable()


@v1.delete("/crons/{cron_id}", status_code=204, response_model=None)
async def delete_cron(
    cron_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.get("/messages", response_model=list[MessageOut])
async def list_messages(
    search: str | None = None,
    getter_instance_id: UUID | None = None,
    ts_from: datetime | None = None,
    ts_to: datetime | None = None,
    limit: int = 100,
    offset: int = 0,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    unavailable()


@v1.get("/messages/{message_id}", response_model=MessageOut)
async def get_message(
    message_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.get("/files", response_model=list[FileOut])
async def list_files(
    status: str | None = None,
    search: str | None = None,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    unavailable()


@v1.get("/files/{file_id}", response_model=FileOut)
async def get_file(
    file_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.get("/files/{file_id}/content")
async def file_content(
    file_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.get("/alerts", response_model=list[AlertOut])
async def list_alerts(_: dict = Depends(protected), db: AsyncSession = Depends(session)):
    unavailable()


@v1.post("/alerts/{alert_id}/deliveries/{delivery_id}/retry", response_model=AlertOut)
async def retry_alert(
    alert_id: UUID,
    delivery_id: UUID,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    unavailable()


@v1.get("/alerts/recipients", response_model=list[AlertRecipientOut])
async def list_alert_recipients(_: dict = Depends(protected), db: AsyncSession = Depends(session)):
    unavailable()


@v1.post("/alerts/recipients", response_model=AlertRecipientOut, status_code=201)
async def add_alert_recipient(
    payload: AlertRecipientCreate, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.delete("/alerts/recipients/{instance_id}", status_code=204, response_model=None)
async def remove_alert_recipient(
    instance_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    unavailable()


@v1.get("/system/settings", response_model=SystemSettingsOut)
async def get_system_settings(
    request: Request, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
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
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    row = await db.get(SystemSettings, 1)
    if row is None:
        row = SystemSettings(id=1)
        db.add(row)
    changes = payload.model_dump(exclude_unset=True)
    if "proxy" in changes:
        proxy = changes["proxy"] or {}
        row.http_proxy = proxy.get("http_proxy", "")
        row.https_proxy = proxy.get("https_proxy", "")
        row.no_proxy = proxy.get("no_proxy", "")
    if "policy" in changes:
        policy = changes["policy"]
        for key, value in policy.items():
            setattr(row, key, value)
    if "timezone" in changes:
        try:
            ZoneInfo(changes["timezone"])
        except (ZoneInfoNotFoundError, TypeError):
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
            or parsed.query
            or parsed.fragment
        ):
            raise HTTPException(422, "PUBLIC_BASE_URL must be an HTTP(S) origin")
        row.public_base_url = address or ""
    if "push_dry_run" in changes:
        row.push_dry_run = changes["push_dry_run"]
    await db.commit()
    await db.refresh(row)
    return system_output(request, row)


@v1.post("/system/prune", response_model=dict)
async def prune_executions(_: dict = Depends(protected), db: AsyncSession = Depends(session)):
    unavailable()


api.include_router(v1)
