from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel


class FlowCreate(BaseModel):
    nodes: list[UUID]  # adapter_instance_id list, first must be getter


class FlowUpdate(BaseModel):
    nodes: list[UUID] | None = None  # if provided, first must be getter


class FlowListFilter(BaseModel):
    getter_instance_id: UUID | None = None  # filter by first node (= getter)
    limit: int | None = None
    offset: int | None = None


class Flow(BaseModel):
    id: UUID
    nodes: list[UUID]  # adapter_instance_id list, first is getter


class FlowInstanceStatus(StrEnum):
    WAITING = "waiting"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class FlowInstanceListFilter(BaseModel):
    flow_id: UUID | None = None
    status: FlowInstanceStatus | None = None
    limit: int | None = None
    offset: int | None = None


class FlowInstance(BaseModel):
    id: UUID
    flow_id: UUID
    status: FlowInstanceStatus
