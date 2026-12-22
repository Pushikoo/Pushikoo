import hashlib
import re
import secrets
from datetime import UTC, datetime
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    Form,
    HTTPException,
    Request,
    Security,
    UploadFile,
)
from fastapi import File as Upload
from fastapi.responses import Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from semver import Version
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from . import alerts, files, migrations
from .configuration import check_schema
from .database import session
from .models import Instance, Plugin, SystemSettings
from .schemas import (
    ErrorOut,
    HostHeartbeat,
    HostHeartbeatOut,
    HostRegistration,
    HostRegistrationOut,
    ProtocolIncompatibleOut,
    UploadedFile,
)
from .version import HOST_VERSION, PROTOCOL_VERSION

host = APIRouter(prefix="/host", tags=["plugin host"], responses={422: {"model": ErrorOut}})
_bearer = HTTPBearer(auto_error=False)


async def session_token(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Security(_bearer),
    db: AsyncSession = Depends(session),
):
    if credentials:
        value = hashlib.sha256(credentials.credentials.encode()).hexdigest()
        plugin = await db.scalar(
            select(Plugin).where(Plugin.session_token_hash == value).with_for_update()
        )
        # A previous boot token may only learn that the host changed, never access files.
        if (
            plugin
            and request.url.path == "/host/heartbeat"
            and plugin.host_boot_id != request.app.state.boot_id
        ):
            return plugin
        if (
            plugin
            and plugin.host_boot_id == request.app.state.boot_id
            and request.app.state.tokens.get(plugin.name) == credentials.credentials
        ):
            return plugin
    raise HTTPException(401, "Session token required")


@host.post(
    "/register",
    response_model=HostRegistrationOut,
    status_code=200,
    responses={401: {"model": ErrorOut}, 409: {"model": ProtocolIncompatibleOut}},
)
async def register(
    request: Request,
    payload: HostRegistration,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(session),
):
    state = request.app.state
    secret = state.settings.pushikoo_join_secret
    if not secret or not secrets.compare_digest(
        secret.get_secret_value().encode(), payload.join_secret.encode()
    ):
        raise HTTPException(401, "Invalid join secret")
    m = payload.manifest
    if (
        not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", m.name)
        or payload.url.username
        or payload.url.password
        or payload.url.query
        or payload.url.fragment
    ):
        raise HTTPException(422, "Invalid plugin name or URL")
    await db.execute(insert(Plugin).values(name=m.name, role=m.role).on_conflict_do_nothing())
    row = await db.get(Plugin, m.name, with_for_update=True)
    if row.role != m.role:
        raise HTTPException(422, "Plugin role mismatch")
    if Version.parse(payload.protocol_version).major != Version.parse(PROTOCOL_VERSION).major:
        row.status = "incompatible"
        row.protocol_version = payload.protocol_version
        row.session_token_hash = None
        await db.commit()
        state.tokens.pop(m.name, None)
        raise HTTPException(
            409,
            ProtocolIncompatibleOut(
                code="protocol_incompatible",
                message="Protocol mismatch",
                retryable=False,
                protocol_version=PROTOCOL_VERSION,
            ),
        )
    for schema in (m.config_schema, m.instance_config_schema):
        check_schema(schema)
    now = datetime.now(UTC)
    # A restart brings a new nonce once. Only a second live process brings an old one back.
    replaced = state.replaced_nonces[m.name]
    row.duplicate_instance = payload.nonce in replaced
    if row.nonce and row.nonce != payload.nonce:
        replaced.add(row.nonce)
    row.version = m.version
    row.protocol_version = payload.protocol_version
    row.url = str(payload.url).rstrip("/")
    row.nonce = payload.nonce
    row.manifest = m.model_dump(mode="json")
    row.status = "online"
    row.registered_at = row.last_heartbeat_at = now
    row.in_flight_calls = []
    token = secrets.token_urlsafe(32)
    row.host_boot_id = state.boot_id
    row.session_token_hash = hashlib.sha256(token.encode()).hexdigest()
    if row.duplicate_instance:
        await alerts.issue(
            db,
            "duplicate_instance",
            "Two plugin processes keep replacing each other",
            plugin=row.name,
        )
    invalid = migrations.stage(row, m.config_schema, m.config_version)
    for inst in await db.scalars(
        select(Instance).where(Instance.plugin_name == m.name).with_for_update()
    ):
        invalid |= migrations.stage(inst, m.instance_config_schema, m.config_version)
    if invalid:
        await alerts.issue(db, "config_invalid", "Configuration needs repair", plugin=row.name)
    settings = await db.get(SystemSettings, 1)
    await db.commit()
    state.tokens[m.name] = token
    state.migration_retry_attempts.pop(m.name, None)
    state.migration_retry_next.pop(m.name, None)
    state.registration.set()
    background_tasks.add_task(migrations.run_tracked, state, m.name, token)
    return {
        "session_token": token,
        "host": {
            "host_version": HOST_VERSION,
            "protocol_version": PROTOCOL_VERSION,
            "host_boot_id": state.boot_id,
            "markdown": "pushikoo-md-1",
            "max_upload_bytes": state.settings.max_upload_bytes,
            "public_url_enabled": bool(settings.public_base_url),
            "ui_proxy_enabled": True,
        },
    }


@host.post(
    "/heartbeat",
    response_model=HostHeartbeatOut,
    responses={401: {"model": ErrorOut}},
)
async def heartbeat(
    request: Request,
    payload: HostHeartbeat,
    plugin: Plugin = Depends(session_token),
    db: AsyncSession = Depends(session),
):
    if plugin.nonce != payload.nonce:
        raise HTTPException(401, "Invalid boot nonce")
    if plugin.host_boot_id != request.app.state.boot_id:
        return {"host_boot_id": request.app.state.boot_id}
    plugin.last_heartbeat_at = datetime.now(UTC)
    plugin.status = "online"
    previous = {c["call_id"]: c.get("started_at") for c in plugin.in_flight_calls}
    identifiers = {
        str(i.id): i.identifier
        for i in await db.scalars(select(Instance).where(Instance.plugin_name == plugin.name))
    }
    plugin.in_flight_calls = [
        {
            **call.model_dump(mode="json"),
            "instance_identifier": identifiers.get(call.instance_id, call.instance_id),
            "started_at": previous.get(call.call_id)
            or request.app.state.starts.get(call.call_id)
            or plugin.last_heartbeat_at.isoformat(),
        }
        for call in payload.calls
    ]
    await db.commit()
    token = request.app.state.tokens.get(plugin.name)
    if token is not None:
        await migrations.retry_from_heartbeat(request.app.state, plugin.name, token)
    return {"host_boot_id": request.app.state.boot_id}


@host.post(
    "/files",
    response_model=UploadedFile,
    status_code=201,
    responses={401: {"model": ErrorOut}, 413: {"model": ErrorOut}},
)
async def upload_file(
    request: Request,
    call_id: str = Form(..., min_length=1),
    file: UploadFile = Upload(...),
    plugin: Plugin = Depends(session_token),
    db: AsyncSession = Depends(session),
):
    state = request.app.state
    if state.calls.get(call_id, (None,))[0] != plugin.name:
        raise HTTPException(403, "Inactive call")
    await db.commit()
    data = await file.read(state.settings.max_upload_bytes + 1)
    try:
        key = await files.store(
            state,
            call_id,
            file.filename or "file",
            file.content_type or "application/octet-stream",
            data,
        )
    except ValueError:
        raise HTTPException(422, "Invalid image") from None
    return {"id": key, "uri": "pushikoo://files/" + key}


@host.get(
    "/files/{id}",
    response_class=Response,
    responses={401: {"model": ErrorOut}, 404: {"model": ErrorOut}},
)
async def download_file(
    request: Request,
    id: UUID,
    plugin: Plugin = Depends(session_token),
    db: AsyncSession = Depends(session),
):
    state = request.app.state
    if not any(name == plugin.name and str(id) in refs for name, refs in state.calls.values()):
        raise HTTPException(404, "File not in input")
    return await files.content(state, db, id)
