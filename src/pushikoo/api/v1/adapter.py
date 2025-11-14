from fastapi import APIRouter, HTTPException, status

from pushikoo.service.adapter import AdapterService
from pushikoo_interface import AdapterMeta


router = APIRouter(prefix="/adapter", tags=["adapter"])


@router.get("")
def list_adapters() -> list[AdapterMeta]:
    try:
        return [meta for _, meta in AdapterService.list_all_adapter()]
    except Exception:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Internal Server Error")
