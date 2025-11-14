from enum import StrEnum

from pydantic import BaseModel


class PushStatus(StrEnum):
    WAITING = "waiting"
    PUSHING = "pushing"
    DONE = "done"
    FAILED = "failed"


class PushTaskCreate(BaseModel):
    pusher_adapter_name: str
    pusher_identifier: str
    message_identifier: str
    getter_name: str


class PushTaskListFilter(BaseModel):
    pusher_adapter_name: str | None = None
    pusher_identifier: str | None = None
    message_identifier: str | None = None
    getter_name: str | None = None
    status: PushStatus | None = None
    limit: int | None = None
    offset: int | None = None


class PushTask(BaseModel):
    pusher_adapter_name: str
    pusher_identifier: str
    message_identifier: str
    getter_name: str
    status: PushStatus
    retry_count: int
    created_at: str
