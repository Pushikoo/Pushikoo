from uuid import UUID

from pydantic import BaseModel


class FlowNode(BaseModel):
    adapter_name: str
    identifier: str


class FlowCreate(BaseModel):
    getter_name: str
    getter_identifier: str
    nodes: list[FlowNode]


class FlowUpdate(BaseModel):
    getter_name: str | None = None
    getter_identifier: str | None = None
    nodes: list[FlowNode] | None = None


class FlowListFilter(BaseModel):
    getter_name: str | None = None
    getter_identifier: str | None = None
    limit: int | None = None
    offset: int | None = None


class Flow(BaseModel):
    id: UUID
    getter_name: str
    getter_identifier: str
    nodes: list[FlowNode]

