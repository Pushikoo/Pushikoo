from uuid import UUID

from pydantic import BaseModel


class CronCreate(BaseModel):
    flow_id: UUID
    cron: str


class CronListFilter(BaseModel):
    flow_id: UUID | None = None
    cron: str | None = None
    limit: int | None = None
    offset: int | None = None


class Cron(BaseModel):
    id: UUID
    flow_id: UUID
    cron: str
