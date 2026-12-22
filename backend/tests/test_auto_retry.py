"""Failures from a temporarily unavailable plugin are replayed once it is back."""

import asyncio
from datetime import datetime, timedelta

import httpx
import pytest
from lab import fetched
from sqlalchemy import select, text

from pushikoo import engine, rpc
from pushikoo.models import FlowItem, FlowRun, PushDelivery


async def offline(lab, name):
    """Lose the plugin session, as after a 401 from the plugin."""
    await rpc.invalidate(lab.state, name, lab.state.tokens[name])


async def sweep(lab):
    await engine.auto_retry(lab.state)
    await lab.settle()


async def stored(lab, model, *order):
    async with lab.state.sessions() as db:
        return list(await db.scalars(select(model).order_by(*order)))


async def rows(lab):
    """Items oldest first."""
    return await stored(lab, FlowItem, FlowItem.created_at)


async def retry_runs(lab):
    return [r for r in await stored(lab, FlowRun) if r.kind == "retry"]


def reply(status, code="invalid", retryable=False):
    async def handler(data):
        return httpx.Response(status, json={"code": code, "message": code, "retryable": retryable})

    return handler


def fail(error):
    async def handler(data):
        raise error("injected")

    return handler


def pushes(lab, instance):
    return [d for d in lab.sent() if d["context"]["instance_id"] == instance]


def by_instance(**handlers):
    """Route pushes by instance ID; instances without a handler succeed."""

    async def handler(data):
        chosen = handlers.get(data["context"]["instance_id"])
        return await chosen(data) if chosen else httpx.Response(200, json={"result": "ok"})

    return handler


async def pipeline(lab, *nodes):
    """Baseline a flow of (role, plugin name) pairs and return the instance IDs."""
    ids = []
    for index, (role, name) in enumerate(nodes):
        if name not in lab.tokens:
            await lab.register(role, name)
        ids.append(await lab.instance(name, str(index)))
    lab.flow = await lab.make_flow(ids)
    await lab.run()
    return ids


GETTER = ("getter", "getter")
PROCESSER = ("processer", "processer")
PUSHER = ("pusher", "pusher")
OTHER = ("pusher", "other")


async def test_offline_pusher_is_replayed_once_and_only_that_target(lab, clock):
    _, p1, p2 = await pipeline(lab, GETTER, PUSHER, OTHER)
    await offline(lab, "pusher")
    run = await lab.run("a")
    (item,) = await lab.items(run)
    assert (item["status"], item["error_code"]) == ("failed", "plugin_offline")
    assert datetime.fromisoformat(item["auto_retry_at"]) - datetime.fromisoformat(
        run["finished_at"]
    ) == timedelta(seconds=30)
    assert not pushes(lab, p1) and len(pushes(lab, p2)) == 1

    await lab.register("pusher")
    await sweep(lab)
    assert not await retry_runs(lab)  # Not due yet.
    clock[0] = timedelta(seconds=31)
    await sweep(lab)
    await sweep(lab)
    assert len(pushes(lab, p1)) == len(pushes(lab, p2)) == 1
    old, new = await rows(lab)
    assert (old.status, old.auto_retry_at) == ("retried", None)
    assert (new.status, new.auto_retries, new.auto_retry_since) == ("done", 1, old.created_at)
    assert len(await retry_runs(lab)) == 1


async def test_offline_processer_is_replayed_through_the_rest_of_the_flow(lab, clock):
    _, _, p = await pipeline(lab, GETTER, PROCESSER, PUSHER)
    await offline(lab, "processer")
    (item,) = await lab.items(await lab.run("a"))
    assert (item["status"], item["error_code"]) == ("failed", "plugin_offline")
    assert item["auto_retry_at"] and not lab.sent()
    await lab.register("processer")
    clock[0] = timedelta(seconds=31)
    await sweep(lab)
    (sent,) = pushes(lab, p)
    assert "processed" in sent["message"]["body"]
    assert [i.status for i in await rows(lab)] == ["retried", "done"]


@pytest.mark.parametrize("error", [httpx.ConnectError, httpx.ConnectTimeout])
async def test_no_connection_is_unreachable_and_replayed(lab, timer, error):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/pusher/push"] = fail(error)
    run = await lab.run("a")
    (item,) = await lab.items(run)
    (target,) = item["deliveries"]
    assert run["status"] == "failed" and target["status"] == "failed"
    assert item["error_code"] == "plugin_unreachable" and item["auto_retry_at"]
    lab.responses.clear()
    timer.advance(seconds=31)
    await sweep(lab)
    assert [i.status for i in await rows(lab)] == ["retried", "done"]
    assert len(lab.sent()) == 4  # Three refused attempts and one successful replay.


@pytest.mark.parametrize("error", [httpx.ReadTimeout, httpx.ReadError, httpx.RemoteProtocolError])
async def test_lost_response_stays_uncertain_and_is_never_replayed(lab, clock, error):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/pusher/push"] = fail(error)
    run = await lab.run("a")
    (item,) = await lab.items(run)
    assert run["status"] == item["status"] == item["deliveries"][0]["status"] == "uncertain"
    assert item["auto_retry_at"] is None
    lab.responses.clear()
    clock[0] = timedelta(hours=1)
    await sweep(lab)
    assert len(lab.sent()) == 1 and not await retry_runs(lab)


@pytest.mark.parametrize(
    "error,code,retryable",
    [
        (httpx.ConnectError, "plugin_offline", True),
        (httpx.ConnectTimeout, "plugin_offline", True),
        (httpx.ReadTimeout, "node_failed", True),
        (httpx.ReadError, "node_failed", False),
    ],
)
async def test_config_migration_connection_errors(lab, error, code, retryable):
    await lab.register("pusher")
    lab.responses["/config/migrate"] = fail(error)
    with pytest.raises(rpc.Fault) as caught:
        await rpc.migrate_config(
            lab.state,
            "pusher",
            "http://pusher:8000",
            lab.tokens["pusher"],
            2,
            scope="plugin",
            from_version=1,
            config={},
        )
    fault = caught.value
    assert (fault.code, fault.retryable, fault.uncertain) == (code, retryable, False)


async def test_draining_plugin_is_replayed(lab, clock):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/pusher/push"] = reply(503, "draining")
    (item,) = await lab.items(await lab.run("a"))
    assert item["error_code"] == "draining" and item["auto_retry_at"]
    assert len(lab.sent()) == 3
    lab.responses.clear()
    clock[0] = timedelta(seconds=31)
    await sweep(lab)
    assert len(lab.sent()) == 4 and [i.status for i in await rows(lab)] == ["retried", "done"]


async def test_pending_config_migration_waits_then_replays(lab, clock):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/config/migrate"] = reply(502, "busy", True)
    await lab.register("pusher", config_version=2)
    (item,) = await lab.items(await lab.run("a"))
    assert item["error_code"] == "migration_pending" and item["auto_retry_at"]
    clock[0] = timedelta(seconds=31)
    await sweep(lab)
    assert not await retry_runs(lab) and not lab.sent()
    lab.responses.clear()
    await lab.register("pusher", config_version=2)
    await sweep(lab)
    assert len(lab.sent()) == 1 and [i.status for i in await rows(lab)] == ["retried", "done"]


async def not_replayed(lab, clock, *statuses):
    for name in ("processer", "pusher"):
        if name in lab.tokens:
            await lab.register(name)
    lab.responses.clear()
    lab.calls.clear()
    clock[0] = timedelta(hours=1)
    await sweep(lab)
    items = await rows(lab)
    assert [i.status for i in items] == list(statuses)
    assert all(i.auto_retry_at is None for i in items)
    assert not lab.sent() and not await retry_runs(lab)


@pytest.mark.parametrize(
    "other,status", [(reply(400), "failed"), (fail(httpx.ReadTimeout), "uncertain")]
)
async def test_mixed_with_rejected_or_uncertain_target(lab, clock, other, status):
    _, _, p2 = await pipeline(lab, GETTER, PUSHER, OTHER)
    await offline(lab, "pusher")
    lab.responses["/pusher/push"] = by_instance(**{p2: other})
    await lab.run("a")
    await not_replayed(lab, clock, status)


async def test_offline_target_mixed_with_processer_rejection(lab, clock):
    await pipeline(lab, GETTER, PUSHER, PROCESSER, OTHER)
    await offline(lab, "pusher")
    lab.responses["/processer/process"] = reply(400)
    (item,) = await lab.items(await lab.run("a"))
    # The delivery's offline code is shown, but the rejection still counts.
    assert item["error_code"] == "plugin_offline"
    await not_replayed(lab, clock, "failed")


async def test_offline_processer_mixed_with_rejected_target(lab, clock):
    await pipeline(lab, GETTER, PUSHER, PROCESSER, OTHER)
    await offline(lab, "processer")
    lab.responses["/pusher/push"] = reply(400)
    await lab.run("a")
    await not_replayed(lab, clock, "failed")


async def test_dry_run_item_is_not_replayed(lab, clock):
    await pipeline(lab, GETTER, PROCESSER, PUSHER)
    await lab.dry(True)
    await offline(lab, "processer")
    (item,) = await lab.items(await lab.run("a"))
    assert item["push_dry_run"] and item["error_code"] == "plugin_offline"
    await lab.dry(False)
    await not_replayed(lab, clock, "failed")


async def test_nothing_is_replayed_while_the_dry_run_switch_is_on(lab, clock):
    await pipeline(lab, GETTER, PUSHER)
    await offline(lab, "pusher")
    await lab.run("a")
    await lab.register("pusher")
    (before,) = await rows(lab)
    await lab.dry(True)
    clock[0] = timedelta(seconds=31)
    await sweep(lab)
    (item,) = await rows(lab)
    assert (item.status, item.auto_retry_at, item.retried_by_run_id) == (
        "failed",
        before.auto_retry_at,
        None,
    )
    assert not await retry_runs(lab) and not lab.sent()
    await lab.dry(False)
    await sweep(lab)
    assert len(lab.sent()) == 1


async def test_dismissed_item_is_not_replayed(lab, clock):
    await pipeline(lab, GETTER, PUSHER)
    await offline(lab, "pusher")
    (item,) = await lab.items(await lab.run("a"))
    dismissed = await lab.api(f"flows/items/{item['id']}/dismiss", {})
    assert dismissed["auto_retry_at"] is None
    await not_replayed(lab, clock, "dismissed")


async def test_broken_config_is_not_replayed(lab, clock):
    await lab.register("pusher", instance={"type": "object", "required": ["target"]})
    await pipeline(lab, GETTER, PUSHER)
    (item,) = await lab.items(await lab.run("a"))
    assert item["error_code"] == "config_invalid"
    await not_replayed(lab, clock, "failed")


async def test_timed_out_run_is_not_replayed(lab, clock):
    _, _, p2 = await pipeline(lab, GETTER, PUSHER, OTHER)
    policy = (await lab.api("system/settings"))["policy"]
    await lab.api("system/settings", {"policy": {**policy, "flow_timeout_seconds": 1}}, "PATCH")
    await offline(lab, "pusher")

    async def hang(data):
        await asyncio.sleep(10)

    async def fetch(data):
        return httpx.Response(200, json={"results": [fetched([k]) for k in data["ids"]]})

    lab.responses["/getter/fetch"] = fetch
    lab.responses["/pusher/push"] = by_instance(**{p2: hang})
    await lab.run("a", "b")
    # "a" was being sent; "b" never reached the second target.
    assert sorted(i.status for i in await rows(lab)) == ["failed", "uncertain"]
    assert all(i.auto_retry_at is None for i in await rows(lab))


@pytest.mark.parametrize("back", [False, True])
async def test_item_older_than_a_day_is_left_to_the_user(lab, clock, back):
    await pipeline(lab, GETTER, PUSHER)
    await offline(lab, "pusher")
    await lab.run("a")
    if back:
        await lab.register("pusher")
    clock[0] = timedelta(hours=24, seconds=1)
    await sweep(lab)
    (item,) = await rows(lab)
    assert (item.status, item.auto_retry_at) == ("failed", None)
    assert not await retry_runs(lab) and not lab.sent()


async def test_replays_keep_the_original_day_limit(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/pusher/push"] = fail(httpx.ConnectError)
    await lab.run("a")

    async def a_day_passes(data):
        timer.advance(minutes=1, seconds=1)
        raise httpx.ConnectError("refused")

    lab.responses["/pusher/push"] = a_day_passes
    timer.advance(hours=23, minutes=59)
    await sweep(lab)
    old, new = await rows(lab)
    assert (new.status, new.error_code, new.auto_retry_at) == ("failed", "plugin_unreachable", None)
    assert new.auto_retry_since == old.created_at


async def test_backoff_caps_delay_not_replays(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/pusher/push"] = fail(httpx.ConnectError)
    await lab.run("a")
    delays = []
    for _ in range(8):
        item = (await rows(lab))[-1]
        if item.auto_retry_at:
            async with lab.state.sessions() as db:
                run = await db.get(FlowRun, item.run_id)
            delays.append((item.auto_retry_at - run.finished_at).total_seconds())
        timer.advance(hours=1)
        await sweep(lab)
    assert delays == [30, 60, 120, 240, 480, 960, 1920, 3600]
    items = await rows(lab)
    assert len(items) == 9 and len(lab.sent()) == 3 * len(items)
    assert [i.auto_retries for i in items] == list(range(9))
    assert [i.status for i in items] == ["retried"] * 8 + ["failed"]
    assert items[-1].auto_retry_at is not None
    assert {i.auto_retry_since for i in items[1:]} == {items[0].created_at}


async def test_staying_offline_costs_no_attempts(lab, clock):
    await pipeline(lab, GETTER, PUSHER)
    await offline(lab, "pusher")
    await lab.run("a")
    (before,) = await rows(lab)
    for hour in range(1, 9):
        clock[0] = timedelta(hours=hour)
        await sweep(lab)
    (item,) = await rows(lab)
    assert (item.auto_retries, item.auto_retry_at) == (0, before.auto_retry_at)
    assert not await retry_runs(lab)
    await lab.register("pusher")
    await sweep(lab)
    assert len(lab.sent()) == 1 and (await rows(lab))[-1].auto_retries == 1


async def many(lab, *ids):
    async def fetch(data):
        return httpx.Response(200, json={"results": [fetched([k]) for k in data["ids"]]})

    lab.responses["/getter/fetch"] = fetch
    return await lab.run(*ids)


async def lock_waiters(db, count):
    """Wait until `count` database sessions are queued behind a lock."""
    query = text(
        "SELECT count(*) FROM pg_stat_activity "
        "WHERE datname = current_database() AND wait_event_type = 'Lock'"
    )
    async with asyncio.timeout(12):
        while True:
            async with db.connect() as conn:
                if await conn.scalar(query) >= count:
                    return
            await asyncio.sleep(0.02)


@pytest.mark.parametrize("action,status", [("retry", "retried"), ("dismiss", "dismissed")])
@pytest.mark.parametrize("first", ["user", "automatic"])
async def test_user_action_racing_automatic_retry(lab, clock, action, status, first):
    await pipeline(lab, GETTER, PUSHER)
    await offline(lab, "pusher")
    await lab.run("a")
    await lab.register("pusher")
    (item,) = await rows(lab)
    clock[0] = timedelta(seconds=31)
    contenders = [
        lambda: lab.c.post(f"/api/v1/flows/items/{item.id}/{action}"),
        lambda: engine.auto_retry(lab.state),
    ]
    if first == "automatic":
        contenders.reverse()
    # Hold the item so that both are queued on it, in a known order.
    async with lab.state.sessions() as db:
        await db.get(FlowItem, item.id, with_for_update=True)
        tasks = []
        for count, contender in enumerate(contenders, 1):
            tasks.append(asyncio.create_task(contender()))
            await lock_waiters(lab.state.engine, count)
        await db.commit()
    results = await asyncio.gather(*tasks)
    await lab.settle()
    response = next(r for r in results if r is not None)
    items = await rows(lab)
    if first == "user":
        assert response.is_success
        assert items[0].status == status
        expected = int(action == "retry")
    else:
        assert response.status_code == 409
        assert items[0].status == "retried"
        expected = 1
    assert len(await retry_runs(lab)) == len(lab.sent()) == expected
    assert len(items) == 1 + expected


async def test_one_broken_item_does_not_stop_the_others(lab, clock):
    await pipeline(lab, GETTER, PUSHER)
    await offline(lab, "pusher")
    await many(lab, "a", "b")
    await lab.register("pusher")
    broken = (await rows(lab))[0]
    # A record that cannot be cloned; the replay reads the delivery's pinned copy first.
    async with lab.state.sessions.begin() as db:
        (await db.get(FlowItem, broken.id)).payload = {}
        query = select(PushDelivery).where(PushDelivery.item_id == broken.id)
        (await db.scalar(query)).payload = {}
    clock[0] = timedelta(seconds=31)
    await sweep(lab)
    assert len(lab.sent()) == 1 and len(await retry_runs(lab)) == 1
    assert [i.status for i in await rows(lab)] == ["failed", "retried", "done"]


async def test_batch_limit_does_not_let_waiting_items_starve_others(lab, clock):
    g, p1 = await pipeline(lab, GETTER, PUSHER)
    await lab.register("pusher", "other")
    p2 = await lab.instance("other")
    first, second = lab.flow, await lab.make_flow([g, p2])
    await lab.run(flow=second)
    await offline(lab, "pusher")
    await offline(lab, "other")
    await many(lab, *(f"a{n}" for n in range(21)))
    lab.flow = second
    await many(lab, "b")
    lab.flow = first

    await lab.register("pusher", "other")
    clock[0] = timedelta(seconds=31)
    await sweep(lab)
    assert len(pushes(lab, p2)) == 1 and not pushes(lab, p1)
    await lab.register("pusher")
    await sweep(lab)
    assert len(pushes(lab, p1)) == 20
    await sweep(lab)
    assert len(pushes(lab, p1)) == 21
