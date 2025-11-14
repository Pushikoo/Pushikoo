from fastapi import APIRouter, HTTPException, status

from pushikoo.model.config import SystemConfig
from pushikoo.service.config import ConfigService

router = APIRouter(prefix="/system", tags=["system"])


@router.get("/config")
def get_system_config() -> SystemConfig:
    return ConfigService(id_="system", model_type=SystemConfig).get()
