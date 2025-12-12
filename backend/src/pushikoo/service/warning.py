from uuid import UUID

from loguru import logger
from pushikoo_interface import Pusher, Struct
from sqlmodel import select

from pushikoo.db import AdapterInstance as AdapterInstanceDB
from pushikoo.db import WarningRecipient as WarningRecipientDB
from pushikoo.db import get_session
from pushikoo.service.adapter import AdapterInstanceService
from pushikoo.model.adapter import AdapterInstance


class WarningService:
    @staticmethod
    def add_recipient(adapter_instance_id: UUID) -> AdapterInstance:
        with get_session() as session:
            adapter_instance = session.exec(
                select(AdapterInstanceDB).where(
                    AdapterInstanceDB.id == adapter_instance_id
                )
            ).first()

            if not adapter_instance:
                raise KeyError(f"Adapter instance {adapter_instance_id} not found")

            existing = session.exec(
                select(WarningRecipientDB).where(
                    WarningRecipientDB.adapter_instance_id == adapter_instance_id
                )
            ).first()

            if existing:
                raise FileExistsError(
                    f"Adapter instance {adapter_instance_id} already exists as warning recipient"
                )

            recipient = WarningRecipientDB(adapter_instance_id=adapter_instance_id)
            session.add(recipient)
            session.commit()
            result = AdapterInstance(
                id=adapter_instance.id,
                adapter_name=adapter_instance.adapter_name,
                identifier=adapter_instance.identifier,
            )
            logger.info(
                f"Added warning recipient for adapter instance {adapter_instance_id}"
            )
            return result

    @staticmethod
    def remove_recipient(adapter_instance_id: UUID) -> None:
        with get_session() as session:
            adapter_instance = session.exec(
                select(AdapterInstanceDB).where(
                    AdapterInstanceDB.id == adapter_instance_id
                )
            ).first()

            if not adapter_instance:
                raise KeyError(f"Adapter instance {adapter_instance_id} not found")

            recipient = session.exec(
                select(WarningRecipientDB).where(
                    WarningRecipientDB.adapter_instance_id == adapter_instance_id
                )
            ).first()

            if not recipient:
                raise LookupError(
                    f"Warning recipient for adapter instance {adapter_instance_id} not found"
                )

            session.delete(recipient)
            session.commit()
            logger.info(
                f"Removed warning recipient for adapter instance {adapter_instance_id}"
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
                    id=r.adapter_instance.id,
                    adapter_name=r.adapter_instance.adapter_name,
                    identifier=r.adapter_instance.identifier,
                )
                for r in recipients
            ]

    @staticmethod
    def issue(message: Struct) -> None:
        with get_session() as session:
            recipients = session.exec(select(WarningRecipientDB)).all()

            if not recipients:
                logger.warning("No warning recipients configured")
                return

            for recipient in recipients:
                try:
                    pusher_instance_object: Pusher = (
                        AdapterInstanceService.get_object_by_id(
                            recipient.adapter_instance_id
                        )
                    )
                    pusher_instance_object.push(message)
                    logger.debug(
                        f"Warning sent to adapter instance {recipient.adapter_instance_id}"
                    )
                except Exception as e:
                    logger.error(
                        f"Failed to send warning to adapter instance {recipient.adapter_instance_id}: {e}"
                    )
