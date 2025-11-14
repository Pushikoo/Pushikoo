from fastapi import APIRouter, HTTPException, Response, status

from pushikoo.model.push_task import (
    PushStatus,
    PushTask,
    PushTaskCreate,
    PushTaskListFilter,
)
from pushikoo.service.refresh_base import PushTaskService


router = APIRouter(prefix="/pushtask", tags=["pushtask"])


@router.post("", status_code=status.HTTP_201_CREATED)
def create_push_task(payload: PushTaskCreate) -> PushTask:
    try:
        return PushTaskService.create(payload)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get("")
def list_push_tasks(
    pusher_adapter_name: str | None = None,
    pusher_identifier: str | None = None,
    message_identifier: str | None = None,
    getter_name: str | None = None,
    status: PushStatus | None = None,
    limit: int | None = None,
    offset: int | None = None,
) -> list[PushTask]:
    try:
        filter_obj = None
        if any(
            param is not None
            for param in [
                pusher_adapter_name,
                pusher_identifier,
                message_identifier,
                getter_name,
                status,
                limit,
                offset,
            ]
        ):
            filter_obj = PushTaskListFilter(
                pusher_adapter_name=pusher_adapter_name,
                pusher_identifier=pusher_identifier,
                message_identifier=message_identifier,
                getter_name=getter_name,
                status=status,
                limit=limit,
                offset=offset,
            )
        return PushTaskService.list(filter_obj)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get(
    "/{pusher_adapter_name}/{pusher_identifier}/{getter_name}/{message_identifier}"
)
def get_push_task(
    pusher_adapter_name: str,
    pusher_identifier: str,
    getter_name: str,
    message_identifier: str,
) -> PushTask:
    try:
        return PushTaskService.get(
            pusher_adapter_name=pusher_adapter_name,
            pusher_identifier=pusher_identifier,
            message_identifier=message_identifier,
            getter_name=getter_name,
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Push task not found"
        )


@router.delete(
    "/{pusher_adapter_name}/{pusher_identifier}/{getter_name}/{message_identifier}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_push_task(
    pusher_adapter_name: str,
    pusher_identifier: str,
    getter_name: str,
    message_identifier: str,
) -> Response:
    try:
        PushTaskService.delete(
            pusher_adapter_name=pusher_adapter_name,
            pusher_identifier=pusher_identifier,
            message_identifier=message_identifier,
            getter_name=getter_name,
        )
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Push task not found")
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )
