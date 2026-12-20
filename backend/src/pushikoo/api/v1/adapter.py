from typing import Any

from fastapi import APIRouter, HTTPException, Response, status
from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError

from pushikoo.model.adapter import (
    AdapterInstance,
    AdapterInstanceCreate,
    AdapterInstanceListFilter,
    AdapterMeta,
)
from pushikoo.service.adapter import AdapterInstanceService, AdapterService

router = APIRouter(prefix="/adapters", tags=["adapters"])


@router.get("")
def list_adapters() -> list[AdapterMeta]:
    return [meta for _, meta in AdapterService.list_all_adapter_with_type()]


@router.get("/{adapter_name}/config")
def get_adapter_config(adapter_name: str) -> dict:
    try:
        return AdapterService.get_config(adapter_name)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )


@router.put("/{adapter_name}/config")
def set_adapter_config(adapter_name: str, config: dict[str, Any]) -> dict:
    try:
        return AdapterService.set_config(adapter_name, config)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )
    except ValidationError as e:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=jsonable_encoder(e.errors()),
        )


@router.get("/{adapter_name}/config/schema")
def get_adapter_config_schema(adapter_name: str) -> dict:
    try:
        from pushikoo.api.test import ComplexFormModel

        return ComplexFormModel.model_json_schema()
        return AdapterService.get_config_jsonschema(adapter_name)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )


@router.get("/{adapter_name}/instance-config/schema")
def get_adapter_instance_config_schema(adapter_name: str) -> dict:
    try:
        return AdapterService.get_instance_config_jsonschema(adapter_name)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )


@router.get("/{adapter_name}/instances")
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


@router.post(
    "/{adapter_name}/instances/{identifier}", status_code=status.HTTP_201_CREATED
)
def create_adapter_instance(adapter_name: str, identifier: str) -> AdapterInstance:
    try:
        return AdapterInstanceService.create(
            AdapterInstanceCreate(adapter_name=adapter_name, identifier=identifier)
        )
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )


@router.get("/{adapter_name}/instances/{identifier}/config")
def get_adapter_instance_config(adapter_name: str, identifier: str) -> dict:
    try:
        config = AdapterInstanceService.get_config(adapter_name, identifier)
        return config.model_dump()
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )


@router.put("/{adapter_name}/instances/{identifier}/config")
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


@router.delete(
    "/{adapter_name}/instances/{identifier}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_adapter_instance(adapter_name: str, identifier: str) -> Response:
    try:
        AdapterInstanceService.delete(adapter_name, identifier)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter instance not found"
        )
