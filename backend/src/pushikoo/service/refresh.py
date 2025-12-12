import threading
import uuid
from enum import StrEnum
from typing import List, Tuple, TypeAlias
from uuid import UUID

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from loguru import logger
from pushikoo_interface import Detail, Getter, Processer, Pusher, Struct, StructText
from sqlmodel import select

from pushikoo.db import AdapterInstance as AdapterInstanceDB
from pushikoo.db import Flow as FlowDB
from pushikoo.db import FlowStep as FlowStepDB
from pushikoo.db import GetterInstanceCron as GetterInstanceCronDB
from pushikoo.db import get_session
from pushikoo.model.config import SystemConfig
from pushikoo.model.cron import Cron, CronCreate, CronListFilter
from pushikoo.model.flow import Flow, FlowCreate, FlowListFilter, FlowNode, FlowUpdate
from pushikoo.model.message import MessageCreate, MessageListFilter
from pushikoo.service.adapter import AdapterInstanceService
from pushikoo.service.config import ConfigService
from pushikoo.service.message import MessageService
from pushikoo.service.refresh_base import WarningService
from pushikoo.util.setting import CRON_SCHEDULER_MAX_WORKERS

getter_get_timeline_continuous_failed_times: dict[tuple[str, str], int] = {}


class FlowService:
    @staticmethod
    def _to_model(session, flow_db: FlowDB) -> Flow:
        getter = session.exec(
            select(AdapterInstanceDB).where(
                AdapterInstanceDB.id == flow_db.getter_instance_id
            )
        ).one()

        steps = session.exec(
            select(FlowStepDB)
            .where(FlowStepDB.flow_id == flow_db.id)
            .order_by(FlowStepDB.order)
        ).all()

        nodes: list[FlowNode] = []
        for step in steps:
            adapter_instance = session.exec(
                select(AdapterInstanceDB).where(
                    AdapterInstanceDB.id == step.adapter_instance_id
                )
            ).one()
            nodes.append(
                FlowNode(
                    adapter_name=adapter_instance.adapter_name,
                    identifier=adapter_instance.identifier,
                )
            )

        return Flow(
            id=flow_db.id,
            getter_name=getter.adapter_name,
            getter_identifier=getter.identifier,
            nodes=nodes,
        )

    @staticmethod
    def create(flow_create: FlowCreate) -> Flow:
        with get_session() as session:
            getter_db = session.exec(
                select(AdapterInstanceDB).where(
                    (AdapterInstanceDB.adapter_name == flow_create.getter_name)
                    & (AdapterInstanceDB.identifier == flow_create.getter_identifier)
                )
            ).one()

            flow_db = FlowDB(getter_instance_id=getter_db.id)
            session.add(flow_db)
            session.flush()

            for index, node in enumerate(flow_create.nodes):
                adapter_db = session.exec(
                    select(AdapterInstanceDB).where(
                        (AdapterInstanceDB.adapter_name == node.adapter_name)
                        & (AdapterInstanceDB.identifier == node.identifier)
                    )
                ).one()
                session.add(
                    FlowStepDB(
                        flow_id=flow_db.id,
                        order=index,
                        adapter_instance_id=adapter_db.id,
                    )
                )

            session.commit()
            logger.info(
                f"Created flow {flow_db.id} for getter {flow_create.getter_name}.{flow_create.getter_identifier}"
            )
            return FlowService._to_model(session, flow_db)

    @staticmethod
    def list_(filter: FlowListFilter) -> list[Flow]:
        with get_session() as session:
            q = select(FlowDB)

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
                    q = q.where(FlowDB.getter_instance_id == getter_db.id)

            q = q.order_by(FlowDB.id)
            if filter and filter.offset is not None:
                q = q.offset(filter.offset)
            if filter and filter.limit is not None:
                q = q.limit(filter.limit)

            rows = session.exec(q).all()
            return [FlowService._to_model(session, f) for f in rows]

    @staticmethod
    def get(flow_id: UUID) -> Flow:
        with get_session() as session:
            flow_db = session.exec(select(FlowDB).where(FlowDB.id == flow_id)).first()

            if not flow_db:
                raise KeyError("Not found")

            return FlowService._to_model(session, flow_db)

    @staticmethod
    def update(flow_id: UUID, flow_update: FlowUpdate) -> Flow:
        with get_session() as session:
            flow_db = session.exec(select(FlowDB).where(FlowDB.id == flow_id)).first()
            if not flow_db:
                raise ValueError("Not found")

            if (
                flow_update.getter_name is not None
                and flow_update.getter_identifier is not None
            ):
                getter_db = session.exec(
                    select(AdapterInstanceDB).where(
                        (AdapterInstanceDB.adapter_name == flow_update.getter_name)
                        & (
                            AdapterInstanceDB.identifier
                            == flow_update.getter_identifier
                        )
                    )
                ).one()
                flow_db.getter_instance_id = getter_db.id

            if flow_update.nodes is not None:
                existing_steps = session.exec(
                    select(FlowStepDB).where(FlowStepDB.flow_id == flow_db.id)
                ).all()
                for step in existing_steps:
                    session.delete(step)

                for index, node in enumerate(flow_update.nodes):
                    adapter_db = session.exec(
                        select(AdapterInstanceDB).where(
                            (AdapterInstanceDB.adapter_name == node.adapter_name)
                            & (AdapterInstanceDB.identifier == node.identifier)
                        )
                    ).one()
                    session.add(
                        FlowStepDB(
                            flow_id=flow_db.id,
                            order=index,
                            adapter_instance_id=adapter_db.id,
                        )
                    )

            session.commit()
            logger.info(f"Updated flow {flow_id}")
            return FlowService._to_model(session, flow_db)

    @staticmethod
    def delete(flow_id: UUID) -> None:
        with get_session() as session:
            flow_db = session.exec(select(FlowDB).where(FlowDB.id == flow_id)).first()
            if not flow_db:
                raise ValueError("Not found")

            steps = session.exec(
                select(FlowStepDB).where(FlowStepDB.flow_id == flow_db.id)
            ).all()
            for step in steps:
                session.delete(step)

            session.delete(flow_db)
            session.commit()

        logger.info(f"Deleted flow {flow_id}")


class FlowInstance:
    class Status(StrEnum):
        WAITING = "waiting"
        RUNNING = "running"
        COMPLETED = "completed"
        FAILED = "failed"
        CANCELLED = "cancelled"

    def __init__(self, getter_name: str, getter_identifier: str):
        self.getter_name = getter_name
        self.getter_identifier = getter_identifier
        self.getter_inst_obj: Getter = AdapterInstanceService.get_object(
            adapter_name=getter_name, identifier=getter_identifier
        )

        self.id = uuid.uuid4()
        self.status: FlowInstance.Status = FlowInstance.Status.WAITING
        self.current_processing_adapter_inst: str | None = None
        self._thread: threading.Thread | None = None

    def _create_message(self, detail: Detail, message_identifier: str):
        message_content = self._process_detail(detail)
        MessageService.create(
            MessageCreate(
                message_identifier=message_identifier,
                getter_name=self.getter_name,
                ts=detail.ts,
                content=message_content,
            )
        )
        return message_content

    def _get_list(self):
        try:
            newest_list = self.getter_inst_obj.timeline()
            for message_id in newest_list.copy():
                if MessageService.list(
                    MessageListFilter(
                        message_identifier=message_id,
                        getter_name=self.getter_inst_obj.adapter_name,
                    )
                ):
                    newest_list.remove(message_id)
            if not newest_list:
                logger.debug(
                    f"No new messages for {self.getter_inst_obj.adapter_name}.{self.getter_inst_obj.identifier}"
                )
            else:
                logger.info(
                    f"New messages for {self.getter_inst_obj.adapter_name}.{self.getter_inst_obj.identifier}: {newest_list}"
                )
            return newest_list
        except Exception as e:
            self._add_and_detect_timeline_continuous_failed_times(e)
            logger.warning(
                f"Failed to get timeline for {self.getter_inst_obj.adapter_name}.{self.getter_inst_obj.identifier}: {e}"
            )
            raise

    def _get_msg_via_details(self, newest_identifier_list: list[str]) -> Struct:
        ATTEMPT_COUNT = 3

        for attempt in range(1, ATTEMPT_COUNT + 1):
            try:
                detail = self.getter_inst_obj.details(newest_identifier_list)
                for message_identifier in newest_identifier_list:
                    message_content = self._create_message(detail, message_identifier)
                return message_content
            except NotImplementedError:
                raise
            except Exception as e:
                if attempt == ATTEMPT_COUNT:
                    getter_full_name = f"{self.getter_name}.{self.getter_identifier}"
                    warning_text = (
                        f"Getter '{getter_full_name}' failed to fetch details for "
                        f"multiple identifiers after {ATTEMPT_COUNT} attempts."
                    )
                    self._issue_warning(warning_text)
                    raise

    def _get_msg_via_detail(self, msgidentfr: str) -> Struct:
        ATTEMPT_COUNT = 3

        for attempt in range(1, ATTEMPT_COUNT + 1):
            try:
                detail = self.getter_inst_obj.detail(msgidentfr)
                return self._create_message(detail, msgidentfr)
            except Exception:
                if attempt == ATTEMPT_COUNT:
                    getter_full_name = f"{self.getter_name}.{self.getter_identifier}"
                    warning_text = (
                        f"Getter '{getter_full_name}' failed to fetch details for "
                        f"identifier {msgidentfr} after {ATTEMPT_COUNT} attempts."
                    )
                    self._issue_warning(warning_text)
                    raise

    def _get_msgs_via_detail(self, newest_list: list[str]):
        res: list[Struct] = []
        for message_identifier in newest_list:
            try:
                message_content = self._get_msg_via_detail(message_identifier)
                res.append(message_content)
            except Exception:
                pass
        return res

    def _process_detail(self, detail: Detail) -> Struct:
        return MessageService.Template.v1(detail)

    def _issue_warning(self, warning_text: str):
        WarningService.issue(Struct(content=[StructText(text=warning_text)]))

    def _process_with_processer(
        self, processer: Processer, message_content: Struct
    ) -> Struct:
        ATTEMPT_COUNT = 3

        for attempt in range(1, ATTEMPT_COUNT + 1):
            try:
                logger.debug(
                    f"Processing message with {processer.adapter_name}.{processer.identifier} (attempt {attempt}/{ATTEMPT_COUNT})"
                )
                result = processer.process(message_content)
                logger.debug(
                    f"Successfully processed message with {processer.adapter_name}.{processer.identifier}"
                )
                return result
            except Exception as e:
                if attempt == ATTEMPT_COUNT:
                    getter_full_name = f"{self.getter_name}.{self.getter_identifier}"
                    warning_text = (
                        f"Processer '{processer.adapter_name}.{processer.identifier}' failed to process message "
                        f"for getter '{getter_full_name}' after {ATTEMPT_COUNT} attempts. Error: {str(e)}"
                    )
                    self._issue_warning(warning_text)
                    raise
                else:
                    logger.warning(f"Processer attempt {attempt} failed: {e}")

    def _process_with_pusher(self, pusher: Pusher, message_content: Struct) -> None:
        ATTEMPT_COUNT = 3

        for attempt in range(1, ATTEMPT_COUNT + 1):
            try:
                logger.debug(
                    f"Pushing message with {pusher.adapter_name}.{pusher.identifier} (attempt {attempt}/{ATTEMPT_COUNT})"
                )
                pusher.push(message_content)
                logger.info(
                    f"Successfully pushed message to {pusher.adapter_name}.{pusher.identifier}"
                )
                return
            except Exception as e:
                if attempt == ATTEMPT_COUNT:
                    getter_full_name = f"{self.getter_name}.{self.getter_identifier}"
                    warning_text = (
                        f"Pusher '{pusher.adapter_name}.{pusher.identifier}' failed to push message "
                        f"for getter '{getter_full_name}' after {ATTEMPT_COUNT} attempts. Error: {str(e)}"
                    )
                    self._issue_warning(warning_text)
                    raise
                else:
                    logger.warning(f"Pusher attempt {attempt} failed: {e}")

    def _add_and_detect_timeline_continuous_failed_times(self, ex: Exception):
        key = (self.getter_name, self.getter_identifier)
        if key not in getter_get_timeline_continuous_failed_times:
            getter_get_timeline_continuous_failed_times[key] = 0
        getter_get_timeline_continuous_failed_times[key] += 1
        warning_attempt_count = (
            ConfigService("system", SystemConfig).get().policy.attempt.getter_timeline
        )
        attempt_count = getter_get_timeline_continuous_failed_times[key]
        if attempt_count in warning_attempt_count:
            getter_full_name = f"{self.getter_name}.{self.getter_identifier}"
            warning_text = (
                f"Getter '{getter_full_name}' failed to fetch timeline as its "
                f"consecutive failures exceeded {attempt_count} times. "
                f"Latest exception: {str(ex)}"
            )
            self._issue_warning(warning_text)
        pass

    def _refresh_worker(self) -> None:
        logger.debug(
            f"Starting refresh for getter: {self.getter_name}.{self.getter_identifier}"
        )

        try:
            newest_list = self._get_list()
            if not newest_list:
                return
        except Exception:
            return

        self.status = FlowInstance.Status.RUNNING
        self.current_processing_adapter_inst = (
            f"{self.getter_name}.{self.getter_identifier}"
        )
        message_contents = []

        try:
            message_content = self._get_msg_via_details(
                newest_identifier_list=newest_list
            )
            message_contents = [message_content]
            return
        except NotImplementedError:
            pass
        except Exception:
            self.status = FlowInstance.Status.FAILED
            return

        message_contents = self._get_msgs_via_detail(newest_list)

        with get_session() as session:
            flows = session.exec(
                select(FlowDB)
                .join(FlowDB.getter_instance)
                .where(
                    (
                        AdapterInstanceDB.adapter_name
                        == self.getter_inst_obj.adapter_name
                    )
                    & (AdapterInstanceDB.identifier == self.getter_inst_obj.identifier)
                )
            ).all()

            logger.debug(
                f"Found {len(flows)} flows for getter: {self.getter_name}.{self.getter_identifier}"
            )

        for flow in flows:
            cur_flow_message_contents = message_contents.copy()
            for index, message_content in enumerate(cur_flow_message_contents.copy()):
                for step in flow.steps:
                    step_adapter_inst_obj: Processer | Pusher = (
                        AdapterInstanceService.get_object(
                            step.adapter_instance.adapter_name,
                            step.adapter_instance.identifier,
                        )
                    )

                    try:
                        self.current_processing_adapter_inst = f"{step.adapter_instance.adapter_name}.{step.adapter_instance.identifier}"

                        if isinstance(step_adapter_inst_obj, Processer):
                            cur_flow_message_contents[index] = (
                                self._process_with_processer(
                                    step_adapter_inst_obj,
                                    message_content.model_copys(deep=True),
                                )
                            )
                        elif isinstance(step_adapter_inst_obj, Pusher):
                            self._process_with_pusher(
                                step_adapter_inst_obj,
                                message_content.model_copys(deep=True),
                            )

                        # TODO: spec messageid
                        logger.debug(
                            f"Successfully processed step {step.adapter_instance.adapter_name}.{step.adapter_instance.identifier}"
                        )

                    except Exception as e:
                        # TODO: spec messageid
                        logger.error(
                            f"Failed to process step {step.adapter_instance.adapter_name}.{step.adapter_instance.identifier}: {e}"
                        )

                        break

        logger.debug(
            f"Completed refresh for getter: {self.getter_name}.{self.getter_identifier}"
        )

    def do(self):
        self._thread = threading.Thread(target=self._refresh_worker)
        self._thread.start()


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
                    func=lambda: FlowService.FlowInstance(
                        getter_name, getter_identifier
                    ).refresh(),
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
