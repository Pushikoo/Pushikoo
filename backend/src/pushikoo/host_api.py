from uuid import UUID

from fastapi import APIRouter, Depends, Form, HTTPException, Security, UploadFile
from fastapi import File as Upload
from fastapi.responses import Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from .database import session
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
async def register(payload: HostRegistration, db: AsyncSession = Depends(session)):
    pending()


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
