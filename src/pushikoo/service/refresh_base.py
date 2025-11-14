from loguru import logger
from pushikoo_interface import Adapter, Pusher, Struct
from sqlalchemy import delete
from sqlmodel import select

from pushikoo.db import AdapterInstance as AdapterInstanceDB
from pushikoo.db import GetterInstanceCron as GetterInstanceCronDB
from pushikoo.db import Message as MessageDB
from pushikoo.db import PushTask as PushTaskDB
from pushikoo.db import WarningRecipient as WarningRecipientDB
from pushikoo.db import get_session
from pushikoo.model.config import SystemConfig
from pushikoo.model.push_task import (
    PushStatus,
    PushTask,
    PushTaskCreate,
    PushTaskListFilter,
)
from pushikoo.service.adapter import AdapterInstanceService
from pushikoo.service.config import ConfigService
from pushikoo.model.adapter import AdapterInstance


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
            q = select(WarningRecipientDB).join(AdapterInstanceDB).order_by(
                WarningRecipientDB.created_at.desc()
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


class PushTaskService:
    @staticmethod
    def create(push_task_create: PushTaskCreate) -> PushTask:
        with get_session() as session:
            pusher_instance = session.exec(
                select(AdapterInstanceDB).where(
                    (
                        AdapterInstanceDB.adapter_name
                        == push_task_create.pusher_adapter_name
                    )
                    & (
                        AdapterInstanceDB.identifier
                        == push_task_create.pusher_identifier
                    )
                )
            ).one()
            message = session.exec(
                select(MessageDB).where(
                    (
                        MessageDB.message_identifier
                        == push_task_create.message_identifier
                    )
                    & (MessageDB.getter_name == push_task_create.getter_name)
                )
            ).one()

            push_task = PushTaskDB(
                pusher_instance_id=pusher_instance.id,
                message_id=message.id,
                status=PushStatus.WAITING,
                retry_count=0,
            )
            session.add(push_task)
            session.commit()

            logger.info(
                f"Created push task: {push_task_create.message_identifier} from {push_task_create.getter_name} to {push_task_create.pusher_adapter_name}.{push_task_create.pusher_identifier}"
            )
            return PushTask(
                pusher_adapter_name=push_task_create.pusher_adapter_name,
                pusher_identifier=push_task_create.pusher_identifier,
                message_identifier=push_task_create.message_identifier,
                getter_name=push_task_create.getter_name,
                status=PushStatus.WAITING,
                retry_count=0,
                created_at=str(push_task.created_at),
            )

    @staticmethod
    def get(
        pusher_adapter_name: str,
        pusher_identifier: str,
        message_identifier: str,
        getter_name: str,
    ) -> PushTask:
        with get_session() as session:
            pusher_instance = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == pusher_adapter_name)
                    & (AdapterInstanceDB.identifier == pusher_identifier)
                )
            ).one()
            message = session.exec(
                select(MessageDB).where(
                    (MessageDB.message_identifier == message_identifier)
                    & (MessageDB.getter_name == getter_name)
                )
            ).one()
            push_task = session.exec(
                select(PushTaskDB).where(
                    (PushTaskDB.pusher_instance_id == pusher_instance.id)
                    & (PushTaskDB.message_id == message.id)
                )
            ).first()
            if push_task is None:
                raise KeyError(
                    f"PushTask not found for pusher {pusher_adapter_name}:{pusher_identifier} and message {message_identifier}:{getter_name}"
                )
            return PushTask(
                pusher_adapter_name=pusher_adapter_name,
                pusher_identifier=pusher_identifier,
                message_identifier=message_identifier,
                getter_name=getter_name,
                status=PushStatus(push_task.status),
                retry_count=push_task.retry_count,
                created_at=str(push_task.created_at),
            )

    @staticmethod
    def list(filter: PushTaskListFilter) -> list[PushTask]:
        with get_session() as session:
            q = select(PushTaskDB)

            if filter:
                if (
                    filter.pusher_adapter_name is not None
                    and filter.pusher_identifier is not None
                ):
                    pusher_instance = session.exec(
                        select(AdapterInstanceDB).where(
                            (
                                AdapterInstanceDB.adapter_name
                                == filter.pusher_adapter_name
                            )
                            & (AdapterInstanceDB.identifier == filter.pusher_identifier)
                        )
                    ).one()
                    q = q.where(PushTaskDB.pusher_instance_id == pusher_instance.id)

                if (
                    filter.message_identifier is not None
                    and filter.getter_name is not None
                ):
                    message = session.exec(
                        select(MessageDB).where(
                            (MessageDB.message_identifier == filter.message_identifier)
                            & (MessageDB.getter_name == filter.getter_name)
                        )
                    ).one()
                    q = q.where(PushTaskDB.message_id == message.id)

                if filter.status is not None:
                    q = q.where(PushTaskDB.status == filter.status)

                if filter.offset is not None:
                    q = q.offset(filter.offset)

                if filter.limit is not None:
                    q = q.limit(filter.limit)

            rows = session.exec(q).all()
            result: list[PushTask] = []
            for pt in rows:
                pusher = session.exec(
                    select(AdapterInstanceDB).where(
                        AdapterInstanceDB.id == pt.pusher_instance_id
                    )
                ).one()
                message = session.exec(
                    select(MessageDB).where(MessageDB.id == pt.message_id)
                ).one()
                result.append(
                    PushTask(
                        pusher_adapter_name=pusher.adapter_name,
                        pusher_identifier=pusher.identifier,
                        message_identifier=message.message_identifier,
                        getter_name=message.getter_name,
                        status=PushStatus(pt.status),
                        retry_count=pt.retry_count,
                        created_at=str(pt.created_at),
                    )
                )
            return result

    @staticmethod
    def delete(
        pusher_adapter_name: str,
        pusher_identifier: str,
        message_identifier: str,
        getter_name: str,
    ) -> None:
        with get_session() as session:
            pusher_instance = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == pusher_adapter_name)
                    & (AdapterInstanceDB.identifier == pusher_identifier)
                )
            ).one()
            message = session.exec(
                select(MessageDB).where(
                    (MessageDB.message_identifier == message_identifier)
                    & (MessageDB.getter_name == getter_name)
                )
            ).one()
            
            push_task_record = session.exec(
                select(PushTaskDB).where(
                    (PushTaskDB.pusher_instance_id == pusher_instance.id)
                    & (PushTaskDB.message_id == message.id)
                )
            ).first()
            
            if not push_task_record:
                raise ValueError("Not found")
            
            session.delete(push_task_record)
            session.commit()
        logger.info(
            f"Deleted push task: {message_identifier} from {getter_name} to {pusher_adapter_name}.{pusher_identifier}"
        )
