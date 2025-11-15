from importlib.metadata import EntryPoint, entry_points
from pathlib import Path
from typing import Any, Type

from loguru import logger
from pushikoo_interface import (
    Adapter,
    AdapterFrameworkContext as AdapterFrameworkContextInterface,
)
from pushikoo_interface import Adapter as InterfaceAdapter
from pushikoo_interface import AdapterMeta, get_adapter_config_types
from pydantic import BaseModel, ValidationError
from sqlmodel import select

from pushikoo.db import AdapterInstance as AdapterInstanceDB
from pushikoo.db import AdapterInstancePair as AdapterInstancePairDB
from pushikoo.db import get_session
from pushikoo.model.adapter import (
    AdapterInstance,
    AdapterInstanceCreate,
    AdapterInstanceListFilter,
    AdapterInstanceUpdate,
    Pair,
    PairCreate,
    PairListFilter,
    PairUpdate,
)
from pushikoo.model.config import SystemConfig
from pushikoo.service.config import ConfigService
from pushikoo.util.setting import DATA_DIR

ADAPTER_ENTRY_GROUP = "pushikoo.adapter"


class AdapterFrameworkContext(AdapterFrameworkContextInterface):
    storage_base_path: Path = DATA_DIR / "adapters" / "storage"

    def get_proxies(self) -> dict[str, str]:
        return ConfigService("system", SystemConfig).get().network.proxies


class AdapterService:
    """Service for managing adapter discovery and instantiation."""

    @staticmethod
    def _discover() -> list[EntryPoint]:
        """Discover all adapter entry points."""
        return list(entry_points().select(group=ADAPTER_ENTRY_GROUP))

    @staticmethod
    def list_all_adapter():
        """List all available adapter classes with their metadata."""
        adapters: list[tuple[type, AdapterMeta]] = []
        for ep in AdapterService._discover():
            cls = ep.load()
            meta = getattr(cls, "meta", None)
            if not isinstance(meta, AdapterMeta):
                raise TypeError(f"Adapter {ep.name} has invalid or missing meta")
            adapters.append((cls, meta))
        return adapters

    @staticmethod
    def get_clsobj_by_name(adapter_name) -> type[Adapter]:
        """Get adapter class by name."""
        adapter_matched = [
            (adapter_class, adapter_meta)
            for adapter_class, adapter_meta in AdapterService.list_all_adapter()
            if adapter_meta.name == adapter_name
        ]
        if not adapter_matched:
            raise KeyError(f"Adapter class {adapter_name} not found")

        AdapterClass, adapter_meta = adapter_matched[0]
        return AdapterClass

    @staticmethod
    def create_instance(name: str, identifier: str):
        """Create an adapter instance."""
        obj = AdapterService.get_clsobj_by_name(name)
        adapter_config_type, adapter_config_inst_type = get_adapter_config_types(obj)
        ctx = AdapterFrameworkContext()
        ctx.get_config = lambda: ConfigService(name, adapter_config_type).get()
        ctx.get_instance_config = lambda: ConfigService(
            f"{name}.{identifier}", adapter_config_inst_type
        ).get()
        instance = obj.create(identifier=identifier, ctx=ctx)
        logger.debug(f"Created adapter instance: {name}.{identifier}")
        return instance

    @staticmethod
    def get_config(name: str) -> dict:
        obj = AdapterService.get_clsobj_by_name(name)
        adapter_config_type, _ = get_adapter_config_types(obj)

        return ConfigService(name, adapter_config_type).get().model_dump()

    @staticmethod
    def set_config(name: str, config_data: dict[str, Any]) -> dict:
        obj = AdapterService.get_clsobj_by_name(name)
        adapter_config_type, _ = get_adapter_config_types(obj)
        try:
            config_model = adapter_config_type.model_validate(config_data)
        except ValidationError as e:
            logger.warning(
                f"Failed to validate adapter config for {name} when setting: {e}"
            )
            raise

        ConfigService(name, adapter_config_type).set(config_model)
        return config_model.model_dump()

    @staticmethod
    def get_config_jsonschema(name: str) -> dict:
        obj = AdapterService.get_clsobj_by_name(name)
        adapter_config_type, adapter_config_inst_type = get_adapter_config_types(obj)
        return adapter_config_type.model_json_schema()

    @staticmethod
    def get_instance_config_jsonschema(name: str) -> dict:
        obj = AdapterService.get_clsobj_by_name(name)
        adapter_config_type, adapter_config_inst_type = get_adapter_config_types(obj)
        return adapter_config_inst_type.model_json_schema()


class AdapterInstanceService:
    instance_objects: list[InterfaceAdapter] = []

    @staticmethod
    def init() -> None:
        logger.info("Initializing adapter instances from database")
        with get_session() as session:
            rows = session.exec(select(AdapterInstanceDB)).all()

        AdapterInstanceService.instance_objects = [
            AdapterService.create_instance(row.adapter_name, row.identifier)
            for row in rows
        ]

    @staticmethod
    def get_object(adapter_name: str, identifier: str) -> InterfaceAdapter:
        return next(
            i
            for i in AdapterInstanceService.instance_objects
            if i.adapter_name == adapter_name and i.identifier == identifier
        )

    @staticmethod
    def create(instance_create: AdapterInstanceCreate) -> AdapterInstance:
        with get_session() as session:
            session.add(
                AdapterInstanceDB(
                    adapter_name=instance_create.adapter_name,
                    identifier=instance_create.identifier,
                )
            )
            session.commit()
        AdapterInstanceService.instance_objects.append(
            AdapterService.create_instance(
                instance_create.adapter_name, instance_create.identifier
            )
        )
        logger.info(
            f"Created adapter instance: {instance_create.adapter_name}.{instance_create.identifier}"
        )
        return AdapterInstance(
            adapter_name=instance_create.adapter_name,
            identifier=instance_create.identifier,
        )

    @staticmethod
    def list(filter: AdapterInstanceListFilter) -> list[AdapterInstance]:
        with get_session() as session:
            q = select(AdapterInstanceDB)
            if filter:
                if filter.adapter_name is not None:
                    q = q.where(AdapterInstanceDB.adapter_name == filter.adapter_name)
                if filter.identifier is not None:
                    q = q.where(AdapterInstanceDB.identifier == filter.identifier)
            q = q.order_by(AdapterInstanceDB.adapter_name, AdapterInstanceDB.identifier)
            if filter and filter.offset is not None:
                q = q.offset(filter.offset)
            if filter and filter.limit is not None:
                q = q.limit(filter.limit)
            rows = session.exec(q).all()
            return [
                AdapterInstance(adapter_name=i.adapter_name, identifier=i.identifier)
                for i in rows
            ]

    @staticmethod
    def delete(adapter_name: str, identifier: str) -> None:
        with get_session() as session:
            instance_record = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == adapter_name)
                    & (AdapterInstanceDB.identifier == identifier)
                )
            ).first()

            if not instance_record:
                raise ValueError("Not found")

            session.delete(instance_record)
            session.commit()

        [
            AdapterInstanceService.instance_objects.remove(i)
            for i in AdapterInstanceService.instance_objects.copy()
            if i.adapter_name == adapter_name and i.identifier == identifier
        ]
        logger.info(f"Deleted adapter instance: {adapter_name}.{identifier}")

    @staticmethod
    def get_config(name, identifier):
        obj = AdapterService.get_clsobj_by_name(name)
        _, adapter_inst_config_type = get_adapter_config_types(obj)
        return ConfigService(f"{name}.{identifier}", adapter_inst_config_type).get()

    @staticmethod
    def set_config(name: str, identifier: str, config_data: dict[str, Any]) -> dict:
        obj = AdapterService.get_clsobj_by_name(name)
        _, adapter_inst_config_type = get_adapter_config_types(obj)
        try:
            config_model = adapter_inst_config_type.model_validate(config_data)
        except ValidationError as e:
            logger.warning(
                f"Failed to validate adapter instance config for {name}.{identifier} when setting: {e}"
            )
            raise

        ConfigService(f"{name}.{identifier}", adapter_inst_config_type).set(
            config_model
        )
        return config_model.model_dump()


class PairService:
    @staticmethod
    def create(pair_create: PairCreate) -> Pair:
        with get_session() as session:
            getter_db = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == pair_create.getter_name)
                    & (AdapterInstanceDB.identifier == pair_create.getter_identifier)
                )
            ).one()
            pusher_db = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == pair_create.pusher_adapter_name)
                    & (AdapterInstanceDB.identifier == pair_create.pusher_identifier)
                )
            ).one()
            session.add(
                AdapterInstancePairDB(
                    getter_instance_id=getter_db.id, pusher_instance_id=pusher_db.id
                )
            )
            session.commit()
        logger.info(
            f"Created pair: {pair_create.getter_name}.{pair_create.getter_identifier} -> {pair_create.pusher_adapter_name}.{pair_create.pusher_identifier}"
        )
        return Pair(
            getter_name=pair_create.getter_name,
            getter_identifier=pair_create.getter_identifier,
            pusher_adapter_name=pair_create.pusher_adapter_name,
            pusher_identifier=pair_create.pusher_identifier,
        )

    @staticmethod
    def list(filter: PairListFilter) -> list[Pair]:
        with get_session() as session:
            q = select(AdapterInstancePairDB)

            if filter:
                if (
                    filter.getter_name is not None
                    and filter.getter_identifier is not None
                ):
                    getter_db = session.exec(
                        select(AdapterInstanceDB).where(
                            (AdapterInstanceDB.adapter_name == filter.getter_name)
                            & (AdapterInstanceDB.identifier == filter.getter_identifier)
                        )
                    ).one()
                    q = q.where(
                        AdapterInstancePairDB.getter_instance_id == getter_db.id
                    )
                if (
                    filter.pusher_adapter_name is not None
                    and filter.pusher_identifier is not None
                ):
                    pusher_db = session.exec(
                        select(AdapterInstanceDB).where(
                            (
                                AdapterInstanceDB.adapter_name
                                == filter.pusher_adapter_name
                            )
                            & (AdapterInstanceDB.identifier == filter.pusher_identifier)
                        )
                    ).one()
                    q = q.where(
                        AdapterInstancePairDB.pusher_instance_id == pusher_db.id
                    )

            rows = session.exec(q).all()
            # Expand to names via relationships
            result: list[Pair] = []
            for p in rows:
                # lazy load relationships
                getter = session.exec(
                    select(AdapterInstanceDB).where(
                        AdapterInstanceDB.id == p.getter_instance_id
                    )
                ).one()
                pusher = session.exec(
                    select(AdapterInstanceDB).where(
                        AdapterInstanceDB.id == p.pusher_instance_id
                    )
                ).one()
                result.append(
                    Pair(
                        getter_name=getter.adapter_name,
                        getter_identifier=getter.identifier,
                        pusher_adapter_name=pusher.adapter_name,
                        pusher_identifier=pusher.identifier,
                    )
                )
            return result

    @staticmethod
    def delete(
        getter_name: str,
        getter_identifier: str,
        pusher_adapter_name: str,
        pusher_identifier: str,
    ) -> None:
        with get_session() as session:
            getter_db = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == getter_name)
                    & (AdapterInstanceDB.identifier == getter_identifier)
                )
            ).one()
            pusher_db = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == pusher_adapter_name)
                    & (AdapterInstanceDB.identifier == pusher_identifier)
                )
            ).one()

            pair_record = session.exec(
                select(AdapterInstancePairDB).where(
                    (AdapterInstancePairDB.getter_instance_id == getter_db.id)
                    & (AdapterInstancePairDB.pusher_instance_id == pusher_db.id)
                )
            ).first()

            if not pair_record:
                raise ValueError("Not found")

            session.delete(pair_record)
            session.commit()
        logger.info(
            f"Deleted pair: {getter_name}.{getter_identifier} -> {pusher_adapter_name}.{pusher_identifier}"
        )
