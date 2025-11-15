from typing import Any

from fastapi import APIRouter

from pushikoo.model.config import SystemConfig
from pushikoo.service.config import ConfigService

router = APIRouter(prefix="/system", tags=["system"])


@router.get("/config")
def get_system_config() -> SystemConfig:
    return ConfigService(id_="system", model_type=SystemConfig).get()


@router.post("/config")
def set_system_config(config: dict[str, Any]) -> SystemConfig:
    cfg = SystemConfig.model_validate(config)
    service = ConfigService(id_="system", model_type=SystemConfig)
    service.set(cfg)
    return service.get()
