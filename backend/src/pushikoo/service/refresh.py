import logging
import threading
import uuid
from enum import StrEnum
from typing import List, Tuple, TypeAlias
from uuid import UUID

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from loguru import logger
from pushikoo_interface import Detail, Getter, Processer, Pusher, Struct, StructText
from sqlmodel import func, select

from pushikoo.db import AdapterInstance as AdapterInstanceDB
from pushikoo.db import Flow as FlowDB
from pushikoo.db import FlowCron as FlowCronDB
from pushikoo.db import FlowInstance as FlowInstanceDB
from pushikoo.db import get_session
from pushikoo.model.config import SystemConfig
from pushikoo.model.cron import Cron, CronCreate, CronListFilter
from pushikoo.model.flow import (
    Flow,
    FlowCreate,
    FlowInstanceListFilter,
    FlowInstanceStatus,
    FlowListFilter,
    FlowUpdate,
)
from pushikoo.model.flow import (
    FlowInstance as FlowInstanceModel,
)
from pushikoo.model.message import MessageCreate, MessageListFilter
from pushikoo.model.pagination import Page, apply_page_limit
from pushikoo.service.adapter import AdapterInstanceService
from pushikoo.service.config import ConfigService
from pushikoo.service.message import MessageService
from pushikoo.service.warning import WarningService
from pushikoo.util.setting import CRON_SCHEDULER_MAX_WORKERS

getter_get_timeline_continuous_failed_times: dict[tuple[str, str], int] = {}


class FlowService:
    @staticmethod
    def _to_model(session, flow_db: FlowDB) -> Flow:
        return Flow(
            id=flow_db.id,
            nodes=list(flow_db.nodes or []),
        )

    @staticmethod
    def create(flow_create: FlowCreate) -> Flow:
        with get_session() as session:
            if not flow_create.nodes:
                raise ValueError("Flow must have at least one node")

            getter_instance_id = flow_create.nodes[0]

            getter_db = session.exec(
                select(AdapterInstanceDB).where(
                    AdapterInstanceDB.id == getter_instance_id
                )
            ).first()
            if not getter_db:
                raise ValueError("Getter adapter instance not found")

            # verify first node is a getter
            try:
                getter_obj = AdapterInstanceService.get_object_by_id(getter_instance_id)
            except KeyError:
                raise ValueError("Getter adapter instance is not initialized") from None
            if not isinstance(getter_obj, Getter):
                raise ValueError("First node must be a getter adapter instance")

            for index, adapter_instance_id in enumerate(flow_create.nodes):
                adapter_db = session.exec(
                    select(AdapterInstanceDB).where(
                        AdapterInstanceDB.id == adapter_instance_id
                    )
                ).first()
                if not adapter_db:
                    raise ValueError(
                        f"Flow node adapter instance not found: {adapter_instance_id}"
                    )

            flow_db = FlowDB(nodes=list(flow_create.nodes))
            session.add(flow_db)
            session.flush()

            session.commit()
            logger.info(
                f"Created flow {flow_db.id} for getter instance {getter_instance_id}"
            )
            return FlowService._to_model(session, flow_db)

    @staticmethod
    def list_(filter: FlowListFilter) -> Page[Flow]:
        with get_session() as session:
            # When filtering by getter_instance_id we must filter in Python,
            # because getter is encoded as the first node in the JSON list.
            if filter and filter.getter_instance_id is not None:
                all_rows = session.exec(select(FlowDB).order_by(FlowDB.id)).all()
                filtered_rows = [
                    f
                    for f in all_rows
                    if f.nodes and f.nodes[0] == filter.getter_instance_id
                ]
                total = len(filtered_rows)
                if filter.offset is not None:
                    filtered_rows = filtered_rows[filter.offset :]
                if filter.limit is not None:
                    filtered_rows = filtered_rows[: filter.limit]
                rows = filtered_rows
            else:
                # Get total count
                count_q = select(func.count()).select_from(FlowDB)
                total = session.exec(count_q).one()

                q = select(FlowDB).order_by(FlowDB.id)
                if filter and filter.offset is not None:
                    q = q.offset(filter.offset)
                if filter and filter.limit is not None:
                    q = q.limit(apply_page_limit(filter.limit))
                rows = session.exec(q).all()

            items = [FlowService._to_model(session, f) for f in rows]
            return Page(
                items=items,
                total=total,
                limit=filter.limit if filter else None,
                offset=filter.offset if filter else None,
            )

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

            if flow_update.nodes is not None:
                if not flow_update.nodes:
                    raise ValueError("Flow must have at least one node")

                getter_instance_id = flow_update.nodes[0]

                getter_db = session.exec(
                    select(AdapterInstanceDB).where(
                        AdapterInstanceDB.id == getter_instance_id
                    )
                ).first()
                if not getter_db:
                    raise ValueError("Getter adapter instance not found")

                try:
                    getter_obj = AdapterInstanceService.get_object_by_id(
                        getter_instance_id
                    )
                except KeyError:
                    raise ValueError(
                        "Getter adapter instance is not initialized"
                    ) from None
                if not isinstance(getter_obj, Getter):
                    raise ValueError("First node must be a getter adapter instance")

                # validate all nodes exist
                for adapter_instance_id in flow_update.nodes:
                    adapter_db = session.exec(
                        select(AdapterInstanceDB).where(
                            AdapterInstanceDB.id == adapter_instance_id
                        )
                    ).first()
                    if not adapter_db:
                        raise ValueError(
                            f"Flow node adapter instance not found: {adapter_instance_id}"
                        )

                flow_db.nodes = list(flow_update.nodes)

            session.commit()
            logger.info(f"Updated flow {flow_id}")
            return FlowService._to_model(session, flow_db)

    @staticmethod
    def delete(flow_id: UUID) -> None:
        with get_session() as session:
            flow_db = session.exec(select(FlowDB).where(FlowDB.id == flow_id)).first()
            if not flow_db:
                raise ValueError("Not found")

            # remove related crons for this flow
            flow_crons = session.exec(
                select(FlowCronDB).where(FlowCronDB.flow_id == flow_id)
            ).all()
            for cron in flow_crons:
                session.delete(cron)

            session.delete(flow_db)
            session.commit()

        # reload scheduler to drop any jobs bound to this flow
        CronService._reload()

        logger.info(f"Deleted flow {flow_id}")


class FlowInstanceService:
    @staticmethod
    def _to_model(instance_db: FlowInstanceDB) -> FlowInstanceModel:
        return FlowInstanceModel(
            id=instance_db.id,
            flow_id=instance_db.flow_id,
            status=FlowInstanceStatus(instance_db.status),
        )

    @staticmethod
    def create(
        flow_id: UUID, status: FlowInstanceStatus = FlowInstanceStatus.WAITING
    ) -> FlowInstanceModel:
        with get_session() as session:
            instance_db = FlowInstanceDB(flow_id=flow_id, status=status.value)
            session.add(instance_db)
            session.commit()
            session.refresh(instance_db)
            logger.info(f"Created flow instance {instance_db.id} for flow {flow_id}")
            return FlowInstanceService._to_model(instance_db)

    @staticmethod
    def update_status(
        instance_id: UUID, status: FlowInstanceStatus
    ) -> FlowInstanceModel:
        with get_session() as session:
            instance_db = session.exec(
                select(FlowInstanceDB).where(FlowInstanceDB.id == instance_id)
            ).first()

            if not instance_db:
                raise KeyError("Not found")

            instance_db.status = status.value
            session.add(instance_db)
            session.commit()
            session.refresh(instance_db)
            logger.info(f"Updated flow instance {instance_id} status to {status.value}")
            return FlowInstanceService._to_model(instance_db)

    @staticmethod
    def get(instance_id: UUID) -> FlowInstanceModel:
        with get_session() as session:
            instance_db = session.exec(
                select(FlowInstanceDB).where(FlowInstanceDB.id == instance_id)
            ).first()

            if not instance_db:
                raise KeyError("Not found")

            return FlowInstanceService._to_model(instance_db)

    @staticmethod
    def list_(filter: FlowInstanceListFilter) -> Page[FlowInstanceModel]:
        with get_session() as session:
            q = select(FlowInstanceDB)
            if filter:
                if filter.flow_id is not None:
                    q = q.where(FlowInstanceDB.flow_id == filter.flow_id)
                if filter.status is not None:
                    q = q.where(FlowInstanceDB.status == filter.status.value)

            # Get total count before pagination
            count_q = select(func.count()).select_from(q.subquery())
            total = session.exec(count_q).one()

            # Apply pagination
            if filter:
                if filter.offset is not None:
                    q = q.offset(filter.offset)
                if filter.limit is not None:
                    q = q.limit(apply_page_limit(filter.limit))
            q = q.order_by(FlowInstanceDB.id)
            rows = session.exec(q).all()
            items = [FlowInstanceService._to_model(row) for row in rows]

            return Page(
                items=items,
                total=total,
                limit=filter.limit if filter else None,
                offset=filter.offset if filter else None,
            )


class FlowInstanceRunner:
    def __init__(self, flow_id: UUID):
        self.flow_id = flow_id

        with get_session() as session:
            flow_db = session.exec(select(FlowDB).where(FlowDB.id == flow_id)).first()
            if not flow_db:
                raise ValueError(f"Flow not found: {flow_id}")
            if not flow_db.nodes:
                raise ValueError(f"Flow has no nodes: {flow_id}")

            self.flow_nodes: list[UUID] = list(flow_db.nodes or [])

        getter_instance_id = self.flow_nodes[0]
        self.getter_instance_id = getter_instance_id
        self.getter_inst_obj: Getter = AdapterInstanceService.get_object_by_id(
            getter_instance_id
        )
        self.getter_name = self.getter_inst_obj.adapter_name
        self.getter_identifier = self.getter_inst_obj.identifier

        self.id = uuid.uuid4()
        self.status: FlowInstanceStatus = FlowInstanceStatus.WAITING
        self.flow_instance_id: UUID | None = None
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
                ).items:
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

                    logging.error(
                        f"Failed to get message details for {newest_identifier_list} via getter: {getter_full_name}: {e}"
                    )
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
            instance = FlowInstanceService.create(flow_id=self.flow_id)
            flow_instance_id = instance.id
            self.flow_instance_id = flow_instance_id
        except Exception as e:
            logger.error(f"Failed to create flow instance for flow {self.flow_id}: {e}")
            return

        flow_failed = False

        try:
            newest_list = self._get_list()
            if not newest_list:
                return
        except Exception:
            return

        self.status = FlowInstanceStatus.RUNNING
        self.current_processing_adapter_inst = (
            f"{self.getter_name}.{self.getter_identifier}"
        )
        message_contents = []

        try:
            message_content = self._get_msg_via_details(
                newest_identifier_list=newest_list
            )
            message_contents = [message_content]
        except NotImplementedError:
            message_contents = self._get_msgs_via_detail(newest_list)
        except Exception:
            self.status = FlowInstanceStatus.FAILED
            try:
                FlowInstanceService.update_status(
                    flow_instance_id, FlowInstanceStatus.FAILED
                )
            except Exception as e:
                logger.warning(
                    f"Failed to update flow instance {flow_instance_id} to failed: {e}"
                )
            return

        flow_nodes = self.flow_nodes if hasattr(self, "flow_nodes") else []
        if not flow_nodes:
            logger.warning(f"Flow {self.flow_id} has no nodes, skipping.")
            return

        try:
            FlowInstanceService.update_status(
                flow_instance_id, FlowInstanceStatus.RUNNING
            )
            self.status = FlowInstanceStatus.RUNNING
        except Exception as e:
            logger.warning(
                f"Failed to update flow instance {flow_instance_id} to running: {e}"
            )

        cur_flow_message_contents = message_contents.copy()
        for index, message_content in enumerate(cur_flow_message_contents.copy()):
            # Skip first node (getter); it already produced the messages
            for adapter_instance_id in flow_nodes[1:]:
                step_adapter_inst_obj: Processer | Pusher = (
                    AdapterInstanceService.get_object_by_id(adapter_instance_id)
                )

                try:
                    self.current_processing_adapter_inst = (
                        f"{step_adapter_inst_obj.adapter_name}."
                        f"{step_adapter_inst_obj.identifier}"
                    )

                    if isinstance(step_adapter_inst_obj, Processer):
                        cur_flow_message_contents[index] = self._process_with_processer(
                            step_adapter_inst_obj,
                            message_content.model_copy(deep=True),
                        )
                    elif isinstance(step_adapter_inst_obj, Pusher):
                        self._process_with_pusher(
                            step_adapter_inst_obj,
                            message_content.model_copy(deep=True),
                        )

                    logger.debug(
                        f"Successfully processed step "
                        f"{step_adapter_inst_obj.adapter_name}."
                        f"{step_adapter_inst_obj.identifier}"
                    )

                except Exception as e:
                    flow_failed = True
                    logger.error(
                        f"Failed to process step "
                        f"{step_adapter_inst_obj.adapter_name}."
                        f"{step_adapter_inst_obj.identifier}: {e}"
                    )
                    break

        final_status = (
            FlowInstanceStatus.FAILED if flow_failed else FlowInstanceStatus.COMPLETED
        )
        try:
            FlowInstanceService.update_status(flow_instance_id, final_status)
            self.status = final_status
        except Exception as e:
            logger.warning(
                f"Failed to update flow instance {flow_instance_id} to {final_status.value}: {e}"
            )

        logger.debug(
            f"Completed refresh for flow: {self.flow_id} "
            f"getter: {self.getter_name}.{self.getter_identifier}"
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
    def _job_id(cron_id: UUID) -> str:
        return str(cron_id)

    @staticmethod
    def _load_all_from_db() -> List[Tuple[UUID, UUID, str]]:
        with get_session() as session:
            rows = session.exec(select(FlowCronDB)).all()
            result: List[Tuple[UUID, UUID, str]] = []
            for c in rows:
                result.append((c.id, c.flow_id, c.cron))
            return result

    @classmethod
    def _reload(cls):
        with cls._lock:
            logger.info("CronService reloading scheduler...")

            db_crons = cls._load_all_from_db()
            db_ids = {cls._job_id(cron_id) for cron_id, _, _ in db_crons}

            job_ids = {job.id for job in cls._scheduler.get_jobs()}

            to_add = db_ids - job_ids
            to_remove = job_ids - db_ids

            cron_map = {
                cls._job_id(cron_id): (cron_id, flow_id, cron_expr)
                for cron_id, flow_id, cron_expr in db_crons
            }

            for job_id in to_add:
                cron_id, flow_id, cron = cron_map[job_id]
                cls._scheduler.add_job(
                    func=lambda flow_id=flow_id: FlowInstanceRunner(flow_id).do(),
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
        if not cls._scheduler.running:
            cls._scheduler.start()

    @classmethod
    def create(cls, cron_create: CronCreate) -> Cron:
        with get_session() as session:
            flow_db = session.exec(
                select(FlowDB).where(FlowDB.id == cron_create.flow_id)
            ).first()
            if not flow_db:
                raise ValueError("Flow not found")

            flow_id = flow_db.id

            cron_db = FlowCronDB(flow_id=flow_id, cron=cron_create.cron)
            session.add(cron_db)
            session.commit()
            session.refresh(cron_db)

        cls._reload()
        logger.info(
            f"Created cron: {cron_db.id} for flow {flow_id} with schedule '{cron_create.cron}'"
        )

        return Cron(
            id=cron_db.id,
            flow_id=flow_id,
            cron=cron_create.cron,
        )

    @staticmethod
    def list(filter: CronListFilter) -> Page[Cron]:
        with get_session() as session:
            q = select(FlowCronDB)
            if filter:
                if filter.flow_id is not None:
                    q = q.where(FlowCronDB.flow_id == filter.flow_id)
                if filter.cron is not None:
                    q = q.where(FlowCronDB.cron == filter.cron)

            # Get total count before pagination
            count_q = select(func.count()).select_from(q.subquery())
            total = session.exec(count_q).one()

            q = q.order_by(FlowCronDB.id)
            if filter and filter.offset is not None:
                q = q.offset(filter.offset)
            if filter and filter.limit is not None:
                q = q.limit(apply_page_limit(filter.limit))
            rows = session.exec(q).all()
            items: list[Cron] = []
            for c in rows:
                items.append(
                    Cron(
                        id=c.id,
                        flow_id=c.flow_id,
                        cron=c.cron,
                    )
                )

            return Page(
                items=items,
                total=total,
                limit=filter.limit if filter else None,
                offset=filter.offset if filter else None,
            )

    @classmethod
    def delete(cls, cron_id: UUID) -> None:
        with get_session() as session:
            cron_record = session.exec(
                select(FlowCronDB).where(FlowCronDB.id == cron_id)
            ).first()

            if not cron_record:
                raise ValueError("Not found")

            session.delete(cron_record)
            session.commit()

        cls._reload()
        logger.info(
            f"Deleted cron: {cron_id} for flow {cron_record.flow_id} with schedule '{cron_record.cron}'"
        )

    @classmethod
    def close(cls):
        with cls._lock:
            if cls._scheduler.running:
                cls._scheduler.shutdown(wait=False)
                logger.info("CronService scheduler shutdown complete")
