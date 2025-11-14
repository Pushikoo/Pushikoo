from fastapi import APIRouter, HTTPException, status

from pushikoo.service.adapter import AdapterService
from pushikoo_interface import AdapterMeta


router = APIRouter(prefix="/adapter", tags=["adapter"])


@router.get("")
def list_adapters() -> list[AdapterMeta]:
    try:
        return [meta for _, meta in AdapterService.list_all_adapter()]
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get("/{adapter_name}/config")
def get_adapter_config(adapter_name: str) -> dict:
    try:
        return AdapterService.get_config(adapter_name)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get("/{adapter_name}/config-schema")
def get_adapter_config_schema(adapter_name: str) -> dict:
    try:
        return AdapterService.get_config_jsonschema(adapter_name)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get("/{adapter_name}/instance-config-schema")
def get_adapter_instance_config_schema(adapter_name: str) -> dict:
    try:
        return AdapterService.get_instance_config_jsonschema(adapter_name)
    except KeyError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Adapter not found"
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )
