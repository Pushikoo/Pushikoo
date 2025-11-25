from typing import Any

from fastapi import APIRouter, HTTPException, Response, status
from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError

from pushikoo.model.adapter import (
    AdapterInstance,
    AdapterInstanceCreate,
    AdapterInstanceListFilter,
)
from pushikoo.service.adapter import AdapterInstanceService


router = APIRouter(prefix="/adapter-instances", tags=["adapter-instances"])


@router.post("/{adapter_name}/{identifier}", status_code=status.HTTP_201_CREATED)
def create_adapter_instance(adapter_name: str, identifier: str) -> AdapterInstance:
    try:
        return AdapterInstanceService.create(
            AdapterInstanceCreate(adapter_name=adapter_name, identifier=identifier)
        )
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )


@router.get("/{adapter_name}/{identifier}/config")
def get_adapter_instance_config(adapter_name: str, identifier: str) -> dict:
    try:
        config = AdapterInstanceService.get_config(adapter_name, identifier)
        return config.model_dump()
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )


@router.post("/{adapter_name}/{identifier}/config")
def set_adapter_instance_config(
    adapter_name: str, identifier: str, config: dict[str, Any]
) -> dict:
    try:
        return AdapterInstanceService.set_config(adapter_name, identifier, config)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )
    except ValidationError as e:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=jsonable_encoder(e.errors()),
        )


@router.get("")
def list_adapter_instances(
    adapter_name: str | None = None,
    identifier: str | None = None,
    limit: int | None = None,
    offset: int | None = None,
) -> list[AdapterInstance]:
    filter_obj = AdapterInstanceListFilter(
        adapter_name=adapter_name,
        identifier=identifier,
        limit=limit,
        offset=offset,
    )
    return AdapterInstanceService.list(filter_obj)


@router.delete("/{adapter_name}/{identifier}", status_code=status.HTTP_204_NO_CONTENT)
def delete_adapter_instance(adapter_name: str, identifier: str) -> Response:
    try:
        AdapterInstanceService.delete(adapter_name, identifier)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter instance not found"
        )
