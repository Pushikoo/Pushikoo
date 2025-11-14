from fastapi import APIRouter, HTTPException, Response, status

from pushikoo.model.adapter import AdapterInstance
from pushikoo.service.refresh_base import WarningService


router = APIRouter(prefix="/warning", tags=["warning"])


@router.post("/recipient", status_code=status.HTTP_201_CREATED)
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
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get("/recipient")
def list_recipients() -> list[AdapterInstance]:
    try:
        return WarningService.list_recipients()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.delete(
    "/recipient/{adapter_name}/{identifier}",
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
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )
