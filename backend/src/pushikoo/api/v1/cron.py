from fastapi import APIRouter, HTTPException, Response, status

from pushikoo.model.cron import Cron, CronCreate, CronListFilter
from pushikoo.service.refresh import CronService


router = APIRouter(prefix="/crons", tags=["crons"])


@router.post("", status_code=status.HTTP_201_CREATED)
def create_cron(payload: CronCreate) -> Cron:
    return CronService.create(payload)


@router.get("")
def list_crons(
    getter_name: str | None = None,
    getter_identifier: str | None = None,
    cron: str | None = None,
    limit: int | None = None,
    offset: int | None = None,
) -> list[Cron]:
    filter_obj = CronListFilter(
        getter_name=getter_name,
        getter_identifier=getter_identifier,
        cron=cron,
        limit=limit,
        offset=offset,
    )
    return CronService.list(filter_obj)


@router.delete(
    "/{getter_name}/{getter_identifier}/{cron:path}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_cron(getter_name: str, getter_identifier: str, cron: str) -> Response:
    try:
        CronService.delete(getter_name, getter_identifier, cron)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Cron not found"
        )
