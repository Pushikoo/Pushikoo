"""Cross-cutting protocol and persistence boundaries."""

import asyncio
from datetime import timedelta
from uuid import UUID

import httpx
import pytest
from lab import fetched
from sqlalchemy import select

from pushikoo import alerts, rpc
from pushikoo.models import Alert, AlertDelivery, Plugin


async def notifications_due(lab):
    async with lab.state.sessions.begin() as db:
        for event in await db.scalars(select(Alert).where(Alert.pending_since.is_not(None))):
            event.pending_since = rpc.now() - alerts.MERGE_WINDOW
    await alerts._prepare_notifications(lab.state)


@pytest.mark.parametrize(
    "results",
    [
        [fetched(["a"])],
        [fetched(["a", "b"]), {"id": "b", "status": "gone"}],
        [fetched(["a", "b", "c"])],
        [{**fetched(["a", "b"]), "id": "b"}],
        [{**fetched(["a"]), "covers": ["b"]}],
    ],
)
def test_invalid_partition(results):
    with pytest.raises((ValueError, KeyError)):
        rpc.validate("/getter/fetch", {"results": results}, ["a", "b"])


async def test_revalidation_and_redaction_across_versions(lab):
    secret = {"type": "string", "writeOnly": True}
    schema = {
        "type": "object",
        "properties": {
            "oss": {"type": "object", "properties": {"ak": secret}},
            "api": {
                "anyOf": [{"type": "object", "properties": {"auth": secret}}, {"type": "null"}]
            },
        },
    }
    await lab.register("getter", config=schema)
    path = "plugins/getter/config"
    assert (await lab.api(path + "/schema")) == schema
    v = await lab.api(path, {"oss": {"ak": "old"}, "api": {"auth": "other"}}, "PUT")
    assert v["set_secret_paths"] == ["api.auth", "oss.ak"]
    v = await lab.api(path, {"api": {"auth": None}}, "PUT")
    assert v["set_secret_paths"] == ["oss.ak"]
    await lab.api(path, {"oss": {"ak": "new"}}, "PUT")
    await lab.register("getter", config={"type": "object", "required": ["missing"]})
    async with lab.state.sessions() as db:
        p = await db.get(Plugin, "getter")
        assert p.config["oss"]["ak"] == "new" and p.needs_config_fix
    read = await lab.api(path)
    assert read["data"]["oss"] == {} and read["schema_errors"]
    await lab.register(
        "getter",
        config={"type": "object", "properties": {"key": {"type": "number", "writeOnly": True}}},
        status=422,
    )
    await lab.api("plugins/getter", method="DELETE", expect=204)
    assert not await lab.api("plugins")


async def test_pusher_explicit_retryable_not_status_code(lab):
    await lab.setup()
    await lab.run()

    async def retry(data):
        if len(lab.sent()) == 1:
            return httpx.Response(400, json={"code": "busy", "message": "wait", "retryable": True})
        return httpx.Response(200, json={"result": "ok"})

    lab.responses["/pusher/push"] = retry
    (item,) = await lab.items(await lab.run("x"))
    assert item["status"] == "done" and item["deliveries"][0]["attempts"] == 2
    assert [s["status"] for s in item["snapshots"][-2:]] == ["failed", "ok"]

    async def stop(data):
        return httpx.Response(502, json={"code": "denied", "message": "stop", "retryable": False})

    lab.responses["/pusher/push"] = stop
    (item,) = await lab.items(await lab.run("y"))
    assert item["status"] == "failed" and item["deliveries"][0]["attempts"] == 1
    lab.responses.clear()
    await lab.dry(True)
    run = await lab.api("flows/items/" + item["id"] + "/retry", {})
    assert (await lab.finish(run["id"]))["status"] == "completed" and len(lab.sent()) == 3
    assert (await lab.items(run))[0]["deliveries"][0]["status"] == "dry_run"


async def test_processer_rechecks_output_and_can_retry(lab):
    await lab.setup()
    await lab.run()

    async def bad(data):
        return httpx.Response(
            200,
            json={
                "result": "message",
                "message": {**data["message"], "body": "![local](file:///x)"},
            },
        )

    lab.responses["/processer/process"] = bad
    (item,) = await lab.items(await lab.run("x"))
    assert item["status"] == "failed" and not lab.sent()
    lab.responses.clear()
    lab.calls.clear()
    run = await lab.api("flows/items/" + item["id"] + "/retry", {})
    assert (await lab.finish(run["id"]))["status"] == "completed"
    assert [p for p, _ in lab.calls] == ["/processer/process", "/pusher/push"]


async def test_alert_switch_while_waiting_on_lock(lab):
    _, p = await lab.setup(("getter", "pusher"))
    await lab.api("alerts/recipients", {"instance_id": p})
    async with lab.state.locks[UUID(p)]:
        async with lab.state.sessions.begin() as db:
            await alerts.issue(db, "node_failed", "test")
        await notifications_due(lab)
        async with lab.state.sessions() as db:
            key = await db.scalar(select(AlertDelivery.id))
        task = asyncio.create_task(alerts.notify(lab.state, key))
        async with asyncio.timeout(3):
            while True:
                async with lab.state.sessions() as db:
                    if (await db.get(AlertDelivery, key)).lease_id:
                        break
                await asyncio.sleep(0.01)
        await lab.dry(True)
        await lab.dry(False)
    await task
    assert not lab.sent() and (await lab.api("alerts"))[0]["deliveries"][0]["status"] == "dry_run"


async def test_alert_lock_timeout_and_age(lab, monkeypatch):
    _, p = await lab.setup(("getter", "pusher"))
    await lab.api("alerts/recipients", {"instance_id": p})
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "test")
    await notifications_due(lab)
    async with lab.state.sessions.begin() as db:
        d = await db.scalar(select(AlertDelivery))
        d.created_at = rpc.now() - timedelta(days=2)

    async def timeout(awaitable, **kwargs):
        assert kwargs["timeout"] == 60
        awaitable.close()
        raise TimeoutError

    # Patch only this module's wait, not other users of asyncio.
    from types import SimpleNamespace

    monkeypatch.setattr(alerts, "asyncio", SimpleNamespace(wait_for=timeout))
    await alerts.notify(lab.state, d.id)
    row = (await lab.api("alerts"))[0]["deliveries"][0]
    assert row["status"] == "failed" and "timeout" in row["last_error"] and not lab.sent()


async def test_list_backoff_and_session_rotation(lab):
    await lab.setup()
    policy = (await lab.api("system/settings"))["policy"]
    policy["getter_list_retry_delays"] = [0, 0]
    await lab.api("system/settings", {"policy": policy}, "PATCH")

    async def temporary(data):
        if len(lab.calls) < 3:
            return httpx.Response(502, json={"code": "busy", "message": "wait", "retryable": True})
        return httpx.Response(200, json=[])

    lab.responses["/getter/list"] = temporary
    assert (await lab.run())["is_baseline"] and len(lab.calls) == 3
    token = lab.tokens["getter"]
    await lab.register("getter")
    await rpc.invalidate(lab.state, "getter", token)
    assert (await lab.api("plugins"))[0]["status"] == "online"
