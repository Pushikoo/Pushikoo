from pydantic import BaseModel


class AdapterInstanceCreate(BaseModel):
    adapter_name: str
    identifier: str


class AdapterInstanceUpdate(BaseModel):
    adapter_name: str | None = None
    identifier: str | None = None


class AdapterInstanceListFilter(BaseModel):
    adapter_name: str | None = None
    identifier: str | None = None
    limit: int | None = None
    offset: int | None = None


class AdapterInstance(BaseModel):
    adapter_name: str
    identifier: str


class PairCreate(BaseModel):
    getter_name: str
    getter_identifier: str
    pusher_adapter_name: str
    pusher_identifier: str


class PairUpdate(BaseModel):
    getter_name: str | None = None
    getter_identifier: str | None = None
    pusher_adapter_name: str | None = None
    pusher_identifier: str | None = None


class PairListFilter(BaseModel):
    getter_name: str | None = None
    getter_identifier: str | None = None
    pusher_adapter_name: str | None = None
    pusher_identifier: str | None = None


class Pair(BaseModel):
    getter_name: str
    getter_identifier: str
    pusher_adapter_name: str
    pusher_identifier: str
