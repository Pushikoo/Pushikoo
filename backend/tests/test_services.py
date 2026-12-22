from datetime import datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
import pytest
import respx
from fastapi import HTTPException
from sqlalchemy import event as sa_event
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_auth_and_api import client_for

from pushikoo import alerts, rpc, runtime
from pushikoo.models import Alert, AlertDelivery, Plugin
from pushikoo.rpc import now


async def test_registry_boot_nonce_calls_and_schema_change(lab):
    await lab.register("getter", protocol="2.0.0", status=409)
    assert (await lab.api("plugins"))[0]["status"] == "incompatible"
    boot = (await lab.register("getter"))["host"]["host_boot_id"]
    i = await lab.instance("getter")
    headers = lab.auth("getter")
    data = {
        "nonce": "a",
        "calls": [
            {
                "instance_id": i,
                "call_id": "c",
                "operation": "/getter/list",
                "deadline": now().isoformat(),
            }
        ],
    }
    assert (await lab.c.post("/host/heartbeat", headers=headers, json=data)).json()[
        "host_boot_id"
    ] == boot
    (p,) = await lab.api("plugins")
    assert p["ui_url"] == "/plugins/getter/ui/"
    assert (
        p["in_flight_calls"][0]["instance_identifier"] == "1"
        and p["in_flight_calls"][0]["started_at"]
    )
    (instance,) = await lab.api("instances")
    assert instance["ui_url"] == f"/plugins/getter/ui/instances/{i}/"
    schema = {"type": "object", "required": ["uid"], "properties": {"uid": {"type": "string"}}}
    await lab.register("getter", nonce="b", instance=schema)
    assert not (await lab.api("plugins"))[0]["duplicate_instance"]
    assert (await lab.c.post("/host/heartbeat", headers=headers, json=data)).status_code == 401
    assert (await lab.api("instances"))[0]["needs_config_fix"]
    j = await lab.instance("getter", "2")
    assert all(i["config_errors"] for i in await lab.api("instances"))
    fixed = await lab.api(f"instances/{j}/config", {"uid": "ID"}, "PUT")
    assert not fixed["instance"]["needs_config_fix"]
    assert [a["kind"] for a in await lab.api("alerts")] == ["config_invalid"]
    async with lab.state.sessions.begin() as db:
        p = await db.get(Plugin, "getter")
        p.last_heartbeat_at = now() - timedelta(seconds=46)
    await runtime.offline(lab.state)
    assert (await lab.api("plugins"))[0]["status"] == "offline"
    data["nonce"] = "b"
    assert (
        await lab.c.post("/host/heartbeat", headers=lab.auth("getter"), json=data)
    ).status_code == 200

    async def unauthorized(data):
        return httpx.Response(401)

    lab.responses["/getter/list"] = unauthorized
    with pytest.raises(rpc.Fault):
        await rpc.call(lab.state, UUID(j), "/getter/list")
    assert (await lab.api("plugins"))[0]["status"] == "unknown"
    assert (
        await lab.c.post("/host/heartbeat", headers=lab.auth("getter"), json=data)
    ).status_code == 401


async def test_heartbeat_session_lost_after_commit(lab, alert_clock):
    boot = (await lab.register("getter"))["host"]["host_boot_id"]

    def expire(session):
        lab.state.tokens.pop("getter")

    sa_event.listen(Session, "after_commit", expire, once=True)
    try:
        response = await lab.c.post(
            "/host/heartbeat", headers=lab.auth("getter"), json={"nonce": "a", "calls": []}
        )
    finally:
        sa_event.remove(Session, "after_commit", expire)
    assert "getter" not in lab.state.tokens
    assert response.status_code == 200 and response.json()["host_boot_id"] == boot
    assert not lab.state.migration_retry_running


async def test_error_shapes_and_settings_merge(lab):
    for url in ["/api/v1/not-found", "/host/unknown", "/api/v1/messages/bad-uuid"]:
        res = await lab.c.get(url)
        assert (
            res.status_code in (404, 422) and {"code", "message", "retryable"} <= res.json().keys()
        )
    res = await lab.c.post("/host/register", json={})
    assert res.status_code == 422 and "detail" not in res.json()
    initial = await lab.api("system/settings")
    assert not initial["public_base_url"] and not initial["capabilities"]["public_url_enabled"]
    await lab.api(
        "system/settings",
        {"proxy": {"http_proxy": "http://proxy:80", "https_proxy": "http://proxy:81"}},
        "PATCH",
    )
    saved = await lab.api(
        "system/settings", {"proxy": {"http_proxy": None, "no_proxy": "localhost"}}, "PATCH"
    )
    assert saved["proxy"] == {
        "http_proxy": "",
        "https_proxy": "http://proxy:81",
        "no_proxy": "localhost",
    }
    await lab.api("system/settings", {"public_base_url": "file:///tmp"}, "PATCH", 422)
    lab.c.headers.clear()
    assert (await lab.api("auth/session")) is None
    assert (await lab.c.get("/api/v1/plugins")).status_code == 401


@pytest.mark.parametrize(
    "expr,expected",
    [
        ("0 * * * *", "2026-12-21 07:00:00"),
        ("0,30 23,0-6 * * *", "2026-12-21 23:00:00"),
        ("59 */5 7-22 * * *", "2026-12-21 07:00:59"),
        ("0 0 8 * * * 2027", "2027-01-01 08:00:00"),
    ],
)
def test_cron_shapes(expr, expected):
    zone = "Asia/Shanghai"
    value = runtime.trigger(expr, zone).get_next_fire_time(
        None, datetime(2026, 12, 21, 6, 59, 1, tzinfo=ZoneInfo(zone))
    )
    assert value.strftime("%Y-%m-%d %H:%M:%S") == expected
    assert value.tzinfo.key == zone


@pytest.mark.parametrize("expr", ["invalid", "60 * * * *", "* * * * * * * *"])
def test_invalid_cron(expr):
    with pytest.raises(HTTPException):
        runtime.trigger(expr, "UTC")


async def test_crud_cron_and_scheduler(lab):
    await lab.setup()
    expr = "59 */5 7-22 * * *"
    c = await lab.api("crons", {"expression": expr, "flow_id": lab.flow, "enabled": False})
    key = c["id"]
    assert not lab.state.scheduler.get_job(key)
    assert (await lab.api("crons/" + key, {"enabled": True}, "PATCH"))["expression"] == expr
    assert lab.state.scheduler.get_job(key)
    await lab.api("system/settings", {"timezone": "UTC"}, "PATCH")
    assert str(lab.state.scheduler.get_job(key).trigger.timezone) == "UTC"
    await runtime.schedule(lab.state, UUID(lab.flow), UUID(key))
    (run,) = await lab.api("flows/instances?kind=scheduled")
    assert (await lab.finish(run["id"]))["is_baseline"]
    assert (await lab.api("crons"))[0]["last_run_at"]
    await lab.api("crons/" + key, method="DELETE", expect=204)
    assert not lab.state.scheduler.get_job(key)


async def test_startup_policy(lab, migrated_database, tmp_path):
    await lab.setup()
    policy = (await lab.api("system/settings"))["policy"]
    policy["run_on_startup"] = True
    await lab.api("system/settings", {"policy": policy}, "PATCH")
    async with client_for(
        migrated_database, pushikoo_data_dir=tmp_path, recovery_wait_seconds=0
    ) as (_, app):
        import asyncio

        async with asyncio.timeout(5):
            while not (runs := await lab.api("flows/instances")):  # noqa: ASYNC110 - observe via the HTTP API
                await asyncio.sleep(0.03)
        assert runs[0]["kind"] == "scheduled"
        assert (await lab.finish(runs[0]["id"]))["status"] == "failed"


async def test_proxy_credential_filter_and_redirect(lab):
    await lab.register("getter")
    path = "/plugins/getter/ui"
    assert (await lab.c.get(path)).status_code == 308
    assert (await lab.c.post(path + "/login")).status_code == 403
    assert (
        await lab.c.post(path + "/login", headers={"origin": "https://example.org"})
    ).status_code == 403
    with respx.mock() as mock:
        route = mock.post("http://getter:8000/ui/login?q=1").respond(
            302,
            headers={"Location": "/ui/next", "Set-Cookie": "example=1; Path=/ui/login; HttpOnly"},
        )
        r = await lab.c.post(
            path + "/login?q=1",
            headers={
                "origin": lab.state.settings.origin,
                "cookie": "test=abc",
                "x-forwarded-prefix": "invalid",
            },
            content=b"hello",
        )
        assert r.status_code == 302 and r.headers["location"] == path + "/next"
        assert "Path=" + path + "/login" in r.headers["set-cookie"]
        upstream = route.calls[0].request
        assert upstream.headers["authorization"] == "Bearer " + lab.tokens["getter"]
        assert "cookie" not in upstream.headers and upstream.headers["x-forwarded-prefix"] == path
        assert upstream.content == b"hello"
    lab.c.headers.clear()
    assert (await lab.c.get(path + "/")).status_code == 401
    page = await lab.c.get(path + "/login?a=1", headers={"accept": "text/html,*/*"})
    assert page.status_code == 303
    assert page.headers["location"] == "/login?next=%2Fplugins%2Fgetter%2Fui%2Flogin%3Fa%3D1"
    post = await lab.c.post(
        path + "/login", headers={"accept": "text/html", "origin": lab.state.settings.origin}
    )
    assert post.status_code == 401


async def test_spa_fallback(migrated_database, tmp_path):
    (tmp_path / "index.html").write_text("application")
    async with client_for(migrated_database, static_dir=tmp_path) as (client, _):
        assert (await client.get("/flows/history")).text == "application"
        assert (await client.get("/plugins")).text == "application"
        for path in ["/api/other", "/host/other", "/f/missing", "/plugins/demo/ui/", "/missing.js"]:
            res = await client.get(path)
            assert res.status_code in (401, 404, 422) and res.json()["code"]


async def test_alert_action_and_dry_run(lab, alert_clock):
    g, p = await lab.setup(("getter", "pusher"))
    await lab.api("alerts/recipients", {"instance_id": g}, expect=422)
    await lab.api("alerts/recipients", {"instance_id": p})
    assert (await lab.api("alerts/recipients"))[0]["instance_id"] == p
    await lab.dry(True)

    async def login(data):
        return httpx.Response(
            400,
            json={
                "code": "action_required",
                "message": "login",
                "retryable": False,
                "action_url": "https://example.org/login",
            },
        )

    lab.responses["/getter/list"] = login
    await lab.run()
    await alert_clock.tick(60)
    async with lab.state.sessions() as db:
        delivery_id = await db.scalar(select(AlertDelivery.id))
    await alerts.notify(lab.state, delivery_id)
    (a,) = await lab.api("alerts")
    assert a["kind"] == "action_required" and a["action_url"] == "https://example.org/login"
    delivery = a["deliveries"][0]
    assert delivery["status"] == "dry_run"
    await lab.dry(False)
    await alerts.dispatch_due(lab.state)
    assert not lab.sent()
    await lab.api("alerts/recipients/" + p, method="DELETE", expect=204)


async def test_alert_lease_backoff_retry_and_cleanup(lab, alert_clock):
    _, p = await lab.setup(("getter", "pusher"))
    await lab.api("alerts/recipients", {"instance_id": p})

    async def rejected(data):
        return httpx.Response(502, json={"code": "busy", "message": "wait", "retryable": True})

    lab.responses["/pusher/push"] = rejected
    async with lab.state.sessions.begin() as db:
        a = await alerts.issue(db, "node_failed", "failed")
    await alert_clock.tick(60)
    (record,) = await lab.api("alerts")
    d = record["deliveries"][0]
    key = UUID(d["id"])
    await alerts.notify(lab.state, key)
    (record,) = await lab.api("alerts")
    d = record["deliveries"][0]
    assert (
        d["attempts"] == 1
        and d["status"] == "pending"
        and datetime.fromisoformat(d["next_retry_at"]) == alert_clock.current + timedelta(minutes=1)
    )
    assert not await alerts.claim(lab.state, key)
    alert_clock.advance(days=31)
    await alerts.cleanup(lab.state)
    assert await lab.api("alerts")
    url = f"alerts/{a.id}/deliveries/{key}/retry"
    lab.responses.clear()
    retried = (await lab.api(url, {}))["deliveries"][0]
    assert retried["status"] == "sent"
    await lab.api(url, {}, expect=409)
    async with lab.state.sessions.begin() as db:
        event = await db.get(Alert, a.id)
        await alerts.resolve(db, event, notify=False)
    alert_clock.advance(days=31)
    await alerts.cleanup(lab.state)
    assert not await lab.api("alerts")
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "second")
    await alert_clock.tick(60)
    async with lab.state.sessions() as db:
        key = await db.scalar(select(AlertDelivery.id))
    assert await alerts.claim(lab.state, key)
    assert not await alerts.claim(lab.state, key, True)
    async with lab.state.sessions.begin() as db:
        row = await db.get(AlertDelivery, key)
        row.status = "failed"
    alert_clock.advance(minutes=5, seconds=1)
    await lab.dry(True)
    await alerts.notify(lab.state, key, True)
    dry = (await lab.api("alerts"))[0]["deliveries"][0]
    assert dry["status"] == "dry_run"
    assert len(lab.sent()) == 2
