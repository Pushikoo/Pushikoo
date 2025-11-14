from fastapi import APIRouter, HTTPException, status

from pushikoo.model.config import SystemConfig
from pushikoo.service.config import ConfigService

router = APIRouter(prefix="/system", tags=["system"])


@router.get("/config")
def get_system_config() -> SystemConfig:
    try:
        return ConfigService(id_="system", model_type=SystemConfig).get()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )
