import hashlib
import re
import secrets
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Form, HTTPException, Request, Security, UploadFile
from fastapi import File as Upload
from fastapi.responses import Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from .configuration import check_schema, validate_config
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

host = APIRouter(prefix="/host", tags=["plugin host"], responses={501: {"model": ErrorOut}})
_bearer = HTTPBearer(auto_error=False)


async def session_token(credentials: HTTPAuthorizationCredentials | None = Security(_bearer)):
    if credentials is None:
        raise HTTPException(status_code=401, detail="Session token required")
    return credentials.credentials


def pending():
    raise HTTPException(status_code=501, detail="Host runtime is implemented in milestone B")


@host.post(
    "/register",
    response_model=HostRegistrationOut,
    status_code=200,
    responses={401: {"model": ErrorOut}, 409: {"model": ProtocolIncompatibleOut}},
)
async def register(
    request: Request, payload: HostRegistration, db: AsyncSession = Depends(session)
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
        raise HTTPException(409, "Plugin role mismatch")
    if payload.protocol != 1:
        row.status = "incompatible"
        row.protocol = payload.protocol
        row.session_token_hash = None
        await db.commit()
        state.tokens.pop(m.name, None)
        raise HTTPException(
            409,
            ProtocolIncompatibleOut(
                code="protocol_incompatible",
                message="Protocol mismatch",
                retryable=False,
                host_protocol=1,
            ),
        )
    for schema in (m.config_schema, m.instance_config_schema):
        check_schema(schema)
    now = datetime.now(UTC)
    row.duplicate_instance = bool(
        row.nonce
        and row.nonce != payload.nonce
        and row.last_heartbeat_at
        and (now - row.last_heartbeat_at).total_seconds() < 15
    )
    row.version = m.version
    row.protocol = payload.protocol
    row.url = str(payload.url).rstrip("/")
    row.nonce = payload.nonce
    row.manifest = m.model_dump()
    row.status = "online"
    row.registered_at = row.last_heartbeat_at = now
    row.in_flight_calls = []
    token = secrets.token_urlsafe(32)
    row.host_boot_id = state.boot_id
    row.session_token_hash = hashlib.sha256(token.encode()).hexdigest()
    validate_config(row, m.config_schema)
    for inst in await db.scalars(
        select(Instance).where(Instance.plugin_name == m.name).with_for_update()
    ):
        validate_config(inst, m.instance_config_schema)
    settings = await db.get(SystemSettings, 1)
    await db.commit()
    state.tokens[m.name] = token
    return {
        "session_token": token,
        "host": {
            "host_version": "1.0.0.dev0",
            "protocol": 1,
            "host_boot_id": state.boot_id,
            "markdown": "pushikoo-md-1",
            "max_upload_bytes": 52428800,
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
    payload: HostHeartbeat,
    _: str = Depends(session_token),
    db: AsyncSession = Depends(session),
):
    pending()


@host.post(
    "/files",
    response_model=UploadedFile,
    status_code=201,
    responses={401: {"model": ErrorOut}, 413: {"model": ErrorOut}},
)
async def upload_file(
    call_id: str = Form(...),
    file: UploadFile = Upload(...),
    _: str = Depends(session_token),
    db: AsyncSession = Depends(session),
):
    pending()


@host.get(
    "/files/{id}",
    response_class=Response,
    responses={401: {"model": ErrorOut}, 404: {"model": ErrorOut}},
)
async def download_file(
    id: UUID,
    _: str = Depends(session_token),
    db: AsyncSession = Depends(session),
):
    pending()
