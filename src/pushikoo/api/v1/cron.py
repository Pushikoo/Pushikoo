from fastapi import APIRouter, HTTPException, Response, status

from pushikoo.model.cron import Cron, CronCreate, CronListFilter
from pushikoo.service.refresh import CronService


router = APIRouter(prefix="/cron", tags=["cron"])


@router.post("", status_code=status.HTTP_201_CREATED)
def create_cron(payload: CronCreate) -> Cron:
    try:
        return CronService.create(payload)
    except Exception:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Internal Server Error")


@router.get("")
def list_crons(
    getter_name: str | None = None,
    getter_identifier: str | None = None,
    cron: str | None = None,
) -> list[Cron]:
    try:
        filter_obj = None
        if getter_name is not None or getter_identifier is not None or cron is not None:
            filter_obj = CronListFilter(
                getter_name=getter_name,
                getter_identifier=getter_identifier,
                cron=cron,
            )
        return CronService.list(filter_obj)
    except Exception:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Internal Server Error")


@router.delete(
    "/{getter_name}/{getter_identifier}/{cron:path}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_cron(getter_name: str, getter_identifier: str, cron: str) -> Response:
    try:
        CronService.delete(getter_name, getter_identifier, cron)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cron not found")
    except Exception:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Internal Server Error")
