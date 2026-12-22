"""Real, isolated Compose acceptance test; no remote recipients or private fixtures."""

import json
import os
import secrets
import subprocess
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent
ADMIN = secrets.token_hex()
ENV = {
    **os.environ,
    "JOIN": secrets.token_hex(),
    "DB_PASS": secrets.token_hex(),
    "TOKENS": json.dumps([ADMIN]),
}
PROJECT = "pushikoo-e2e-" + secrets.token_hex(5)
COMPOSE_FILES = ["-f", "compose.yaml"]
if override := os.getenv("PUSHIKOO_E2E_COMPOSE_OVERRIDE"):
    COMPOSE_FILES.extend(("-f", override))


def compose(*args):
    return subprocess.run(
        ["docker", "compose", "-p", PROJECT, *COMPOSE_FILES, *args],
        env=ENV,
        cwd=ROOT,
        check=True,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf8",
        errors="replace",
    ).stdout.strip()


def wait(test, seconds=75):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            if value := test():
                return value
        except httpx.TransportError:
            pass
        time.sleep(0.5)
    raise TimeoutError(f"Condition timed out at line {test.__code__.co_firstlineno}")


def records():
    logs = compose("logs", "--no-color", "--no-log-prefix", "pusher")
    return [
        json.loads(line)
        for line in logs.splitlines()
        if line.startswith("{") and "testpush" in line
    ]


def exercise(client):
    def api(path, method="GET", data=None):
        r = client.request(method, "/api/v1/" + path, json=data)
        if r.is_error:
            raise RuntimeError((path, r.status_code, r.text[:300]))
        value = r.json() if r.content else None
        return value["items"] if isinstance(value, dict) and "items" in value else value

    def online():
        plugins = api("plugins")
        return len(plugins) == 3 and all(p["status"] == "online" for p in plugins) and plugins

    names = {p["role"]: p["name"] for p in wait(online)}
    nodes = [
        api("instances", "POST", {"plugin_name": names[role], "identifier": "demo"})["id"]
        for role in ("getter", "processer", "pusher")
    ]
    flow = api("flows", "POST", {"name": "e2e", "nodes": nodes})["id"]
    assert (
        client.get(f"/plugins/{names['getter']}/ui/protected").json()["message"]
        == "This is protected content."
    )
    print("PASS registration, instances, UI proxy", flush=True)

    def start(*ids):
        api(
            "plugins/" + names["getter"] + "/config", "PUT", {"get_list_option": {"ids": list(ids)}}
        )
        return api(f"flows/{flow}/execute", "POST", {})["id"]

    def finish(key):
        def check():
            run = api(f"flows/instances/{key}/detail")
            if run["status"] in ("waiting", "running"):
                return None
            assert run["status"] == "completed", run
            return run

        return wait(check)

    def items(key):
        return api("flows/items?run_id=" + key)

    assert finish(start("old"))["is_baseline"] and not records()
    key = start("old", "new", "new2", "gone")
    finish(key)
    assert api("messages")[0]["covers"] == ["new", "new2"]
    delivery = items(key)[0]["deliveries"][0]
    assert delivery["status"] == "sent"
    assert delivery["dry_run"] is False
    event = wait(lambda: records())[0]
    assert event["call_id"] == delivery["call_id"] and "B mock post" in event["markdown"]
    assert {r["mime"] for r in event["files"]} == {"image/png", "text/plain"}
    assert all(r["size"] > 0 for r in event["files"])
    assert all(
        r["id"] in event["markdown"] for r in event["files"] if r["mime"].startswith("image/")
    )
    assert "posts.txt" in event["markdown"]
    assert finish(start("drop"))["item_counts"] == {"dropped": 1}
    print(
        "PASS baseline, increment, covers, replace, drop, image and attachment receipts", flush=True
    )
    api("system/settings", "PATCH", {"push_dry_run": True})
    key = start("simulated")
    finish(key)
    delivery = items(key)[0]["deliveries"][0]
    assert (
        delivery["status"] == "dry_run"
        and delivery["dry_run"] is True
        and delivery["payload"]["source_id"] == "simulated"
        and delivery["call_id"] is None
        and delivery["attempts"] == 0
    )
    api("system/settings", "PATCH", {"push_dry_run": False})
    assert len(records()) == 1
    print("PASS dry run without pusher call", flush=True)
    # Stop the host with a persisted item waiting for processing, not merely between runs.
    compose("pause", "processer")
    try:
        key = start("resume")
        wait(lambda: items(key) and items(key)[0]["status"] == "pending", 15)
        compose("restart", "-t", "2", "host")
    finally:
        compose("unpause", "processer")
    # Docker may allocate a different ephemeral port on restart.
    client.base_url = "http://" + compose("port", "host", "8000")
    wait(online)
    finish(key)
    assert [r["source_id"] for r in wait(lambda: records() if len(records()) >= 2 else None)] == [
        "new",
        "resume",
    ]
    repeat = start("resume")
    finish(repeat)
    assert not items(repeat)
    print("PASS host restart, re-registration, resume and deduplication", flush=True)
    # Same instance on both sides of a processer: one receipt per position, not per UUID.
    getter, processer, pusher = nodes
    api("flows/" + flow, "PUT", {"nodes": [getter, pusher, processer, pusher]})
    key = start("interleaved")
    finish(key)
    deliveries = items(key)[0]["deliveries"]
    assert [d["node_index"] for d in deliveries] == [1, 3]
    pair = [r for r in records() if r["source_id"] == "interleaved"]
    assert [r["call_id"] for r in pair] == [d["call_id"] for d in deliveries]
    assert "A mock post" in pair[0]["markdown"] and "B mock post" in pair[1]["markdown"]
    print("PASS interleaved processer and repeated pusher snapshots", flush=True)
    compose("stop", "getter")
    wait(lambda: any(p["role"] == "getter" and p["status"] == "offline" for p in api("plugins")))
    assert any(a["kind"] == "plugin_offline" for a in api("alerts"))
    print("PASS offline and alert", flush=True)


def main():
    try:
        compose("up", "-d", "--build")
        base = "http://" + compose("port", "host", "8000")
        with httpx.Client(
            base_url=base, headers={"Authorization": "Bearer " + ADMIN}, trust_env=False, timeout=10
        ) as client:
            exercise(client)
    except Exception:
        logs = compose(
            "logs", "--no-color", "--tail", "35", "host", "getter", "pusher", "processer"
        )
        for value in (ADMIN, ENV["JOIN"], ENV["DB_PASS"]):
            logs = logs.replace(value, "<redacted>")
        print(logs, flush=True)
        raise
    finally:
        compose("down", "--volumes", "--remove-orphans", "-t", "2", "--rmi", "local")


if __name__ == "__main__":
    main()
