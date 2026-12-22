"""Runs orphaned by a real database outage are picked up again."""

import asyncio
from contextlib import asynccontextmanager
from datetime import timedelta
from uuid import UUID

import httpx
import pytest
from lab import fetched
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from pushikoo import engine, flows
from pushikoo.models import FlowItem, FlowRun, PushDelivery
from pushikoo.rpc import now


class Database:
    """Take the test database away for real: kill its sessions and refuse new ones."""

    def __init__(self, admin, name):
        self.admin, self.name = admin, name

    async def down(self):
        async with self.admin.connect() as conn:
            await conn.execute(text(f"ALTER DATABASE {self.name} ALLOW_CONNECTIONS false"))
            await conn.execute(
                text(
                    "SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity "
                    "WHERE datname = :name"
                ),
                {"name": self.name},
            )

    async def up(self):
        async with self.admin.connect() as conn:
            await conn.execute(text(f"ALTER DATABASE {self.name} ALLOW_CONNECTIONS true"))


@asynccontextmanager
async def database(lab):
    url = make_url(lab.state.settings.database_url.get_secret_value())
    admin = create_async_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    db = Database(admin, url.database)
    try:
        yield db
    finally:
        await db.up()
        await admin.dispose()


@pytest.fixture
def clock(monkeypatch):
    """Move the engine clock forward without touching stored timestamps."""
    offset = [timedelta()]
    monkeypatch.setattr(engine, "now", lambda: now() + offset[0])
    return offset


async def queue(lab):
    async with lab.state.sessions() as db:
        return (await flows.queue(db, UUID(lab.flow))).id


async def stored(lab, model):
    async with lab.state.sessions() as db:
        return list(await db.scalars(select(model)))


async def run_status(lab, key):
    async with lab.state.sessions() as db:
        return (await db.get(FlowRun, key)).status


async def idle(lab):
    async with asyncio.timeout(12):
        while True:
            if not lab.state.active_runs:
                return
            await asyncio.sleep(0.02)


def calls(lab, path):
    return [data for called, data in lab.calls if called == path]


async def test_run_and_cleanup_fail_then_periodic_task_finishes_it(lab, clock):
    await lab.setup()
    await lab.run()
    async with database(lab) as db:

        async def outage(data):
            await db.down()
            return httpx.Response(200, json={"results": [fetched(data["ids"])]})

        lab.responses["/getter/fetch"] = outage
        lab.ids = ["a"]
        key = await queue(lab)
        # Neither the run nor its failure handler could write.
        with pytest.raises(Exception):  # noqa: B017
            await engine.execute(lab.state, key)
        assert not lab.state.active_runs
        await db.up()
    lab.responses.clear()
    assert await run_status(lab, key) == "running"
    await lab.api(f"flows/{lab.flow}/execute", {}, expect=409)

    clock[0] = timedelta(seconds=61)
    await engine.recover_stuck(lab.state)
    assert (await lab.finish(str(key)))["status"] == "completed"
    assert len(lab.sent()) == 1
    assert (await lab.run("a", "b"))["status"] == "completed"
    assert len(lab.sent()) == 2


async def test_outage_while_sending_is_uncertain_and_never_replayed(lab, clock):
    await lab.setup(("getter", "pusher"))
    await lab.run()
    async with database(lab) as db:

        async def outage(data):
            await db.down()
            return httpx.Response(200, json={"result": "ok"})

        lab.responses["/pusher/push"] = outage
        lab.ids = ["a"]
        key = await queue(lab)
        with pytest.raises(Exception):  # noqa: B017
            await engine.execute(lab.state, key)
        await db.up()
    lab.responses.clear()
    assert [d.status for d in await stored(lab, PushDelivery)] == ["sending"]

    clock[0] = timedelta(seconds=61)
    await engine.recover_stuck(lab.state)
    assert (await lab.finish(str(key)))["status"] == "uncertain"
    await engine.recover_stuck(lab.state)
    await idle(lab)
    assert [d.status for d in await stored(lab, PushDelivery)] == ["uncertain"]
    assert [i.status for i in await stored(lab, FlowItem)] == ["uncertain"]
    assert len(lab.sent()) == 1


async def test_live_and_young_runs_are_left_alone(lab, clock):
    await lab.setup()
    await lab.run()
    entered, go = asyncio.Event(), asyncio.Event()

    async def slow(data):
        entered.set()
        await go.wait()
        return httpx.Response(200, json={"result": "ok"})

    lab.responses["/pusher/push"] = slow
    lab.ids = ["a"]
    key = await queue(lab)
    task = asyncio.create_task(engine.execute(lab.state, key))
    await asyncio.wait_for(entered.wait(), 5)
    clock[0] = timedelta(hours=1)
    await engine.recover_stuck(lab.state)
    # A second call for the same run returns at once, even as a recovery.
    async with asyncio.timeout(2):
        await engine.execute(lab.state, key, recover=True)
    assert not lab.state.recovered_runs
    assert [d.status for d in await stored(lab, PushDelivery)] == ["sending"]
    go.set()
    await task
    assert await run_status(lab, key) == "completed"
    assert len(lab.sent()) == 1

    # Committed but not yet spawned: untouched until it is 60 seconds old.
    young = await queue(lab)
    for age in (0, 59):
        clock[0] = timedelta(seconds=age)
        await engine.recover_stuck(lab.state)
        assert not lab.state.recovered_runs and not lab.state.active_runs
        assert await run_status(lab, young) == "waiting"
    clock[0] = timedelta(seconds=61)
    await engine.recover_stuck(lab.state)
    assert (await lab.finish(str(young)))["status"] == "completed"


async def test_concurrent_execute_runs_once(lab):
    await lab.setup()
    await lab.run()
    lab.calls.clear()
    lab.ids = ["a"]
    key = await queue(lab)
    await asyncio.gather(*(engine.execute(lab.state, key) for _ in range(3)))
    assert await run_status(lab, key) == "completed"
    assert len(calls(lab, "/getter/list")) == len(lab.sent()) == 1


async def test_run_stuck_again_is_failed_with_an_alert(lab, clock):
    await lab.setup()
    await lab.run()
    async with database(lab) as db:

        async def outage(data):
            await db.down()
            return httpx.Response(200, json={"result": "message", "message": data["message"]})

        lab.responses["/processer/process"] = outage
        lab.ids = ["a"]
        key = await queue(lab)
        with pytest.raises(Exception):  # noqa: B017
            await engine.execute(lab.state, key)
        await db.up()

        clock[0] = timedelta(seconds=61)
        await engine.recover_stuck(lab.state)
        # The recovery hits the same outage and dies too.
        await asyncio.sleep(0)
        await idle(lab)
        await db.up()
    assert await run_status(lab, key) == "running"
    assert len(calls(lab, "/processer/process")) == 2

    await engine.recover_stuck(lab.state)
    assert await run_status(lab, key) == "failed"
    assert [i.status for i in await stored(lab, FlowItem)] == ["failed"]
    assert [
        (a["kind"], a["flow_id"], a["message"])
        for a in await lab.api("alerts")
        if a["kind"] == "node_failed"
    ] == [("node_failed", lab.flow, "Run aborted: stuck again after recovery")]
    await engine.recover_stuck(lab.state)
    await idle(lab)
    assert len(calls(lab, "/processer/process")) == 2 and not lab.sent()
