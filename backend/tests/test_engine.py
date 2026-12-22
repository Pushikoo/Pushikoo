import asyncio
from datetime import timedelta
from uuid import UUID, uuid4

import httpx
import pytest
from lab import fetched, message
from sqlalchemy import func, select, update

from pushikoo import engine, flows
from pushikoo.models import (
    FlowItem,
    FlowRun,
    Message,
    NodeSnapshot,
    PushDelivery,
    SourceRecord,
)
from pushikoo.rpc import now


async def test_aggregation_scope_and_independent_pusher_results(lab):
    g1, g2, proc, p1, p2 = await lab.setup(("getter", "getter", "processer", "pusher", "pusher"))
    second = await lab.make_flow([g1, p1])
    assert (await lab.run("old"))["is_baseline"]
    await lab.run("old", "b", flow=second)
    assert not lab.sent()
    run = await lab.run("old", "a", "b")
    items = await lab.items(run)
    assert run["item_counts"] == {"done": 2}
    assert all(
        len(i["snapshots"]) == 4 and [d["instance_id"] for d in i["deliveries"]] == [p1, p2]
        for i in items
    )
    assert len(lab.sent()) == 4
    await lab.run("a", "b", flow=second)
    msgs = await lab.api("messages?getter_instance_id=" + g1)
    assert sorted(m["covers"] for m in msgs) == [["a"], ["a", "b"]]
    assert not await lab.items(await lab.run("old", "a", "b"))
    assert len(lab.sent()) == 5
    assert len(await lab.api("messages?search=article")) == 3
    assert (await lab.api("messages/" + msgs[0]["id"])) == msgs[0]


async def test_manual_subset_and_new_getter_baseline(lab):
    g, p = await lab.setup(("getter", "pusher"))
    await lab.run("a")
    for nodes in [[g], [p], [p, g], [], [g, str(UUID(int=0)), p]]:
        await lab.api("flows", {"nodes": nodes}, expect=422)
    for nodes in [[g], [p], []]:
        await lab.api("flows/" + lab.flow + "/execute", {"include_nodes": nodes}, expect=422)
    another = await lab.instance("getter", "another")
    await lab.api("flows/" + lab.flow, {"nodes": [g, another, p]}, "PUT")
    await lab.run("a", "b", include=[g, p])
    assert len(lab.sent()) == 1
    assert (await lab.run("a", "b"))["is_baseline"]
    assert set((await lab.api("flows/" + lab.flow))["baseline_completed_getter_ids"]) == {
        g,
        another,
    }
    assert len(lab.sent()) == 1
    await lab.api("flows/" + lab.flow, method="DELETE", expect=204)
    assert await lab.api("flows") == []


async def test_partial_fetch_old_and_consecutive_failures(lab, clock):
    await lab.setup()
    await lab.run()

    async def mixed(data):
        results = []
        for k in data["ids"]:
            if k == "gone":
                r = {"id": k, "status": "gone"}
            elif k == "retry":
                r = {
                    "id": k,
                    "status": "error",
                    "error": {"code": "busy", "message": "busy", "retryable": True},
                }
            else:
                r = fetched([k])
                if k == "old":
                    r["message"]["ts"] = (now() - timedelta(days=181)).isoformat()
            results.append(r)
        return httpx.Response(200, json={"results": results})

    lab.responses["/getter/fetch"] = mixed
    for minutes in (0, 5, 3 * 24 * 60, 3 * 24 * 60 + 5):
        clock[0] = timedelta(minutes=minutes)
        await lab.run("gone", "retry", "old", "ok")
    assert len(lab.sent()) == 1
    assert [r["ids"] for p, r in lab.calls if p == "/getter/fetch"] == [
        ["gone", "retry", "old", "ok"],
        ["retry"],
        ["retry"],
    ]
    async with lab.state.sessions() as db:
        rows = {r.source_id: r for r in await db.scalars(select(SourceRecord))}
        assert rows["old"].reason == "expired" and rows["gone"].reason == "gone"
        assert rows["retry"].failures == 3 and rows["retry"].read_at
    assert [a["kind"] for a in await lab.api("alerts")] == ["fetch_failed"]


async def test_expired_messages_are_counted_on_the_getter_execution(lab):
    await lab.setup(("getter", "pusher"))
    await lab.run()
    policy = (await lab.api("system/settings"))["policy"]

    async def fetch(data):
        results = []
        for key in data["ids"]:
            result = fetched([key])
            if key.startswith("old"):
                result["message"]["ts"] = (now() - timedelta(days=31)).isoformat()
            results.append(result)
        return httpx.Response(200, json={"results": results})

    lab.responses["/getter/fetch"] = fetch
    await lab.api("system/settings", {"policy": {**policy, "article_max_days": 30}}, "PATCH")
    run = await lab.run("old-1", "old-2", "new")
    getter, pusher = run["node_executions"]
    assert (getter["items_in"], getter["items_out"], getter["items_expired"]) == (3, 1, 2)
    assert getter["status"] == "success" and getter["article_max_days"] == 30
    assert (pusher["items_expired"], pusher["article_max_days"]) == (0, None)
    assert len(lab.sent()) == 1
    assert not await lab.api("alerts")
    listed = await lab.api(f"flows/instances?flow_id={lab.flow}")
    assert listed[0]["node_executions"][0]["items_expired"] == 2

    await lab.api("system/settings", {"policy": policy}, "PATCH")
    run = await lab.run("old-1", "old-3")
    getter = run["node_executions"][0]
    assert (getter["items_expired"], getter["article_max_days"]) == (0, 180)
    assert len(lab.sent()) == 2


async def test_timeout_no_auto_replay_and_manual_dry_resend(lab):
    g, p1, p2 = await lab.setup(("getter", "pusher", "pusher"))
    await lab.run()

    async def timeout(data):
        if data["context"]["instance_id"] == p1:
            raise httpx.ReadTimeout("No receipt")
        return httpx.Response(200, json={"result": "ok"})

    lab.responses["/pusher/push"] = timeout
    run = await lab.run("uncertain")
    assert run["status"] == "uncertain" and len(lab.sent()) == 2
    (item,) = await lab.items(run)
    assert [r["status"] for r in item["deliveries"]] == ["uncertain", "sent"]
    path = "flows/items/" + item["id"]
    await lab.api(path + "/retry", {}, expect=409)
    await lab.dry(True)
    child = await lab.api(path + "/resend", {})
    assert (await lab.finish(child["run_id"]))["push_dry_run"]
    assert (await lab.items(run))[0]["status"] == "uncertain"
    assert len(lab.sent()) == 2
    await lab.dry(False)
    lab.responses.clear()
    child = await lab.api(path + "/resend", {})
    await lab.finish(child["run_id"])
    assert len(lab.sent()) == 3 and lab.sent()[-1]["context"]["instance_id"] == p1
    assert (await lab.api("alerts"))[0]["kind"] == "push_uncertain"


async def test_retry_failed_target_only_and_dismiss(lab):
    g, p1, p2 = await lab.setup(("getter", "pusher", "pusher"))
    await lab.run()

    async def rejected(data):
        if data["context"]["instance_id"] == p2:
            return httpx.Response(
                400, json={"code": "invalid", "message": "bad", "retryable": False}
            )
        return httpx.Response(200, json={"result": "ok"})

    lab.responses["/pusher/push"] = rejected
    (item,) = await lab.items(await lab.run("a"))
    (other,) = await lab.items(await lab.run("b"))
    assert item["status"] == "failed" and other["status"] == "failed"
    assert (await lab.api("flows/items/" + other["id"] + "/dismiss", {}))["status"] == "dismissed"
    lab.responses.clear()
    lab.calls.clear()
    retry = await lab.api("flows/items/" + item["id"] + "/retry", {})
    assert (await lab.finish(retry["id"]))["status"] == "completed"
    assert [s["context"]["instance_id"] for s in lab.sent()] == [p2]


async def test_manual_sources_dry_and_real(lab):
    g, proc, p = await lab.setup()
    await lab.run()
    (item,) = await lab.items(await lab.run("x"))
    path = "flows/items/manual-send"
    await lab.api(
        path,
        {"message_ids": [item["message_id"]], "item_ids": [item["id"]], "pusher_ids": [p]},
        expect=422,
    )
    await lab.api(path, {"item_ids": [item["id"]], "pusher_ids": [proc]}, expect=422)
    await lab.dry(True)
    for field, key in [("message_ids", item["message_id"]), ("item_ids", item["id"])]:
        run = await lab.finish((await lab.api(path, {field: [key], "pusher_ids": [p]}))["run_id"])
        target = (await lab.items(run))[0]["deliveries"][0]
        assert (
            target["status"] == "dry_run"
            and target["call_id"] is None
            and not target["attempts"]
            and target["dry_run"]
        )
        assert ("processed" in target["payload"]["body"]) == (field == "item_ids")
    assert len(lab.sent()) == 1
    await lab.dry(False)
    run = await lab.finish(
        (await lab.api(path, {"item_ids": [item["id"]], "pusher_ids": [p]}))["run_id"]
    )
    assert len(lab.sent()) == 2 and run["flow_id"] is None


@pytest.mark.parametrize("initial", [False, True])
async def test_latch_dry_while_running(lab, initial):
    await lab.setup()
    await lab.run()
    await lab.dry(initial)
    entered = asyncio.Event()
    go = asyncio.Event()

    async def delayed(data):
        entered.set()
        await go.wait()
        return httpx.Response(200, json={"result": "message", "message": data["message"]})

    lab.responses["/processer/process"] = delayed
    task = asyncio.create_task(lab.run("dry"))
    await asyncio.wait_for(entered.wait(), 5)
    if not initial:
        await lab.dry(True)
    await lab.dry(False)
    go.set()
    (item,) = await lab.items(await task)
    assert item["push_dry_run"] and item["deliveries"][0]["status"] == "dry_run" and not lab.sent()


async def test_restart_sending_vs_waiting(lab):
    _, p = await lab.setup(("getter", "pusher"))
    async with lab.state.sessions.begin() as db:
        run = FlowRun(
            nodes=await flows.plan(db, [UUID(p)], push_only=True),
            flow_name="test",
            kind="manual",
            status="running",
        )
        db.add(run)
        await db.flush()
        item = await flows.clone(db, run, None, message("interrupted"))
        await flows.clone(db, run, None, message("not-started"))
        db.add(
            PushDelivery(
                item_id=item.id,
                node_index=0,
                instance_id=UUID(p),
                instance_label="p",
                status="sending",
                call_id="c",
                attempts=1,
            )
        )
    await engine.execute(lab.state, run.id, recover=True)
    assert [s["message"]["source_id"] for s in lab.sent()] == ["not-started"]
    assert (await lab.finish(str(run.id)))["status"] == "uncertain"
    rows = await lab.items({"id": str(run.id)})
    assert {r["status"] for r in rows} == {"done", "uncertain"}


async def test_recovery_deadline(lab):
    await lab.setup()
    async with lab.state.sessions() as db:
        run = await flows.queue(db, UUID(lab.flow))
    lab.state.tokens.clear()
    lab.state.settings.recovery_wait_seconds = 0
    await engine.execute(lab.state, run.id, recover=True)
    assert (await lab.finish(str(run.id)))["status"] == "failed"


async def test_drain_retry_and_error_contract(lab):
    await lab.setup()
    await lab.run()

    async def draining(data):
        return httpx.Response(
            503, json={"code": "draining", "message": "restart", "retryable": False}
        )

    lab.responses["/getter/fetch"] = draining
    policy = (await lab.api("system/settings"))["policy"]
    policy["getter_fetch_retries"] = 1
    await lab.api("system/settings", {"policy": policy}, "PATCH")
    assert (await lab.run("x"))["status"] == "failed"
    assert len([1 for p, _ in lab.calls if p == "/getter/fetch"]) == 2
    async with lab.state.sessions() as db:
        assert not await db.scalar(select(SourceRecord))
    lab.responses.clear()
    await lab.run("x")
    assert len(lab.sent()) == 1


async def test_getter_shared_lock(lab):
    nodes = await lab.setup()
    b = await lab.make_flow(nodes)
    await lab.run()
    await lab.run(flow=b)
    a, b = await asyncio.gather(lab.run("x"), lab.run("x", flow=b))
    assert [p for p, _ in lab.calls if p.startswith("/getter/")][-4:] == [
        "/getter/list",
        "/getter/fetch",
    ] * 2
    assert a["status"] == b["status"] == "completed"


async def test_finished_runs_are_dropped_after_a_month(lab):
    await lab.setup(("getter", "pusher"))
    await lab.run()
    await lab.run("a")
    old = now() - timedelta(days=30, minutes=1)
    async with lab.state.sessions.begin() as db:
        (first, second) = await db.scalars(select(FlowRun).order_by(FlowRun.created_at))
        await db.execute(update(FlowItem).values(status="uncertain"))
        second.created_at = old
        stuck = FlowRun(id=uuid4(), flow_name="x", kind="manual", status="waiting", nodes=[])
        stuck.created_at = old
        db.add(stuck)
    await engine.cleanup(lab.state)
    async with lab.state.sessions() as db:
        assert set(await db.scalars(select(FlowRun.id))) == {first.id, stuck.id}
        for model in (FlowItem, NodeSnapshot, PushDelivery):
            assert not await db.scalar(select(func.count()).select_from(model))
        assert await db.scalar(select(func.count()).select_from(Message)) == 1
    await lab.run("a")
    assert len(lab.sent()) == 1
