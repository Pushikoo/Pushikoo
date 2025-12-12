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
