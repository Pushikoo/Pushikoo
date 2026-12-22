import asyncio
import json
import secrets
import sqlite3
import sys
from contextlib import closing
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from test_auth_and_api import client_for
from v0_export import ACTIVE, ARK, CRONS, DING, FLOWS, ORPHANS, PLUGINS, RECIPIENTS, SMS, WEIBO
from v0_export import export as export

from pushikoo import models as m
from pushikoo.runtime import trigger

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
async def target(migrated_database):
    engine = create_async_engine(migrated_database)
    try:
        async with AsyncSession(engine) as db:
            yield db
    finally:
        await engine.dispose()


async def cli(source, *args, error=False, timezone="Asia/Shanghai"):
    zone = ["--timezone", timezone] if timezone is not None else []
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-m",
        "scripts.migrate_v0",
        "--sqlite",
        source.sqlite,
        "--storage",
        source.storage,
        "--volumes-out",
        source.volumes,
        *zone,
        *args,
        cwd=ROOT,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await process.communicate()
    for marker in (b"private-", b"07000000000", b"12345", b"mygroups", b"Traceback"):
        assert marker not in stdout + stderr
    assert process.returncode == int(error), stderr.decode()
    if error:
        assert not stdout
        return stderr.decode()
    return json.loads(stdout) if stdout else None


async def test_reject_previous_schema_even_with_force(export, migrated_database):
    config = Config(str(ROOT / "alembic.ini"))
    await asyncio.to_thread(command.downgrade, config, "d7c773a529e6")
    assert "alembic upgrade head" in await cli(export, "--apply", "--force", error=True)
    assert not export.volumes.exists()


async def test_preview_and_import(export, target, migrated_database, tmp_path):
    before = export.sqlite.read_bytes()
    preview = await cli(export, "--database-url", migrated_database)
    assert preview["mode"] == "dry-run"
    assert not export.volumes.exists()
    for table in m.Base.metadata.tables.values():
        if table.name != "system_settings":
            assert not await target.scalar(sa.select(sa.exists().select_from(table)))
    assert (await target.get(m.SystemSettings, 1)).article_max_days == 180
    await target.rollback()

    path = tmp_path / "report.json"
    assert await cli(export, "--apply", "--report", path) is None
    report = path.read_text(encoding="utf-8")
    assert "private-" not in report and "07000000000" not in report
    assert json.loads(report) == {**preview, "mode": "apply"}
    counts = preview["objects"]
    assert counts["instances"] == {"import": 10, "skip": {"unused": 18}}
    assert counts["instance_configs"] == {"import": 8, "skip": {"unused": 18, "orphan": 7}}
    assert counts["plugin_configs"]["import"] == 5
    assert counts["weibo_pics"] == {"import": 0, "skip": {"cache": 1}}
    assert counts["system_keys"]["skip"]["skip_first"] == 1
    assert counts["system_keys"]["skip"]["perf_merged_details"] == 1
    assert counts["system_keys"]["skip"]["policy.attempt.getter_details superseded"] == 1
    for name in (
        "message",
        "file",
        "flowmessage",
        "flowinstance",
        "flownodeexecution",
        "flowitem",
        "warning",
        "warningdelivery",
        "pipindex",
    ):
        assert counts[name]["import"] == 0 and sum(counts[name]["skip"].values()) == 1
    assert export.sqlite.read_bytes() == before
    assert export.dest.read_bytes() == export.source.read_bytes()
    assert [p for p in export.volumes.rglob("*") if p.is_file()] == [export.dest]

    plugins = (await target.scalars(sa.select(m.Plugin))).all()
    assert {p.name for p in plugins} == {key.split(".")[0] for key in [*export.ids, *ORPHANS]}
    for p in plugins:
        assert p.config == PLUGINS.get(p.name, {})
        assert p.status == "unknown" and p.secret_paths == []
        assert all(
            x is None
            for x in (
                p.manifest,
                p.version,
                p.protocol_version,
                p.url,
                p.nonce,
                p.registered_at,
            )
        )
    assert {p.name for p in plugins if p.role == "getter"} == {
        "pushikoo-getter-arkann",
        "pushikoo-getter-endfieldann",
        WEIBO,
        "pushikoo-getter-ncm",
        "pushikoo-getter-gh",
        "pushikoo-getter-skland",
    }
    instances = (await target.scalars(sa.select(m.Instance))).all()
    assert {f"{i.plugin_name}.{i.identifier}": i.id for i in instances} == export.ids
    for i in instances:
        assert i.config == ACTIVE.get(f"{i.plugin_name}.{i.identifier}", {})
        assert not i.secret_paths
    assert {f.name: f.id for f in await target.scalars(sa.select(m.Flow))} == export.flows
    for name, chain in FLOWS.items():
        nodes = await target.scalars(
            sa.select(m.FlowNode)
            .where(m.FlowNode.flow_id == export.flows[name])
            .order_by(m.FlowNode.node_index)
        )
        assert [(n.node_index, n.instance_id) for n in nodes] == list(
            enumerate(export.ids[key] for key in chain)
        )
    assert {
        (c.flow_id, c.expression, c.enabled) for c in await target.scalars(sa.select(m.Cron))
    } == {(export.flows[name], cron, enabled) for name, cron, enabled in CRONS}
    assert {
        r.instance_id: (r.min_severity, r.notify_resolved)
        for r in await target.scalars(sa.select(m.AlertRecipient))
    } == {
        # The fixed SMS text must not go out for normal alerts or recoveries.
        export.ids[key]: ("critical", False) if key.startswith(SMS) else ("normal", True)
        for key in RECIPIENTS
    }
    assert {
        (g.flow_id, g.getter_instance_id, g.baseline_at)
        for g in await target.scalars(sa.select(m.GetterState))
    } == {
        (export.flows[name], export.ids[key], None)
        for name, chain in FLOWS.items()
        for key in chain[:-2]
    }
    settings = await target.get(m.SystemSettings, 1)
    assert (settings.http_proxy, settings.https_proxy, settings.no_proxy) == (
        "http://private-proxy",
        "https://private-proxy",
        "private-local",
    )
    assert settings.timezone == "Asia/Shanghai" and settings.run_on_startup
    # last-pip CronTrigger results from the inventory, at the same local wall time.
    start = datetime(2026, 12, 21, 6, 59, 1, tzinfo=ZoneInfo(settings.timezone))
    expected = {
        "59 */5 7-22 * * *": start.replace(hour=7, minute=0, second=59),
        "0,30 23,0-6 * * *": start.replace(hour=23, minute=0, second=0),
        "0 * * * *": start.replace(hour=7, minute=0, second=0),
    }
    for expression in await target.scalars(sa.select(m.Cron.expression)):
        schedule = trigger(expression, settings.timezone)
        assert schedule.get_next_fire_time(None, start) == expected[expression]
    assert settings.article_max_days == 42
    assert settings.getter_fetch_retries == 6
    assert settings.flow_timeout_seconds == 360 and settings.warning_retry_max_hours == 48
    for model in (
        m.Message,
        m.SourceRecord,
        m.File,
        m.FileBlob,
        m.FlowRun,
        m.FlowItem,
        m.NodeExecution,
        m.Alert,
        m.AlertDelivery,
    ):
        assert not await target.scalar(sa.select(sa.exists().select_from(model)))
    await target.rollback()
    assert "not empty" in await cli(export, "--apply", error=True)


@pytest.mark.parametrize("timezone", [None, "", "Mars/Olympus", "../UTC"])
async def test_timezone_is_required_and_validated(export, target, timezone):
    message = await cli(export, "--apply", error=True, timezone=timezone)
    assert "--timezone" in message and "timedatectl" in message
    assert "/etc/timezone" in message
    assert not export.volumes.exists()
    assert not await target.scalar(sa.select(sa.exists().select_from(m.Plugin)))
    assert (await target.get(m.SystemSettings, 1)).timezone == "Asia/Shanghai"


async def test_timezone_is_written_to_settings(export, target):
    await cli(export, "--apply", timezone="Asia/Tokyo")
    assert (await target.get(m.SystemSettings, 1)).timezone == "Asia/Tokyo"


async def test_first_registration_and_redaction(export, target, migrated_database, tmp_path):
    await cli(export, "--apply")
    # Host startup now runs real jobs. Keep the registration test isolated from dispatch.
    await target.execute(
        sa.update(m.SystemSettings).values(run_on_startup=False, push_dry_run=True)
    )
    await target.execute(sa.update(m.Cron).values(enabled=False))
    await target.commit()
    join, admin = secrets.token_urlsafe(), secrets.token_urlsafe()
    async with client_for(
        migrated_database,
        pushikoo_join_secret=join,
        secret_tokens=[admin],
        pushikoo_data_dir=tmp_path,
    ) as (client, _):
        client.headers["Authorization"] = "Bearer " + admin
        plugin = f"/api/v1/plugins/{DING}/config"
        instance = f"/api/v1/instances/{export.ids[DING + '.cloud']}/config"
        for url in (plugin, instance, plugin + "/schema"):
            result = await client.get(url)
            assert result.status_code == 409 and "private-" not in result.text
        secret = {"type": "string", "writeOnly": True}
        manifest = {
            "name": DING,
            "role": "pusher",
            "version": "1",
            "config_version": 1,
            "ui": False,
            "default_timeout_seconds": 60,
            "config_schema": {
                "type": "object",
                "properties": {
                    "oss": {
                        "type": "object",
                        "properties": {"access_key": secret, "secret_key": secret},
                    }
                },
            },
            "instance_config_schema": {
                "type": "object",
                "properties": {"webhook_url": secret, "secret": secret},
                "required": ["new_required_key"],
            },
        }
        result = await client.post(
            "/host/register",
            json={
                "join_secret": join,
                "protocol_version": "1.0.0",
                "nonce": "first",
                "url": "http://plugin:8000",
                "manifest": manifest,
            },
        )
        assert result.status_code == 200
        plugin_config = (await client.get(plugin)).json()
        assert plugin_config["data"] == {"oss": {"bucket": "private-bucket"}}
        assert plugin_config["set_secret_paths"] == ["oss.access_key", "oss.secret_key"]
        result = await client.get(instance)
        assert "private-" not in result.text and result.json()["data"] == {}
        assert result.json()["set_secret_paths"] == ["secret", "webhook_url"]
        row = await target.get(m.Instance, export.ids[DING + ".cloud"])
        assert row.needs_config_fix and row.config == ACTIVE[DING + ".cloud"]


async def test_force_scope_and_rollback(export, target):
    target.add(
        m.Alert(
            kind="fetch_failed",
            title="keep",
            message="keep",
            merge_key="test:keep",
        )
    )
    await target.execute(sa.update(m.SystemSettings).values(push_dry_run=True))
    await target.commit()
    assert "not empty" in await cli(export, error=True)
    await cli(export, "--apply", "--force")
    report = await cli(export, "--apply", "--force")
    assert report["clear"]["instances"] == 10
    assert await target.scalar(sa.select(m.Alert.title)) == "keep"
    assert (await target.get(m.SystemSettings, 1)).push_dry_run
    await target.execute(sa.update(m.Flow).values(name="original"))
    await target.commit()
    export.dest.write_bytes(b"previous")
    # PostgreSQL JSONB rejects NUL. This fails after --force has deleted rows.
    with closing(sqlite3.connect(export.sqlite)) as db, db:
        db.execute(
            "UPDATE config SET value=? WHERE key=?",
            (json.dumps({"token": "private-error\x00"}), ARK),
        )
    await cli(export, "--apply", "--force", error=True)
    assert set(await target.scalars(sa.select(m.Flow.name))) == {"original"}
    assert export.dest.read_bytes() == b"previous"
    target.add(
        m.SourceRecord(
            flow_id=export.flows["官号"], getter_instance_id=export.ids[ARK], source_id="keep"
        )
    )
    await target.commit()
    assert "source_records" in await cli(export, "--force", "--apply", error=True)
    assert await target.scalar(sa.select(m.SourceRecord.source_id)) == "keep"


async def test_shared_getter_missing_state_and_settings_guard(export, target):
    export.source.unlink()
    with closing(sqlite3.connect(export.sqlite)) as db, db:
        db.execute("DELETE FROM config WHERE key='system'")
        nodes = [str(export.ids[key]) for key in [ARK, *FLOWS["每个小时"]]]
        db.execute("UPDATE flow SET nodes=? WHERE name='每个小时'", (json.dumps(nodes),))
    await target.execute(sa.update(m.SystemSettings).values(timezone="UTC"))
    await target.commit()
    assert "not empty" in await cli(export, "--apply", error=True)
    report = await cli(export, "--apply", "--force")
    assert report["objects"]["weibo_state"]["skip"] == {"missing": 1}
    assert not export.volumes.exists()
    assert set(
        await target.scalars(
            sa.select(m.GetterState.flow_id).where(
                m.GetterState.getter_instance_id == export.ids[ARK],
                m.GetterState.baseline_at.is_(None),
            )
        )
    ) == set(export.flows.values())
    settings = await target.get(m.SystemSettings, 1)
    assert settings.timezone == "Asia/Shanghai" and settings.getter_fetch_retries == 3


async def test_import_interleaved_nodes_and_repeated_pusher(export, target):
    first, second, _, process, push = FLOWS["官号"]
    keys = [first, push, second, push, process]
    ids = [export.ids[k] for k in keys]
    with closing(sqlite3.connect(export.sqlite)) as db, db:
        db.execute("UPDATE flow SET nodes=? WHERE name='官号'", (json.dumps(list(map(str, ids))),))
    await cli(export, "--apply")
    flow_id = export.flows["官号"]
    nodes = await target.scalars(
        sa.select(m.FlowNode.instance_id)
        .where(m.FlowNode.flow_id == flow_id)
        .order_by(m.FlowNode.node_index)
    )
    assert list(nodes) == ids
    getters = await target.scalars(
        sa.select(m.GetterState.getter_instance_id).where(m.GetterState.flow_id == flow_id)
    )
    assert set(getters) == {ids[0], ids[2]}


async def test_commit_failure_restores_volume(export, target):
    # Fail *at COMMIT*, after publishing the file, not during an INSERT.
    await target.execute(
        sa.text(
            "ALTER TABLE crons ADD CONSTRAINT fail_at_commit FOREIGN KEY (id) "
            "REFERENCES flows(id) DEFERRABLE INITIALLY DEFERRED"
        )
    )
    await target.commit()
    export.dest.parent.mkdir(parents=True)
    export.dest.write_bytes(b"previous")
    assert "IntegrityError" in await cli(export, "--apply", "--force", error=True)
    assert export.dest.read_bytes() == b"previous"
    assert not await target.scalar(sa.select(sa.exists().select_from(m.Plugin)))
    assert (await target.get(m.SystemSettings, 1)).article_max_days == 180
