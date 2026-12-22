import asyncio
import logging
from collections import defaultdict
from datetime import timedelta
from zoneinfo import ZoneInfo

import httpx
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from fastapi import HTTPException
from sqlalchemy import select, update

from . import alerts, engine, files, flows
from .models import Cron, Flow, FlowRun, Plugin, SystemSettings
from .rpc import now

log = logging.getLogger(__name__)


def trigger(expression, timezone):
    parts = expression.split()
    names = ["second", "minute", "hour", "day", "month", "day_of_week", "year"]
    if len(parts) not in (5, 6, 7):
        raise HTTPException(422, "Expected 5, 6 or 7 cron fields")
    if len(parts) == 5:
        names = names[1:]
    try:
        return CronTrigger(
            timezone=ZoneInfo(timezone), **dict(zip(names[: len(parts)], parts, strict=True))
        )
    except (ValueError, KeyError, TypeError):
        raise HTTPException(422, "Invalid cron") from None


async def schedule(state, flow_id, cron_id=None):
    async with state.sessions() as db:
        if cron_id:
            cron = await db.get(Cron, cron_id)
            if not cron or not cron.enabled or cron.flow_id != flow_id:
                return
            cron.last_run_at = now()
        try:
            run = await flows.queue(db, flow_id, "scheduled")
        except HTTPException as e:
            log.warning("Scheduled run skipped: %s", e.detail)
            return
    state.spawn(engine.execute(state, run.id, recover=cron_id is None))


async def reload_crons(state):
    async with state.cron_lock, state.sessions() as db:
        timezone = (await db.get(SystemSettings, 1)).timezone
        jobs = {
            str(c.id): (c, trigger(c.expression, timezone))
            for c in await db.scalars(select(Cron).where(Cron.enabled))
        }
        for job in state.scheduler.get_jobs():
            if job.id not in jobs:
                job.remove()
        for key, (c, t) in jobs.items():
            state.scheduler.add_job(
                schedule,
                t,
                args=[state, c.flow_id, c.id],
                id=key,
                replace_existing=True,
                coalesce=True,
                max_instances=1,
            )


async def offline(state):
    async with state.sessions.begin() as db:
        expired = await db.scalars(
            select(Plugin)
            .where(
                Plugin.status.in_(["online", "unknown"]),
                Plugin.manifest.is_not(None),
                Plugin.last_heartbeat_at < now() - timedelta(seconds=45),
            )
            .with_for_update(skip_locked=True)
        )
        for p in expired:
            if p.status == "unknown" and (now() - state.boot_time).total_seconds() < 45:
                continue
            p.status = "offline"
            p.in_flight_calls = []
            await alerts.issue(db, "plugin_offline", "Three missed heartbeats", plugin=p.name)


async def periodic(delay, task, state):
    while True:
        try:
            await task(state)
        except Exception as exc:
            log.error("%s: %s", task.__name__, type(exc).__name__, exc_info=exc)
        await asyncio.sleep(delay)


async def start(state):
    state.registration = asyncio.Event()
    state.boot_time = now()
    state.calls = {}
    state.starts = {}
    state.delivering = set()
    state.active_runs = set()
    state.recovered_runs = set()
    state.sending_alerts = set()
    state.locks = defaultdict(asyncio.Lock)
    state.migration_locks = defaultdict(asyncio.Lock)
    state.replaced_nonces = defaultdict(set)
    state.migration_retry_running = {}
    state.migration_retry_attempts = {}
    state.migration_retry_next = {}
    state.cron_lock = asyncio.Lock()
    state.alert_notification_lock = asyncio.Lock()
    state.tasks = set()

    def done(task):
        state.tasks.discard(task)
        if not task.cancelled() and (exc := task.exception()):
            log.error("Task failed: %s", type(exc).__name__, exc_info=exc)

    def spawn(coro):
        task = asyncio.create_task(coro)
        state.tasks.add(task)
        task.add_done_callback(done)
        return task

    state.spawn = spawn
    async with state.sessions.begin() as db:
        await db.execute(
            update(Plugin)
            .where(Plugin.manifest.is_not(None), Plugin.status != "incompatible")
            .values(status="unknown", in_flight_calls=[])
        )
        running = list(
            await db.scalars(select(FlowRun.id).where(FlowRun.status.in_(["running", "waiting"])))
        )
        config = await db.get(SystemSettings, 1)
        startup = list(await db.scalars(select(Flow.id))) if config.run_on_startup else []
    state.http = httpx.AsyncClient(timeout=30, trust_env=False, follow_redirects=False)
    state.scheduler = AsyncIOScheduler(timezone="UTC")
    state.scheduler.start()
    await reload_crons(state)
    for key in running:
        spawn(engine.execute(state, key, recover=True))
    for flow in startup:
        spawn(schedule(state, flow))
    for delay, task in [
        (2, offline),
        (1, alerts.dispatch_due),
        (15, engine.auto_retry),
        (30, engine.recover_stuck),
        (3600, engine.cleanup),
        (3600, files.cleanup),
        (86400, alerts.cleanup),
    ]:
        spawn(periodic(delay, task, state))


async def stop(state):
    if hasattr(state, "scheduler") and state.scheduler.running:
        state.scheduler.shutdown(wait=False)
    while getattr(state, "tasks", None):
        current = list(state.tasks)
        for task in current:
            task.cancel()
        await asyncio.gather(*current, return_exceptions=True)
    if hasattr(state, "http"):
        await state.http.aclose()
