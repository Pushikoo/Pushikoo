from pydantic import BaseModel


class CronCreate(BaseModel):
    getter_name: str
    getter_identifier: str
    cron: str


class CronListFilter(BaseModel):
    getter_name: str | None = None
    getter_identifier: str | None = None
    cron: str | None = None
    limit: int | None = None
    offset: int | None = None


class CronUpdate(BaseModel):
    getter_name: str | None = None
    getter_identifier: str | None = None
    cron: str | None = None


class Cron(BaseModel):
    getter_name: str
    getter_identifier: str
    cron: str
