"""Positional pipeline semantics against a disposable Postgres and mock plugin transport."""

from uuid import UUID

import httpx
import pytest
from lab import fetched, message
from sqlalchemy import select

from pushikoo import engine, flows
from pushikoo.models import FlowRun, PushDelivery, SourceRecord
from pushikoo.rpc import now


@pytest.fixture(params=[False, True], ids=["push", "dry"])
async def dry(lab, request):
    if request.param:
        await lab.dry(True)
    yield request.param
    if request.param:
        assert not lab.sent()


def deliveries(item, dry):
    for d in item["deliveries"]:
        assert d["status"] == ("dry_run" if dry else "sent")
        assert d["attempts"] == (0 if dry else 1)
        assert d["call_id"]
        assert d["dry_run"] is dry
        assert d["preview"]
    return [
        (d["node_index"], d["instance_id"], d["payload"]["body"].strip())
        for d in item["deliveries"]
    ]


def sent(lab):
    return [(d["context"]["instance_id"], d["message"]["body"].strip()) for d in lab.sent()]


async def reject(data):
    return httpx.Response(400, json={"code": "denied", "message": "rejected", "retryable": False})


async def drop(data):
    return httpx.Response(200, json={"result": "drop", "reason": "filtered"})


async def author(data):
    return httpx.Response(
        200, json={"results": [fetched(data["ids"], data["context"]["instance_id"])]}
    )


async def test_pusher_snapshots_before_and_after_processing(lab, dry):
    _, first, _, last = await lab.setup(("getter", "pusher", "processer", "pusher"))
    await lab.run("baseline")
    (item,) = await lab.items(await lab.run("new"))
    assert deliveries(item, dry) == [(1, first, "new article"), (3, last, "new article\nprocessed")]
    assert [s["node_index"] for s in item["snapshots"]] == [0, 1, 2, 3]
    if not dry:
        assert sent(lab) == [(first, "new article"), (last, "new article\nprocessed")]


async def test_repeated_getter_keeps_one_baseline_and_read_scope(lab, dry):
    g, p = await lab.setup(("getter", "pusher"))
    await lab.api("flows/" + lab.flow, {"nodes": [g, p, g, p]}, "PUT")
    assert not await lab.items(await lab.run("old"))
    (item,) = await lab.items(await lab.run("old", "new"))
    assert deliveries(item, dry) == [(1, p, "new article"), (3, p, "new article")]
    assert not await lab.items(await lab.run("new"))
    assert (await lab.api("flows/" + lab.flow))["baseline_completed_getter_ids"] == [g]


async def test_middle_getter_only_reaches_later_targets(lab, dry):
    a, first, b, last = await lab.setup(("getter", "pusher", "getter", "pusher"))
    lab.responses["/getter/fetch"] = author
    await lab.run()
    run = await lab.run("same-id")
    items = {item["snapshots"][0]["node_index"]: item for item in await lab.items(run)}
    assert deliveries(items[0], dry) == [(1, first, a), (3, last, a)]
    assert deliveries(items[2], dry) == [(3, last, b)]
    assert [s["node_index"] for s in items[2]["snapshots"]] == [2, 3]
    if not dry:
        assert sent(lab) == [(first, a), (last, a), (last, b)]
    await lab.make_flow([a, last])
    assert [f["id"] for f in await lab.api("flows?getter_instance_id=" + b)] == [lab.flow]
    assert not await lab.api("flows?getter_instance_id=" + first)


async def test_drop_after_delivery_stops_only_that_item(lab, dry):
    _, first, _, _, last = await lab.setup(("getter", "pusher", "processer", "getter", "pusher"))
    lab.responses["/processer/process"] = drop
    await lab.run()
    run = await lab.run("x")
    assert run["item_counts"] == {"done": 1, "dropped": 1}
    items = {item["status"]: item for item in await lab.items(run)}
    assert deliveries(items["dropped"], dry) == [(1, first, "new article")]
    assert items["dropped"]["snapshots"][-1]["reason"] == "filtered"
    assert deliveries(items["done"], dry) == [(4, last, "new article")]
    if not dry:
        assert sent(lab) == [(first, "new article"), (last, "new article")]


async def test_inserting_getter_baselines_only_new_instance(lab, dry):
    a, first, last = await lab.setup(("getter", "pusher", "pusher"))
    b = await lab.instance("getter", "added")
    lab.responses["/getter/fetch"] = author
    await lab.run("old")
    await lab.api("flows/" + lab.flow, {"nodes": [a, first, b, last]}, "PUT")
    mixed = await lab.run("new")
    assert [n["status"] for n in mixed["node_executions"] if n["role"] == "getter"] == [
        "success",
        "baseline",
    ]
    (item,) = await lab.items(mixed)
    assert deliveries(item, dry) == [(1, first, a), (3, last, a)]
    assert not await lab.items(await lab.run("new"))
    assert len(await lab.items(await lab.run("new", "next"))) == 2
    assert not await lab.items(await lab.run("next"))
    async with lab.state.sessions() as db:
        records = await db.scalars(select(SourceRecord).where(SourceRecord.source_id == "new"))
        assert {str(r.getter_instance_id): r.reason for r in records} == {
            a: "message",
            b: "baseline",
        }
    if not dry:
        assert len(lab.sent()) == 5


@pytest.mark.parametrize("dry_retry", [False, True])
async def test_retry_second_pusher_does_not_replay_first_or_processer(lab, dry_retry):
    _, first, _, last = await lab.setup(("getter", "pusher", "processer", "pusher"))
    await lab.run()

    async def fail_second(data):
        if data["context"]["instance_id"] == last:
            return await reject(data)
        return httpx.Response(
            200,
            json={
                "result": "ok",
                "preview": [{"type": "text", "text": data["message"]["body"]}],
            },
        )

    lab.responses["/pusher/push"] = fail_second
    (failed,) = await lab.items(await lab.run("x"))
    assert failed["status"] == "failed" and failed["deliveries"][0]["instance_id"] == first
    lab.calls.clear()
    lab.responses.clear()
    if dry_retry:
        await lab.dry(True)
    retry = await lab.api("flows/items/" + failed["id"] + "/retry", {})
    run = await lab.finish(retry["id"])
    (item,) = await lab.items(run)
    assert run["status"] == "completed"
    assert deliveries(item, dry_retry) == [(3, last, "new article\nprocessed")]
    assert [p for p, _ in lab.calls] == ["/pusher/push"]


async def test_same_pusher_twice_is_two_deliveries(lab, dry):
    a, r, p = await lab.setup()
    await lab.api("flows/" + lab.flow, {"nodes": [a, p, r, p]}, "PUT")
    await lab.run()
    (item,) = await lab.items(await lab.run("new", include=[a, p, r]))
    assert deliveries(item, dry) == [(1, p, "new article"), (3, p, "new article\nprocessed")]
    assert len({d["id"] for d in item["deliveries"]}) == 2
    if not dry:
        assert sent(lab) == [(p, "new article"), (p, "new article\nprocessed")]
    await lab.api(
        "flows/items/manual-send", {"item_ids": [item["id"]], "pusher_ids": [p, p]}, expect=422
    )


async def test_validate_free_chain_and_allow_trailing_nodes(lab, dry):
    a, r, p = await lab.setup()
    b = await lab.instance("getter", "trailing")
    for nodes in ([r, p], [p, a, p], [a, r]):
        await lab.api("flows", {"nodes": nodes}, expect=422)
        await lab.api("flows/" + lab.flow, {"nodes": nodes}, "PUT", 422)
    chain = [a, p, r, b]
    saved = await lab.api("flows/" + lab.flow, {"nodes": chain}, "PUT")
    assert saved["nodes"] == chain and "warning" not in saved
    await lab.make_flow([a, p, r])
    await lab.api("flows/" + lab.flow + "/execute", {"include_nodes": [p, b]}, expect=422)
    await lab.run()
    items = await lab.items(await lab.run("one"))
    assert sorted(len(i["deliveries"]) for i in items) == [0, 1]
    assert all(i["status"] == "done" and i["current_node_id"] is None for i in items)
    assert any(i["snapshots"][-1]["role"] == "processer" for i in items)
    if not dry:
        assert sent(lab) == [(p, "new article")]


async def test_failed_processer_after_success_retries_without_polling_middle_getter(lab, dry):
    a, first, _, b, last = await lab.setup(("getter", "pusher", "processer", "getter", "pusher"))
    await lab.run()
    lab.responses["/processer/process"] = reject
    lab.responses["/getter/fetch"] = author
    run = await lab.run("x")
    (failed,) = [i for i in await lab.items(run) if i["status"] == "failed"]
    assert deliveries(failed, dry) == [(1, first, a)]
    lab.responses.clear()
    lab.calls.clear()
    child = await lab.api("flows/items/" + failed["id"] + "/retry", {})
    (result,) = await lab.items(await lab.finish(child["id"]))
    assert result["status"] == "done" and deliveries(result, dry) == [(4, last, a + "\nprocessed")]
    assert [p for p, _ in lab.calls] == ["/processer/process", "/pusher/push"]


async def test_replay_each_failed_position_with_its_own_payload(lab):
    a, r, p = await lab.setup()
    await lab.api("flows/" + lab.flow, {"nodes": [a, p, r, p]}, "PUT")
    await lab.run()
    lab.responses["/pusher/push"] = reject
    (failed,) = await lab.items(await lab.run("x"))
    lab.calls.clear()
    lab.responses.clear()
    child = await lab.api("flows/items/" + failed["id"] + "/retry", {})
    (result,) = await lab.items(await lab.finish(child["id"]))
    assert sent(lab) == [(p, "new article"), (p, "new article\nprocessed")]
    assert deliveries(result, False) == [(1, p, "new article"), (3, p, "new article\nprocessed")]
    assert [s["body"].strip() for s in result["snapshots"]] == [
        "new article",
        "new article\nprocessed",
    ]


async def test_earlier_delivery_and_later_processer_both_fail(lab):
    _, p1, _, p2 = await lab.setup(("getter", "pusher", "processer", "pusher"))
    await lab.run()
    lab.responses.update({"/pusher/push": reject, "/processer/process": reject})
    (failed,) = await lab.items(await lab.run("both"))
    assert failed["status"] == "failed" and len(failed["deliveries"]) == 1
    lab.responses.clear()
    lab.calls.clear()
    retry = await lab.api("flows/items/" + failed["id"] + "/retry", {})
    (item,) = await lab.items(await lab.finish(retry["id"]))
    assert item["status"] == "done"
    assert sent(lab) == [(p1, "new article"), (p2, "new article\nprocessed")]
    assert [s["node_index"] for s in item["snapshots"]] == [1, 2, 3]


async def test_middle_getter_failure_does_not_swallow_earlier_items(lab, dry):
    _, p1, b, p2 = await lab.setup(("getter", "pusher", "getter", "pusher"))
    await lab.run()

    async def fail_middle(data):
        if data["context"]["instance_id"] == b:
            return await reject(data)
        return httpx.Response(200, json=lab.ids)

    lab.responses["/getter/list"] = fail_middle
    run = await lab.run("ok")
    (item,) = await lab.items(run)
    assert run["status"] == "failed" and item["status"] == "done"
    assert deliveries(item, dry) == [(1, p1, "new article"), (3, p2, "new article")]


async def test_recover_waits_for_nodes_after_middle_getter(lab):
    a, p1, b, p2 = await lab.setup(("getter", "pusher", "getter", "pusher"))
    await lab.run()
    async with lab.state.sessions.begin() as db:
        run = FlowRun(
            nodes=await flows.plan(db, [UUID(i) for i in (a, p1, b, p2)]),
            flow_id=UUID(lab.flow),
            flow_name="middle",
            kind="scheduled",
            status="running",
            cursor=2,
        )
        db.add(run)
        await db.flush()
    lab.ids = ["late"]
    lab.state.tokens.pop("pusher")
    lab.state.settings.recovery_wait_seconds = 0
    lab.calls.clear()
    await engine.execute(lab.state, run.id, recover=True)
    assert (await lab.finish(str(run.id)))["status"] == "failed"
    assert not lab.calls


async def test_mid_chain_timeout_survives_later_drop(lab):
    a, p, r, last = await lab.setup(("getter", "pusher", "processer", "pusher"))
    await lab.run()

    async def timeout(data):
        raise httpx.ReadTimeout("no receipt")

    lab.responses.update({"/pusher/push": timeout, "/processer/process": drop})
    run = await lab.run("one")
    (item,) = await lab.items(run)
    assert run["status"] == item["status"] == "uncertain"
    assert item["snapshots"][-1]["status"] == "dropped" and len(lab.sent()) == 1
    lab.responses.clear()
    lab.calls.clear()
    resend = await lab.api("flows/items/" + item["id"] + "/resend", {})
    await lab.finish(resend["run_id"])
    assert sent(lab) == [(p, "new article")]


async def test_recover_inflight_before_processer_and_same_target(lab):
    a, r, p = await lab.setup()
    async with lab.state.sessions.begin() as db:
        nodes = await flows.plan(db, [UUID(k) for k in [a, p, r, p]])
        run = FlowRun(
            nodes=nodes,
            flow_id=UUID(lab.flow),
            flow_name="resume",
            kind="scheduled",
            status="running",
            cursor=1,
        )
        db.add(run)
        await db.flush()
        item = await flows.clone(db, run, None, message(body="new article\n"))
        item.cursor = 1
        db.add(
            PushDelivery(
                item_id=item.id,
                node_index=1,
                instance_id=UUID(p),
                instance_label="first",
                status="sending",
                started_at=now(),
                payload=item.payload,
                attempts=1,
            )
        )
    await engine.execute(lab.state, run.id, recover=True)
    (result,) = await lab.items({"id": str(run.id)})
    assert result["status"] == "uncertain"
    assert [(d["node_index"], d["status"]) for d in result["deliveries"]] == [
        (1, "uncertain"),
        (3, "sent"),
    ]
    assert sent(lab) == [(p, "new article\nprocessed")]
    lab.calls.clear()
    child = await lab.api("flows/items/" + result["id"] + "/resend", {})
    await lab.finish(child["run_id"])
    assert sent(lab) == [(p, "new article")]
