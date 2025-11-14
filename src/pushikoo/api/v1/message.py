from fastapi import APIRouter, HTTPException, Response, status

from pushikoo.model.message import (
    Message,
    MessageCreate,
    MessageListFilter,
    MessageUpdate,
)
from pushikoo.service.message import MessageService


router = APIRouter(prefix="/message", tags=["message"])


@router.post("", status_code=status.HTTP_201_CREATED)
def create_message(payload: MessageCreate) -> Message:
    try:
        return MessageService.create(payload)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get("")
def list_messages(
    message_identifier: str | None = None,
    getter_name: str | None = None,
    ts: float | None = None,
    ts_from: float | None = None,
    ts_to: float | None = None,
    limit: int | None = None,
    offset: int | None = None,
    newest_first: bool = True,
) -> list[Message]:
    try:
        filter_obj = None
        if (
            any(
                param is not None
                for param in [
                    message_identifier,
                    getter_name,
                    ts,
                    ts_from,
                    ts_to,
                    limit,
                    offset,
                ]
            )
            or not newest_first
        ):
            filter_obj = MessageListFilter(
                message_identifier=message_identifier,
                getter_name=getter_name,
                ts=ts,
                ts_from=ts_from,
                ts_to=ts_to,
                limit=limit,
                offset=offset,
                newest_first=newest_first,
            )
        return MessageService.list(filter_obj)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get("/{getter_name}/{message_identifier}")
def get_message(message_identifier: str, getter_name: str) -> Message:
    try:
        return MessageService.get(message_identifier, getter_name)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Message not found"
        )


@router.delete(
    "/{getter_name}/{message_identifier}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_message(message_identifier: str, getter_name: str) -> Response:
    try:
        MessageService.delete(message_identifier, getter_name)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.patch(
    "/{getter_name}/{message_identifier}", status_code=status.HTTP_204_NO_CONTENT
)
def update_message(
    message_identifier: str, getter_name: str, payload: MessageUpdate
) -> Response:
    try:
        MessageService.update(message_identifier, getter_name, payload)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )
