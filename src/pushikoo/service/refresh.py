import threading
import time
import uuid
from typing import Any, List, Tuple

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from loguru import logger
from pushikoo_interface import Adapter, Detail, Getter, Pusher, Struct, StructText
from sqlalchemy import delete
from sqlmodel import select

from pushikoo.db import AdapterInstance as AdapterInstanceDB
from pushikoo.db import GetterInstanceCron as GetterInstanceCronDB
from pushikoo.db import get_session
from pushikoo.model.adapter import PairListFilter
from pushikoo.model.config import SystemConfig
from pushikoo.model.cron import Cron, CronCreate, CronListFilter, CronUpdate
from pushikoo.model.message import Message, MessageCreate, MessageListFilter
from pushikoo.model.push_task import PushTaskCreate
from pushikoo.service.adapter import AdapterInstanceService, PairService
from pushikoo.service.config import ConfigService
from pushikoo.service.message import MessageService
from pushikoo.service.refresh_base import PushTaskService, WarningService
from pushikoo.util.setting import CRON_SCHEDULER_MAX_WORKERS


class RefreshService:
    getter_get_timeline_continuous_failed_times: dict[tuple[str, str], int] = {}

    @staticmethod
    def _get_list(getter_instance_object: Getter):
        newest_list = getter_instance_object.timeline()
        for message_id in newest_list.copy():
            if MessageService.list(
                MessageListFilter(
                    message_identifier=message_id,
                    getter_name=getter_instance_object.adapter_name,
                )
            ):
                newest_list.remove(message_id)
        return newest_list

    @staticmethod
    def _get_details(
        getter_instance_object: Getter, newest_identifier_list: list
    ) -> Detail:
        ATTEMPT_COUNT = 3

        for attempt in range(1, ATTEMPT_COUNT + 1):
            try:
                return getter_instance_object.details(newest_identifier_list)
            except NotImplementedError:
                raise
            except Exception:
                if attempt == ATTEMPT_COUNT:
                    WarningService.issue(
                        Struct(
                            content=[
                                StructText(
                                    text="Getter '{}' failed to fetch details for identifiers {} after {} attempts.".format(
                                        getter_instance_object.adapter_name
                                        + "."
                                        + getter_instance_object.identifier,
                                        ", ".join(newest_identifier_list),
                                        ATTEMPT_COUNT,
                                    )
                                ),
                            ]
                        )
                    )
                    raise

    @staticmethod
    def _get_detail(getter_instance_object: Getter, msgidentfr: str) -> Detail:
        ATTEMPT_COUNT = 3

        for attempt in range(1, ATTEMPT_COUNT + 1):
            try:
                return getter_instance_object.detail(msgidentfr)
            except Exception:
                if attempt == ATTEMPT_COUNT:
                    WarningService.issue(
                        Struct(
                            content=[
                                StructText(
                                    text="Getter '{}' failed to fetch details for identifier {} after {} attempts.".format(
                                        getter_instance_object.adapter_name
                                        + "."
                                        + getter_instance_object.identifier,
                                        msgidentfr,
                                        ATTEMPT_COUNT,
                                    )
                                ),
                            ]
                        )
                    )
                    raise

    @staticmethod
    def _process_detail(detail: Detail) -> Struct:
        return MessageService.Template.v1(detail)

    @staticmethod
    def _push(getter_name: str, getter_identifier: str, message_identifier: str):
        pairs = PairService.list(
            PairListFilter(
                getter_name=getter_name,
                getter_identifier=getter_identifier,
            )
        )
        for pair in pairs:
            PushTaskService.create(
                PushTaskCreate(
                    pusher_adapter_name=pair.pusher_adapter_name,
                    pusher_identifier=pair.pusher_identifier,
                    message_identifier=message_identifier,
                    getter_name=getter_name,
                )
            )

    @staticmethod
    def _add_and_detect_continuous_failed_times(
        getter_name: str, getter_identifier: str, ex: Exception
    ):
        RefreshService.getter_get_timeline_continuous_failed_times[
            (getter_name, getter_identifier)
        ] += 1
        warning_attempt_count = (
            ConfigService("system", SystemConfig).get().policy.attempt.getter_timeline
        )
        attempt_count = RefreshService.getter_get_timeline_continuous_failed_times[
            (getter_name, getter_identifier)
        ]
        if attempt_count in warning_attempt_count:
            WarningService.issue(
                Struct(
                    content=[
                        StructText(
                            text="Getter '{}' failed to fetch timeline as its consecutive failures exceeded {} times. Latest exception: {}".format(
                                f"{getter_name}.{getter_identifier}",
                                attempt_count,
                                str(ex),
                            )
                        )
                    ]
                )
            )
        pass

    @staticmethod
    def refresh(getter_name: str, getter_identifier: str) -> None:
        logger.debug(f"Starting refresh for getter: {getter_name}.{getter_identifier}")
        getter_instance_object: Getter = AdapterInstanceService.get_object(
            adapter_name=getter_name, identifier=getter_identifier
        )

        try:
            newest_list = RefreshService._get_list(
                getter_instance_object=getter_instance_object
            )
            logger.debug(
                f"Newest timeline for {getter_name}.{getter_identifier}: {newest_list}"
            )
        except Exception as e:
            RefreshService._add_and_detect_continuous_failed_times(
                getter_name, getter_identifier, e
            )
            logger.warning(
                f"Failed to get timeline for {getter_name}.{getter_identifier}: {e}"
            )
            return

        newest_list = [
            i for i in newest_list if not MessageService.exists(getter_name, i)
        ]

        if not newest_list:
            logger.debug(f"No new messages for {getter_name}.{getter_identifier}")
            return

        logger.info(f"Added for {getter_name}.{getter_identifier}: {newest_list}")

        try:
            detail = RefreshService._get_details(
                getter_instance_object=getter_instance_object,
                newest_identifier_list=newest_list,
            )
            message_content = RefreshService._process_detail(detail)
            for message_identifier in newest_list:
                MessageService.create(
                    MessageCreate(
                        message_identifier=message_identifier,
                        getter_name=getter_name,
                        ts=detail.ts,
                        content=message_content,
                    )
                )
            RefreshService._push(getter_name, getter_identifier, newest_list[0])
            return
        except NotImplementedError:
            pass
        except Exception as e:
            logger.warning(
                f"Batch processing failed for {getter_name}.{getter_identifier}: {e}"
            )
            return

        for message_identifier in newest_list:
            try:
                message_detail = RefreshService._get_detail(
                    getter_instance_object, message_identifier
                )
                MessageService.create(
                    MessageCreate(
                        message_identifier=message_identifier,
                        getter_name=getter_name,
                        ts=message_detail.ts,
                        content=RefreshService._process_detail(message_detail),
                    )
                )
                RefreshService._push(getter_name, getter_identifier, message_identifier)
            except Exception as e:
                logger.warning(
                    f"Failed to process individual message {message_identifier} from {getter_name}: {e}"
                )
                pass

        logger.debug(f"Completed refresh for getter: {getter_name}.{getter_identifier}")


class CronService:
    _scheduler = BackgroundScheduler(
        executors={
            "default": {"type": "threadpool", "max_workers": CRON_SCHEDULER_MAX_WORKERS}
        }
    )
    _lock = threading.Lock()

    @staticmethod
    def _parse_cron_to_trigger(expr: str) -> CronTrigger:
        expr = expr.strip()
        parts = expr.split()

        if len(parts) == 5:
            minute, hour, day, month, day_of_week = parts
            return CronTrigger(
                minute=minute,
                hour=hour,
                day=day,
                month=month,
                day_of_week=day_of_week,
            )

        elif len(parts) == 6:
            second, minute, hour, day, month, day_of_week = parts
            return CronTrigger(
                second=second,
                minute=minute,
                hour=hour,
                day=day,
                month=month,
                day_of_week=day_of_week,
            )

        elif len(parts) == 7:
            second, minute, hour, day, month, day_of_week, year = parts
            return CronTrigger(
                second=second,
                minute=minute,
                hour=hour,
                day=day,
                month=month,
                day_of_week=day_of_week,
                year=year,
            )

        else:
            raise ValueError(f"Invalid cron expression: '{expr}'")

    @staticmethod
    def _job_id(getter_name: str, getter_identifier: str, cron: str) -> str:
        return f"{getter_name}.{getter_identifier}.{cron}"

    @staticmethod
    def _load_all_from_db() -> List[Tuple[str, str, str]]:
        with get_session() as session:
            rows = session.exec(select(GetterInstanceCronDB)).all()
            result = []
            for c in rows:
                inst = session.exec(
                    select(AdapterInstanceDB).where(
                        AdapterInstanceDB.id == c.instance_id
                    )
                ).one()
                result.append((c.cron, inst.adapter_name, inst.identifier))
            return result

    @classmethod
    def _reload(cls):
        with cls._lock:
            logger.info("CronService reloading scheduler...")

            db_crons = cls._load_all_from_db()
            db_set = set(db_crons)

            job_ids = {job.id for job in cls._scheduler.get_jobs()}

            to_add = []
            for cron, getter_name, getter_identifier in db_set:
                job_id = cls._job_id(getter_name, getter_identifier, cron)
                if job_id not in job_ids:
                    to_add.append((cron, getter_name, getter_identifier))

            to_remove = []
            for job_id in job_ids:
                if job_id not in {cls._job_id(gn, gi, c) for c, gn, gi in db_set}:
                    to_remove.append(job_id)

            for cron, getter_name, getter_identifier in to_add:
                job_id = cls._job_id(getter_name, getter_identifier, cron)
                cls._scheduler.add_job(
                    func=RefreshService.refresh,
                    args=(getter_name, getter_identifier),
                    trigger=CronService._parse_cron_to_trigger(cron),
                    id=job_id,
                    replace_existing=True,
                )
                logger.info(f"Added {job_id}")

            for job_id in to_remove:
                try:
                    cls._scheduler.remove_job(job_id)
                    logger.info(f"Removed {job_id}")
                except Exception:
                    logger.warning(f"Job {job_id} does not exist")

    @classmethod
    def init(cls):
        cls._reload()
        cls._scheduler.start()

    @classmethod
    def create(cls, cron_create: CronCreate) -> Cron:
        with get_session() as session:
            db_inst = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == cron_create.getter_name)
                    & (AdapterInstanceDB.identifier == cron_create.getter_identifier)
                )
            ).one()
            session.add(
                GetterInstanceCronDB(instance_id=db_inst.id, cron=cron_create.cron)
            )
            session.commit()

        cls._reload()
        logger.info(
            f"Created cron: {cron_create.getter_name}.{cron_create.getter_identifier} with schedule '{cron_create.cron}'"
        )

        return Cron(
            getter_name=cron_create.getter_name,
            getter_identifier=cron_create.getter_identifier,
            cron=cron_create.cron,
        )

    @staticmethod
    def list(filter: CronListFilter) -> list[Cron]:
        with get_session() as session:
            q = select(GetterInstanceCronDB)
            if filter:
                if (
                    filter.getter_name is not None
                    and filter.getter_identifier is not None
                ):
                    db_inst = session.exec(
                        select(AdapterInstanceDB).where(
                            (AdapterInstanceDB.adapter_name == filter.getter_name)
                            & (AdapterInstanceDB.identifier == filter.getter_identifier)
                        )
                    ).one()
                    q = q.where(GetterInstanceCronDB.instance_id == db_inst.id)
                if filter.cron is not None:
                    q = q.where(GetterInstanceCronDB.cron == filter.cron)
            q = q.order_by(GetterInstanceCronDB.id)
            if filter and filter.offset is not None:
                q = q.offset(filter.offset)
            if filter and filter.limit is not None:
                q = q.limit(filter.limit)
            rows = session.exec(q).all()
            result: list[Cron] = []
            for c in rows:
                inst = session.exec(
                    select(AdapterInstanceDB).where(
                        AdapterInstanceDB.id == c.instance_id
                    )
                ).one()
                result.append(
                    Cron(
                        getter_name=inst.adapter_name,
                        getter_identifier=inst.identifier,
                        cron=c.cron,
                    )
                )
            return result

    @classmethod
    def delete(cls, getter_name: str, getter_identifier: str, cron: str) -> None:
        with get_session() as session:
            db_inst = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == getter_name)
                    & (AdapterInstanceDB.identifier == getter_identifier)
                )
            ).one()

            cron_record = session.exec(
                select(GetterInstanceCronDB).where(
                    (GetterInstanceCronDB.instance_id == db_inst.id)
                    & (GetterInstanceCronDB.cron == cron)
                )
            ).first()

            if not cron_record:
                raise ValueError("Not found")

            session.delete(cron_record)
            session.commit()

        cls._reload()
        logger.info(
            f"Deleted cron: {getter_name}.{getter_identifier} with schedule '{cron}'"
        )

    @classmethod
    def close(cls):
        with cls._lock:
            if cls._scheduler.running:
                cls._scheduler.shutdown(wait=False)
                logger.info("CronService scheduler shutdown complete")
