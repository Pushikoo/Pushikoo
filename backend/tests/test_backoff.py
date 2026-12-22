"""Exercise backoff through real runs, persisted state and the scheduler sweeps."""

import asyncio
from datetime import timedelta
from types import SimpleNamespace
from uuid import UUID

import httpx
import pytest
from alembic import command
from lab import fetched
from pushikoo_sdk.markdown import to_text
from sqlalchemy import select, text
from test_alert_events import alert_after, notifications
from test_auto_retry import (
    GETTER,
    OTHER,
    PROCESSER,
    PUSHER,
    by_instance,
    fail,
    pipeline,
    pushes,
    reply,
    rows,
    sweep,
)
from test_files import swatch
from test_migrations import alembic

from pushikoo import alerts, downloads, host_api, markdown, rpc, runtime
from pushikoo.models import Alert, SourceRecord


def detail_error(code="busy", retryable=True):
    async def response(data):
        results = [
            {
                "id": k,
                "status": "error",
                "error": {"code": code, "message": "problem", "retryable": retryable},
            }
            for k in data["ids"]
        ]
        return httpx.Response(200, json={"results": results})

    return response


async def sources(lab):
    async with lab.state.sessions() as db:
        return {r.source_id: r for r in await db.scalars(select(SourceRecord))}


def requests(lab):
    return [data["ids"] for path, data in lab.calls if path == "/getter/fetch"]


async def test_detail_intervals_and_three_day_cutoff(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/getter/fetch"] = detail_error()
    first = timer.current
    end = first + timedelta(days=3)
    for attempt, minutes in enumerate([5, 10, 20, 40, 80, 160, 320] + [360] * 12, 1):
        assert (await lab.run("x"))["status"] == "failed"
        row = (await sources(lab))["x"]
        assert row.first_failed_at == first and row.failures == attempt
        if timer.current == end:
            assert row.reason == "failed" and row.read_at == end and row.next_attempt_at is None
            break
        assert row.read_at is None
        assert row.next_attempt_at == min(timer.current + timedelta(minutes=minutes), end)
        timer.current = row.next_attempt_at
    else:
        pytest.fail("not abandoned")
    lab.responses.clear()
    await lab.run("x")
    assert len(requests(lab)) == attempt and not lab.sent()
    assert "已放弃" in (await lab.api("alerts"))[0]["message"]


async def test_detail_due_tolerance_new_and_missing_ids(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/getter/fetch"] = detail_error()
    await lab.run("missing", "listed")
    lab.responses.clear()
    timer.advance(minutes=4, seconds=29)
    assert (await lab.run("listed"))["status"] == "completed"
    await lab.run("listed", "new")
    assert requests(lab) == [["missing", "listed"], ["new"]]
    timer.advance(seconds=27)
    await lab.run("listed", "new")
    await lab.run("listed", "missing", "new")
    assert requests(lab)[2:] == [["listed", "missing"]]
    assert len(lab.sent()) == 2 and len(await lab.api("messages")) == 2
    assert not await lab.api("alerts")


async def test_detail_permanent_drain_and_batch_errors(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/getter/fetch"] = detail_error("invalid", False)
    await lab.run("bad")
    row = (await sources(lab))["bad"]
    assert row.read_at and row.reason == "failed" and row.failures == 1
    assert "已放弃" in (await lab.api("alerts"))[0]["message"]
    for failure in (detail_error("draining"), fail(httpx.ReadTimeout), reply(502, "busy", True)):
        lab.responses["/getter/fetch"] = failure
        await lab.run("bad", "x")
        assert set(await sources(lab)) == {"bad"}
        assert requests(lab)[-1] == ["x"]


@pytest.mark.parametrize("code", ["action_required", "busy"])
async def test_detail_alert_threshold_pending_polls_and_recovery(lab, timer, code):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/getter/fetch"] = detail_error(code)
    login = code == "action_required"
    for index, minutes in enumerate([5, 10, 20, 30 if login else 40, 30 if login else 80]):
        await lab.run("x")
        events = await lab.api("alerts")
        if login or index == 4:
            assert [a["kind"] for a in events] == ["action_required" if login else "fetch_failed"]
        else:
            assert not events
        row = (await sources(lab))["x"]
        assert row.next_attempt_at - timer.current == timedelta(minutes=minutes)
        await timer.tick(60)
        for _ in range(2):
            assert (await lab.run("x"))["status"] == "completed"
            await timer.tick(60)
        assert all(a["status"] == "open" for a in await lab.api("alerts"))
        assert all(n.stage == "opened" for n in await notifications(lab))
        timer.current = row.next_attempt_at
    lab.responses.clear()
    await lab.run()
    await timer.tick(60)
    await lab.run("x")
    assert len(lab.sent()) == 1
    assert [n.stage for n in await notifications(lab)] == ["opened", "resolved"]


@pytest.mark.parametrize(
    "body",
    [
        "[bad](pushikoo://files/00000000-0000-4000-8000-000000000001)",
        "![x](https://example.test/img)",
    ],
)
async def test_normalization_retries_all_covers(lab, timer, monkeypatch, body):
    await pipeline(lab, GETTER, PUSHER)
    await lab.api("flows/" + lab.flow, {"image_mode": "strict"}, "PUT")

    async def broken(data):
        return httpx.Response(200, json={"results": [fetched(data["ids"], body)]})

    async def offline(*args):
        raise downloads.DownloadFailure("offline")

    monkeypatch.setattr(markdown, "fetch_image", offline)
    lab.responses["/getter/fetch"] = broken
    await lab.run("a", "b")
    records = await sources(lab)
    assert set(records) == {"a", "b"}
    for row in records.values():
        assert row.failures == 1 and row.next_attempt_at == timer.current + timedelta(minutes=5)
    assert not await lab.api("alerts")
    lab.responses.clear()
    await lab.run("a", "b")
    assert not lab.sent()
    timer.advance(minutes=5)
    await lab.run()
    await lab.run("a", "b")
    assert len(lab.sent()) == 1 and len(await lab.api("messages")) == 1
    assert all(r.reason == "message" for r in (await sources(lab)).values())


async def test_expiration_reminder_throttled_and_one_recovery(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/getter/fetch"] = detail_error()
    await lab.run("a")
    first = timer.current
    timer.advance(minutes=15)
    await lab.run("a", "b")
    # Open less than six hours before expiry, so a regular reminder cannot mask a bug.
    timer.current = first + timedelta(days=3, hours=-2)
    await lab.run("a", "b")
    await timer.tick(60)
    assert [n.stage for n in await notifications(lab)] == ["opened"]
    timer.current = first + timedelta(days=3)
    await lab.run("a", "b")
    assert (await lab.api("alerts"))[0]["pending_stage"] == "reminder"
    await timer.tick(59)
    assert len(await notifications(lab)) == 1
    await timer.tick()
    notices = await notifications(lab)
    assert [n.stage for n in notices] == ["opened", "reminder"]
    assert "已放弃" in notices[-1].message
    timer.advance(minutes=14)
    await lab.run("b")
    await timer.tick(60)
    assert len(await notifications(lab)) == 2
    assert all(r.reason == "failed" for r in (await sources(lab)).values())
    await lab.run()
    await timer.tick(60)
    await lab.run()
    await timer.tick(60)
    assert [n.stage for n in await notifications(lab)] == ["opened", "reminder", "resolved"]


@pytest.mark.parametrize("retryable", [True, False])
async def test_explicit_uncertain_is_never_replayed(lab, timer, retryable):
    _, p1, p2 = await pipeline(lab, GETTER, PUSHER, OTHER)
    lab.responses["/pusher/push"] = by_instance(**{p1: reply(502, "push_uncertain", retryable)})
    run = await lab.run("a")
    (item,) = await lab.items(run)
    assert item["status"] == run["status"] == "uncertain"
    assert [d["status"] for d in item["deliveries"]] == ["uncertain", "sent"]
    assert item["auto_retry_at"] is None and not item["retryable"]
    assert [a["kind"] for a in await lab.api("alerts")] == ["push_uncertain"]
    timer.advance(hours=1)
    await sweep(lab)
    assert len(pushes(lab, p1)) == len(pushes(lab, p2)) == 1


@pytest.mark.parametrize(
    "code", ["plugin_offline", "draining", "plugin_unreachable", "migration_pending"]
)
async def test_plugin_cannot_opt_into_host_temporary_codes(lab, timer, code):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/pusher/push"] = reply(400, code, False)
    await lab.run("x")
    timer.advance(minutes=1)
    await sweep(lab)
    assert len(lab.sent()) == 1
    (item,) = await rows(lab)
    assert not item.auto_retry_at and item.status == "failed"
    (event,) = await lab.api("alerts")
    assert event["kind"] == "node_failed" and "已放弃" in event["message"]


async def test_not_a_pusher_cannot_report_uncertain_delivery(lab, timer):
    await pipeline(lab, GETTER, PROCESSER, PUSHER)
    lab.responses["/processer/process"] = reply(400, "push_uncertain", False)
    run = await lab.run("a")
    assert run["status"] == "failed" and not lab.sent()
    assert [a["kind"] for a in await lab.api("alerts")] == ["node_failed"]


async def test_temporary_code_from_plugin_with_retryable_flag(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/pusher/push"] = reply(502, "plugin_offline", True)
    await lab.run("x")
    (item,) = await rows(lab)
    assert item.auto_retry_at and not await lab.api("alerts")
    timer.current = item.created_at + timedelta(hours=1)
    await sweep(lab)
    assert [a["kind"] for a in await lab.api("alerts")] == ["node_failed"]


async def test_mixed_safe_and_uncertain_never_replays(lab, timer):
    _, limited, unknown = await pipeline(lab, GETTER, PUSHER, OTHER)
    lab.responses["/pusher/push"] = by_instance(
        **{limited: reply(429, "limited", True), unknown: reply(502, "push_uncertain", True)}
    )
    await lab.run("a")
    (item,) = await rows(lab)
    assert item.status == "uncertain" and item.auto_retry_at is None
    lab.responses.clear()
    timer.advance(minutes=5)
    await sweep(lab)
    assert len(pushes(lab, unknown)) == 1 and len(pushes(lab, limited)) == 3
    assert {a["kind"] for a in await lab.api("alerts")} == {"node_failed", "push_uncertain"}


async def test_permanent_failure_does_not_force_extra_reminder(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/getter/fetch"] = detail_error("invalid", False)
    await lab.run("a")
    await timer.tick(60)
    timer.advance(hours=2)
    await lab.run("b")
    await timer.tick(60)
    (opened,) = await notifications(lab)
    assert opened.stage == "opened" and "已放弃" in opened.message


async def test_retryable_rejection_replays_only_failed_target_until_one_day(lab, timer):
    _, good, limited = await pipeline(lab, GETTER, PUSHER, OTHER)
    lab.responses["/pusher/push"] = by_instance(**{limited: reply(429, "limited", True)})
    await lab.run("a")
    (item,) = await rows(lab)
    end = item.created_at + timedelta(days=1)
    for attempt in range(32):
        delay = min(30 * 2**attempt, 3600)
        assert item.auto_retries == attempt
        assert item.auto_retry_at == min(timer.current + timedelta(seconds=delay), end)
        assert len(pushes(lab, good)) == 1 and len(pushes(lab, limited)) == 3 * (1 + attempt)
        if timer.current < end - timedelta(hours=23):
            assert not await lab.api("alerts")
        else:
            assert (await lab.api("alerts"))[0]["kind"] == "node_failed"
        if item.auto_retry_at == end:
            break
        timer.current = item.auto_retry_at
        await sweep(lab)
        item = (await rows(lab))[-1]
    assert attempt > 20
    timer.current = end
    await sweep(lab)
    assert len(pushes(lab, good)) == 1 and len(pushes(lab, limited)) == 3 * (1 + attempt)
    assert (await rows(lab))[-1].auto_retry_at is None
    assert "已放弃" in (await lab.api("alerts"))[0]["message"]


async def test_processer_retries_then_recovers_without_alert(lab, timer):
    _, good, _, last = await pipeline(lab, GETTER, PUSHER, PROCESSER, OTHER)
    lab.responses["/processer/process"] = reply(502, "busy", True)
    await lab.run("a")
    assert timer.sleeps == [1, 2]
    assert not await lab.api("alerts")
    timer.advance(seconds=30)
    await sweep(lab)
    assert timer.sleeps == [1, 2, 1, 2]
    lab.responses.clear()
    timer.advance(seconds=60)
    await sweep(lab)
    assert len(pushes(lab, good)) == len(pushes(lab, last)) == 1
    assert not await lab.api("alerts")
    lab.responses["/processer/process"] = fail(httpx.ReadTimeout)
    await lab.run("b")
    assert not (await rows(lab))[-1].auto_retry_at
    assert "已放弃" in (await lab.api("alerts"))[0]["message"]


async def test_newly_reached_target_does_not_inherit_processer_alert_age(lab, timer):
    await pipeline(lab, GETTER, PROCESSER, PUSHER)
    lab.responses["/processer/process"] = reply(502, "busy", True)
    await lab.run("a")
    timer.advance(hours=2)
    lab.responses.clear()
    lab.responses["/pusher/push"] = reply(429, "limited", True)
    await sweep(lab)
    assert len(lab.sent()) == 3 and not await lab.api("alerts")
    timer.advance(minutes=10)
    await sweep(lab)
    assert len(lab.sent()) == 6 and not await lab.api("alerts")
    timer.advance(minutes=50)
    await sweep(lab)
    assert [event["kind"] for event in await lab.api("alerts")] == ["node_failed"]


@pytest.mark.parametrize("expired", [False, True], ids=["mixed", "expired"])
async def test_abandonment_preserves_login_url(lab, timer, expired):
    _, a, b = await pipeline(lab, GETTER, PUSHER, OTHER)
    url = "https://example.test/login"

    async def login(data):
        return httpx.Response(
            502,
            json={
                "code": "action_required",
                "message": "Login expired",
                "retryable": True,
                "action_url": url,
            },
        )

    async def event():
        return next(e for e in await lab.api("alerts") if e["kind"] == "action_required")

    handlers = {a: login}
    if not expired:
        handlers[b] = reply(400)
    lab.responses["/pusher/push"] = by_instance(**handlers)
    await lab.run("x")
    if expired:
        await timer.tick(60)
        (item,) = await rows(lab)
        timer.current = item.created_at + timedelta(hours=24)
        await sweep(lab)
    alert = await event()
    assert "已放弃" in alert["message"] and alert["action_url"] == url
    await timer.tick(60)
    notice = [n for n in await notifications(lab) if n.kind == "action_required"][-1]
    assert notice.stage == ("reminder" if expired else "opened")
    assert "已放弃" in notice.message and url in to_text(notice.message)

    if not expired:
        for key, url in [("y", "https://example.test/new"), ("z", None)]:
            await lab.run(key)
            current = await event()
            assert current["id"] == alert["id"] and current["action_url"] == url


async def test_mixed_failure_alerts_for_both_targets_without_replay(lab, timer):
    _, a, b = await pipeline(lab, GETTER, PUSHER, OTHER)
    lab.responses["/pusher/push"] = by_instance(**{a: reply(429, "limited", True), b: reply(400)})
    await lab.run("a")
    (item,) = await rows(lab)
    assert item.auto_retry_at is None
    events = await lab.api("alerts")
    assert {e["instance_id"] for e in events} == {a, b}
    assert all("已放弃" in e["message"] for e in events)
    timer.advance(minutes=5)
    await sweep(lab)
    assert len(pushes(lab, a)) == 3 and len(pushes(lab, b)) == 1


@pytest.mark.parametrize(
    "path", ["/getter/list", "/getter/fetch", "/processer/process", "/pusher/push"]
)
async def test_login_skips_immediate_retries(lab, timer, path):
    await pipeline(lab, GETTER, PROCESSER, PUSHER)
    lab.calls.clear()
    lab.responses[path] = reply(502, "action_required", True)
    await lab.run("a")
    assert not timer.sleeps and sum(p == path for p, _ in lab.calls) == 1
    assert [a["kind"] for a in await lab.api("alerts")] == ["action_required"]
    if not path.startswith("/getter"):
        assert (await rows(lab))[0].auto_retry_at == timer.current + timedelta(seconds=30)


async def test_unreachable_list_until_success(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    await alert_after(lab, 1)
    lab.responses["/getter/list"] = fail(httpx.ConnectError)
    await lab.run()
    assert timer.sleeps == [5, 10, 50]
    await alerts.reconcile(lab.state)
    await timer.tick(60)
    (event,) = await lab.api("alerts")
    assert event["kind"] == "fetch_failed" and event["status"] == "open"
    assert "主程序无法连接插件，请检查插件地址和网络" in event["message"]
    lab.responses.clear()
    await lab.run()
    assert (await lab.api("alerts"))[0]["status"] == "resolved"


@pytest.mark.parametrize("path", ["/getter/list", "/getter/fetch"])
async def test_failed_polls_alert_on_consecutive_counts(lab, timer, path):
    await pipeline(lab, GETTER, PUSHER)
    await alert_after(lab, 2, 4)
    before = (await lab.api("instances"))[0]["updated_at"]

    async def poll(response=None):
        lab.responses[path] = response or reply(400, "invalid", False)
        await lab.run("x")
        await timer.tick(60)
        return [n.stage for n in await notifications(lab)]

    assert await poll() == []
    assert not await lab.api("alerts")
    # A login failure alerts on its own and neither adds to nor resets the count.
    assert await poll(reply(502, "action_required", True)) == ["opened"]
    assert await poll() == ["opened", "opened"]
    events = {e["kind"]: e for e in await lab.api("alerts")}
    assert events["fetch_failed"]["severity"] == "critical"
    assert events["fetch_failed"]["occurrence_count"] == 2
    async with lab.state.sessions.begin() as db:
        login = await db.get(Alert, UUID(events["action_required"]["id"]))
        await alerts.resolve(db, login, notify=False)
    assert await poll() == ["opened", "opened"]
    # The clock does not remind while polls are failing; the next count does.
    await timer.tick(7 * 3600)
    await timer.tick(60)
    assert len(await notifications(lab)) == 2
    assert await poll() == ["opened", "opened", "reminder"]
    assert await poll() == ["opened", "opened", "reminder"]
    lab.responses.clear()
    await lab.run()
    await timer.tick(60)
    last = (await notifications(lab))[-1]
    assert (last.stage, last.severity) == ("resolved", "normal")
    # Success starts the count again.
    assert len(await poll()) == 4
    assert all(e["status"] == "resolved" for e in await lab.api("alerts"))
    assert (await lab.api("instances"))[0]["updated_at"] == before


async def test_closed_poll_alert_returns_at_the_next_count(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    await alert_after(lab, 1, 3)
    lab.responses["/getter/list"] = reply(400, "invalid", False)
    await lab.run()
    async with lab.state.sessions.begin() as db:
        await alerts.resolve(db, await db.scalar(select(Alert)), notify=False)
    await lab.run()
    assert [e["status"] for e in await lab.api("alerts")] == ["resolved"]
    await lab.run()
    (event,) = [e for e in await lab.api("alerts") if e["status"] == "open"]
    assert event["occurrence_count"] == 3


async def test_real_offline_during_list_backoff(lab, timer, monkeypatch):
    await lab.register("getter")
    timer.current = rpc.now()
    iid = await lab.instance("getter")
    await lab.register("pusher")
    pusher = await lab.instance("pusher")
    lab.flow = await lab.make_flow([iid, pusher])
    lab.responses["/getter/list"] = fail(httpx.ConnectError)
    sleep = rpc.asyncio.sleep

    async def advance(seconds):
        await sleep(seconds)
        if seconds == 50:
            monkeypatch.setattr(host_api, "datetime", SimpleNamespace(now=lambda tz: timer.current))
            await lab.register("pusher")
            await runtime.offline(lab.state)

    monkeypatch.setattr(rpc.asyncio, "sleep", advance)
    await lab.run()
    await timer.tick(60)
    assert [n.kind for n in await notifications(lab)] == ["plugin_offline"]
    assert [a["kind"] for a in await lab.api("alerts")] == ["plugin_offline"]


async def test_unreachable_push_alerts_after_hour_and_on_expiry(lab, timer):
    await pipeline(lab, GETTER, PUSHER)
    lab.responses["/pusher/push"] = fail(httpx.ConnectError)
    await lab.run("x")
    assert not await lab.api("alerts")
    (item,) = await rows(lab)
    timer.current = item.created_at + timedelta(hours=1)
    await sweep(lab)
    await alerts.reconcile(lab.state)
    await timer.tick(60)
    (opened,) = await notifications(lab)
    assert opened.kind == "node_failed" and "主程序无法连接插件" in opened.message
    timer.current = item.created_at + timedelta(hours=24)
    await sweep(lab)
    assert (await lab.api("alerts"))[0]["pending_stage"] == "reminder"
    await timer.tick(60)
    opened, final = await notifications(lab)
    assert final.stage == "reminder" and "已放弃" in final.message
    assert (await rows(lab))[-1].auto_retry_at is None


@pytest.mark.parametrize("strict", [False, True])
@pytest.mark.parametrize(
    "status, attempts",
    [
        (503, 2),
        (404, 1),
        (408, 2),
        (425, 2),
        (429, 2),
        ("timeout", 3),
        ("invalid", 1),
        ("truncated", 3),
        ("truncated_once", 2),
    ],
)
async def test_image_transient_retries_only(lab, timer, monkeypatch, strict, status, attempts):
    await pipeline(lab, GETTER, PUSHER)
    if strict:
        await lab.api("flows/" + lab.flow, {"image_mode": "strict"}, "PUT")
    calls = []

    async def lookup(*args):
        return [{"host": "8.8.8.8"}]

    class Response:
        content_length = None

        async def __aenter__(self):
            calls.append(1)
            if status == "timeout":
                raise TimeoutError
            self.status = status if len(calls) == 1 and isinstance(status, int) else 200
            self.content = self
            return self

        async def __aexit__(self, *args):
            pass

        def raise_for_status(self):
            if self.status >= 400:
                raise downloads.aiohttp.ClientResponseError(None, (), status=self.status)

        async def iter_chunked(self, size):
            if status == "truncated" or (status == "truncated_once" and len(calls) == 1):
                yield b"abc"
                raise downloads.aiohttp.ClientPayloadError("Incomplete response body")
            yield b"invalid" if status == "invalid" else swatch()

    monkeypatch.setattr(downloads.aiohttp.resolver.ThreadedResolver, "resolve", lookup)
    monkeypatch.setattr(downloads.aiohttp.ClientSession, "get", lambda *a, **kw: Response())

    async def article(data):
        return httpx.Response(
            200, json={"results": [fetched(data["ids"], "![x](https://example.test/image)")]}
        )

    lab.responses["/getter/fetch"] = article
    run = await lab.run("x")
    assert len(calls) == attempts and timer.sleeps == [1, 2][: attempts - 1]
    if attempts == 2:
        assert "pushikoo://files/" in lab.sent()[0]["message"]["body"]
        assert not await lab.api("alerts")
    elif strict:
        assert run["status"] == "failed" and not lab.sent()
    else:
        assert run["status"] == "completed" and len(lab.sent()) == 1
        assert [a["kind"] for a in await lab.api("alerts")] == ["image_degraded"]


async def test_detail_migration_round_trip_and_legacy_retry(lab, timer):
    getter, _ = await pipeline(lab, GETTER, PUSHER)
    config = alembic()
    await asyncio.to_thread(command.downgrade, config, "225b37989cb1")
    async with lab.state.sessions.begin() as db:
        await db.execute(
            text(
                "INSERT INTO source_records (flow_id, getter_instance_id, source_id, failures) "
                "VALUES (:flow, :iid, 'legacy', 2)"
            ),
            {"flow": UUID(lab.flow), "iid": UUID(getter)},
        )
    await asyncio.to_thread(command.upgrade, config, "head")
    await asyncio.to_thread(command.check, config)
    await asyncio.to_thread(command.downgrade, config, "225b37989cb1")
    async with lab.state.sessions() as db:
        assert not await db.scalar(
            text(
                "SELECT count(*) FROM information_schema.columns WHERE table_name='source_records' "
                "AND column_name IN ('first_failed_at','next_attempt_at')"
            )
        )
    await asyncio.to_thread(command.upgrade, config, "head")
    await asyncio.to_thread(command.check, config)
    row = (await sources(lab))["legacy"]
    assert row.first_failed_at is row.next_attempt_at is None and row.failures == 2
    await lab.run()
    assert requests(lab) == [["legacy"]] and len(lab.sent()) == 1
