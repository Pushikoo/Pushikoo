from loguru import logger
from pushikoo_interface import Pusher, Struct
from sqlmodel import select

from pushikoo.db import AdapterInstance as AdapterInstanceDB
from pushikoo.db import WarningRecipient as WarningRecipientDB
from pushikoo.db import get_session
from pushikoo.model.adapter import AdapterInstance
from pushikoo.service.adapter import AdapterInstanceService


class WarningService:
    @staticmethod
    def add_recipient(adapter: AdapterInstance) -> None:
        with get_session() as session:
            adapter_instance = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == adapter.adapter_name)
                    & (AdapterInstanceDB.identifier == adapter.identifier)
                )
            ).first()

            if not adapter_instance:
                raise KeyError(
                    f"Adapter instance {adapter.adapter_name}.{adapter.identifier} not found"
                )

            existing = session.exec(
                select(WarningRecipientDB).where(
                    WarningRecipientDB.adapter_instance_id == adapter_instance.id
                )
            ).first()

            if existing:
                raise FileExistsError(
                    f"Adapter instance {adapter.adapter_name}.{adapter.identifier} already exists"
                )

            recipient = WarningRecipientDB(adapter_instance_id=adapter_instance.id)
            session.add(recipient)
            session.commit()
            logger.info(
                f"Added warning recipient {adapter.adapter_name}.{adapter.identifier}"
            )

    @staticmethod
    def remove_recipient(adapter: AdapterInstance) -> None:
        with get_session() as session:
            adapter_instance = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == adapter.adapter_name)
                    & (AdapterInstanceDB.identifier == adapter.identifier)
                )
            ).first()

            if not adapter_instance:
                raise KeyError(
                    f"Adapter instance {adapter.adapter_name}.{adapter.identifier} not found"
                )

            recipient = session.exec(
                select(WarningRecipientDB).where(
                    WarningRecipientDB.adapter_instance_id == adapter_instance.id
                )
            ).first()

            if not recipient:
                raise LookupError(
                    f"Warning recipient {adapter.adapter_name}.{adapter.identifier} not found"
                )

            session.delete(recipient)
            session.commit()
            logger.info(
                f"Removed warning recipient {adapter.adapter_name}.{adapter.identifier}"
            )

    @staticmethod
    def list_recipients(
        limit: int | None = None,
        offset: int | None = None,
    ) -> list[AdapterInstance]:
        with get_session() as session:
            q = (
                select(WarningRecipientDB)
                .join(AdapterInstanceDB)
                .order_by(WarningRecipientDB.created_at.desc())
            )
            if offset is not None:
                q = q.offset(offset)
            if limit is not None:
                q = q.limit(limit)
            recipients = session.exec(q).all()
            return [
                AdapterInstance(
                    adapter_name=r.adapter_instance.adapter_name,
                    identifier=r.adapter_instance.identifier,
                )
                for r in recipients
            ]

    @staticmethod
    def issue(message: Struct) -> None:
        with get_session() as session:
            recipients = session.exec(
                select(WarningRecipientDB).join(AdapterInstanceDB)
            ).all()

            if not recipients:
                logger.warning("No warning recipients configured")
                return

            for recipient in recipients:
                try:
                    pusher_instance_object: Pusher = AdapterInstanceService.get_object(
                        adapter_name=recipient.adapter_instance.adapter_name,
                        identifier=recipient.adapter_instance.identifier,
                    )
                    pusher_instance_object.push(message)
                    logger.debug(
                        f"Warning sent to {recipient.adapter_instance.adapter_name}.{recipient.adapter_instance.identifier}"
                    )
                except Exception as e:
                    logger.error(
                        f"Failed to send warning to {recipient.adapter_instance.adapter_name}.{recipient.adapter_instance.identifier}: {e}"
                    )
