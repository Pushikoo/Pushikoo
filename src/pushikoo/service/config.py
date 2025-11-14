from typing import Generic, TypeVar

from loguru import logger
from pydantic import BaseModel

from pushikoo.db import Config as ConfigDB, get_session
from pushikoo.model.config import SystemConfig

TCONFIG = TypeVar("TCONFIG", bound=BaseModel)


class ConfigService(Generic[TCONFIG]):
    def __init__(self, id_: str, model_type: type[TCONFIG] = None):
        self.id = id_
        self.model: type[BaseModel] = model_type

    def get(self) -> TCONFIG:
        with get_session() as session:
            row = session.get(ConfigDB, self.id)
            if row and row.value is not None:
                return self.model.model_validate(row.value)
            cfg = self.model()
            return cfg

    def set(self, config: TCONFIG):
        data = config.model_dump()
        with get_session() as session:
            row = session.get(ConfigDB, self.id)
            if row is None:
                row = ConfigDB(key=self.id, value=data)
            else:
                row.value = data
            session.add(row)
            session.commit()
        logger.info(f"Updated config: {self.id}")

    def delete(self) -> bool:
        with get_session() as session:
            row = session.get(ConfigDB, self.id)
            if row is not None:
                session.delete(row)
                session.commit()
                logger.info(f"Deleted config: {self.id}")
                return True
            return False
