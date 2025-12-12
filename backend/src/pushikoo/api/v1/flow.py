from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status

from pushikoo.model.flow import Flow, FlowCreate, FlowListFilter, FlowUpdate
from pushikoo.service.refresh import FlowService


router = APIRouter(prefix="/flows", tags=["flows"])


@router.post("", status_code=status.HTTP_201_CREATED)
def create_flow(payload: FlowCreate) -> Flow:
    return FlowService.create(payload)


@router.get("")
def list_flows(
    getter_name: str | None = None,
    getter_identifier: str | None = None,
    limit: int | None = None,
    offset: int | None = None,
) -> list[Flow]:
    filter_obj = FlowListFilter(
        getter_name=getter_name,
        getter_identifier=getter_identifier,
        limit=limit,
        offset=offset,
    )
    return FlowService.list_(filter_obj)


@router.get("/{flow_id}")
def get_flow(flow_id: UUID) -> Flow:
    try:
        return FlowService.get(flow_id)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Flow not found"
        )


@router.put("/{flow_id}")
def update_flow(flow_id: UUID, payload: FlowUpdate) -> Flow:
    try:
        return FlowService.update(flow_id, payload)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Flow not found"
        )


@router.delete("/{flow_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_flow(flow_id: UUID) -> Response:
    try:
        FlowService.delete(flow_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Flow not found"
        )
