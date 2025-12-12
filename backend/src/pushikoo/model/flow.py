from uuid import UUID

from pydantic import BaseModel


class FlowCreate(BaseModel):
    getter_instance_id: UUID
    nodes: list[UUID]  # adapter_instance_id list


class FlowUpdate(BaseModel):
    getter_instance_id: UUID | None = None
    nodes: list[UUID] | None = None


class FlowListFilter(BaseModel):
    getter_instance_id: UUID | None = None
    limit: int | None = None
    offset: int | None = None


class Flow(BaseModel):
    id: UUID
    getter_instance_id: UUID
    getter_name: str
    getter_identifier: str
    nodes: list[UUID]  # adapter_instance_id list
