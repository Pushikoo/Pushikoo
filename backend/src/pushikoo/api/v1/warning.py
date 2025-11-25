from fastapi import APIRouter, HTTPException, Response, status

from pushikoo.model.adapter import AdapterInstance
from pushikoo.service.refresh_base import WarningService


router = APIRouter(prefix="/warnings", tags=["warnings"])


@router.post("/recipients", status_code=status.HTTP_201_CREATED)
def add_recipient(payload: AdapterInstance) -> Response:
    try:
        WarningService.add_recipient(payload)
        return Response(status_code=status.HTTP_201_CREATED)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter instance not found"
        )
    except FileExistsError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Recipient already exists"
        )


@router.get("/recipients")
def list_recipients(
    limit: int | None = None,
    offset: int | None = None,
) -> list[AdapterInstance]:
    return WarningService.list_recipients(limit=limit, offset=offset)


@router.delete(
    "/recipients/{adapter_name}/{identifier}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_recipient(adapter_name: str, identifier: str) -> Response:
    try:
        WarningService.remove_recipient(
            AdapterInstance(adapter_name=adapter_name, identifier=identifier)
        )
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except (KeyError, LookupError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Recipient not found"
        )
