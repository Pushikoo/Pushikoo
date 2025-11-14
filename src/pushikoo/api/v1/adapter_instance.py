from fastapi import APIRouter, HTTPException, Response, status

from pushikoo.model.adapter import (
    AdapterInstance,
    AdapterInstanceCreate,
    AdapterInstanceListFilter,
)
from pushikoo.service.adapter import AdapterInstanceService


router = APIRouter(prefix="/adapter-instance", tags=["adapter-instance"])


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
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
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
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get("")
def list_adapter_instances(
    adapter_name: str | None = None,
    identifier: str | None = None,
) -> list[AdapterInstance]:
    try:
        filter_obj = None
        if adapter_name is not None or identifier is not None:
            filter_obj = AdapterInstanceListFilter(
                adapter_name=adapter_name,
                identifier=identifier,
            )
        return AdapterInstanceService.list(filter_obj)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.delete("/{adapter_name}/{identifier}", status_code=status.HTTP_204_NO_CONTENT)
def delete_adapter_instance(adapter_name: str, identifier: str) -> Response:
    try:
        AdapterInstanceService.delete(adapter_name, identifier)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Adapter instance not found")
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )
