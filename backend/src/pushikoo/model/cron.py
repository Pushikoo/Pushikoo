from uuid import UUID

from pydantic import BaseModel


class CronCreate(BaseModel):
    getter_instance_id: UUID
    cron: str


class CronListFilter(BaseModel):
    getter_instance_id: UUID | None = None
    cron: str | None = None
    limit: int | None = None
    offset: int | None = None


class Cron(BaseModel):
    id: UUID
    getter_instance_id: UUID
    getter_name: str
    getter_identifier: str
    cron: str
