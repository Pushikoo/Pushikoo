"""Build an import plan from a read-only last-pip SQLite snapshot."""

import json
import sqlite3
from collections import Counter
from contextlib import closing
from dataclasses import dataclass, field
from pathlib import Path
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pushikoo import models as m
from pushikoo.schemas import SystemPolicy

# v0 discovered roles via entry points; they were never persisted in SQLite.
ROLES = {
    "pushikoo-adapter-testgetter": "getter",
    "pushikoo-adapter-testprocesser": "processer",
    "pushikoo-adapter-testpusher": "pusher",
    "pushikoo-evative7cloud-aliyunsms-alert": "pusher",
    "pushikoo-getter-arkann": "getter",
    "pushikoo-getter-bilibili": "getter",
    "pushikoo-getter-endfieldann": "getter",
    "pushikoo-getter-gh": "getter",
    "pushikoo-getter-ncm": "getter",
    "pushikoo-getter-skland": "getter",
    "pushikoo-processer-re": "processer",
    "pushikoo-pusher-dingtalk": "pusher",
    "pushikoo-pusher-email": "pusher",
    "pushikoo-pusher-onebot": "pusher",
    "pushikoo-weibo-getter": "getter",
}
SKIP = {
    "message": "message history",
    "flowmessage": "read history",
    "file": "legacy files",
    "flowinstance": "execution history",
    "flownodeexecution": "execution history",
    "flowitem": "execution history",
    "warning": "alert history",
    "warningdelivery": "alert history",
    "pipindex": "pip removed",
}
# These pushers send a fixed emergency text whatever the notification says.
CRITICAL_ONLY = {"pushikoo-evative7cloud-aliyunsms-alert"}
# Insertion order respects foreign keys. Only these tables may be cleared by --force.
TABLES = (m.Plugin, m.Instance, m.Flow, m.FlowNode, m.GetterState, m.Cron, m.AlertRecipient)


class MigrationError(Exception):
    """Only fixed, non-sensitive diagnostics may reach the CLI."""


@dataclass(repr=False)
class Plan:
    rows: dict = field(default_factory=lambda: {table: [] for table in TABLES})
    settings: dict = field(default_factory=dict)
    counts: dict = field(default_factory=dict)
    setting_keys: dict = field(default_factory=dict)

    def count(self, name, imported, **skipped):
        self.counts[name] = {"import": imported, "skip": skipped}


def check_timezone(name: str | None) -> str:
    # 0.x scheduled crons and formatted times in the server's local zone. Never guess it.
    if not name:
        raise MigrationError(
            "Missing --timezone: give the IANA time zone of the 0.x server, e.g. Asia/Tokyo."
            " Check it on that server with `timedatectl` or `cat /etc/timezone`."
        )
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise MigrationError(
            "Unknown --timezone: expected an IANA name such as Asia/Tokyo."
            " Check it on the 0.x server with `timedatectl` or `cat /etc/timezone`."
        ) from None
    return name


def settings(plan: Plan, system: dict, timezone: str):
    # Older releases persisted policy keys that last-pip no longer models. Read the raw JSON.
    network = system.get("network", {})
    proxies = network.get("proxies", {})
    policy = system.get("policy", {}).copy()
    attempt = policy.pop("attempt", {}).copy()
    skipped = Counter()
    skipped["unsupported"] = len(system.keys() - {"network", "policy"}) + len(
        network.keys() - {"proxies"}
    )
    for key in ("skip_first", "perf_merged_details"):
        if key in policy:
            policy.pop(key)
            skipped[key] += 1
    if attempt.pop("getter_timeline", None) is not None:
        skipped["getter_timeline"] += 1

    def map_group(group, prefix, mapping):
        skipped["unsupported"] += len(group.keys() - mapping.keys())
        for key, target in mapping.items():
            if key not in group:
                continue
            if target in plan.settings:
                skipped[f"{prefix}.{key} superseded"] += 1
                continue
            plan.setting_keys[f"{prefix}.{key}"] = target
            plan.settings[target] = group[key]

    map_group(
        proxies,
        "network.proxies",
        {
            "http": "http_proxy",
            "https": "https_proxy",
            "no_proxy": "no_proxy",
            "http_proxy": "http_proxy",
            "https_proxy": "https_proxy",
        },
    )
    map_group(
        policy,
        "policy",
        {
            "article_max_ageday": "article_max_days",
            "article_max_days": "article_max_days",
            "refresh_when_start": "run_on_startup",
            "run_on_startup": "run_on_startup",
            "flow_run_timeout_seconds": "flow_timeout_seconds",
            "flow_node_stuck_warning_seconds": "flow_timeout_seconds",
            "warning_retry_max_hours": "warning_retry_max_hours",
            "getter_fetch_retries": "getter_fetch_retries",
        },
    )
    map_group(
        attempt,
        "policy.attempt",
        {
            "getter_detail": "getter_fetch_retries",
            "getter_details": "getter_fetch_retries",
        },
    )
    plan.count("system_keys", len(plan.setting_keys), **skipped)
    # Missing v0 keys use the same defaults as the PostgreSQL baseline.
    defaults = {
        "article_max_days": 180,
        "getter_fetch_retries": 3,
        "run_on_startup": False,
        "flow_timeout_seconds": 600,
        "warning_retry_max_hours": 24,
    }
    validated = SystemPolicy.model_validate(defaults | plan.settings, strict=True)
    for key in ("http_proxy", "https_proxy", "no_proxy"):
        if not isinstance(plan.settings.setdefault(key, ""), str):
            raise MigrationError("Invalid network.proxies")
    plan.settings.update(validated.model_dump(), timezone=timezone)
    plan.count("system_settings", 1)


def document(raw):
    value = json.loads(raw) if raw is not None else None
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise MigrationError("Expected a configuration object")
    return value


def read_plan(path: Path, timezone: str) -> Plan:
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("BEGIN")  # One snapshot, including committed WAL entries.
        return build_plan(db, timezone)


def build_plan(db: sqlite3.Connection, timezone: str) -> Plan:
    plan = Plan()
    rows = plan.rows
    configs = dict(db.execute("SELECT key, value FROM config"))
    settings(plan, document(configs.pop("system", None)), timezone)
    instances = {
        UUID(uid): (package, identifier)
        for uid, package, identifier in db.execute(
            "SELECT id, adapter_name, identifier FROM adapterinstance"
        )
    }
    packages = {package for package, _ in instances.values()}
    packages.update(key.partition(".")[0] for key in configs)
    # Only names, never message payloads. Old historical labels need not be package names.
    packages.update(
        name for (name,) in db.execute("SELECT DISTINCT getter_name FROM message") if name in ROLES
    )
    if not packages <= ROLES.keys():
        raise MigrationError("Unknown adapter package; check the v0 role map")
    plan.count("plugin_configs", len(packages & configs.keys()))
    for name in sorted(packages):
        rows[m.Plugin].append(
            dict(
                name=name,
                role=ROLES[name],
                status="unknown",
                config=document(configs.pop(name, None)),
                config_version=1,
            )
        )

    def role(uid):
        if uid not in instances:
            raise MigrationError("Missing instance referenced by flow or alert recipient")
        return ROLES[instances[uid][0]]

    used = set()
    flow_ids = set()
    for uid, name, raw in db.execute("SELECT id, name, nodes FROM flow"):
        flow = UUID(uid)
        data = json.loads(raw)
        if not isinstance(data, list):
            raise MigrationError("Expected a list of flow nodes")
        nodes = [UUID(node) for node in data]
        roles = [role(node) for node in nodes]
        if not roles or roles[0] != "getter" or "pusher" not in roles:
            raise MigrationError("Start with a getter and include at least one pusher")
        rows[m.Flow].append(dict(id=flow, name=name))
        flow_ids.add(flow)
        used.update(nodes)
        for index, node in enumerate(nodes):
            rows[m.FlowNode].append(dict(flow_id=flow, node_index=index, instance_id=node))
        for getter in dict.fromkeys(node for node in nodes if role(node) == "getter"):
            rows[m.GetterState].append(
                dict(flow_id=flow, getter_instance_id=getter, baseline_at=None)
            )

    for uid, flow, cron, enabled in db.execute("SELECT id, flow_id, cron, enabled FROM flowcron"):
        if (
            UUID(flow) not in flow_ids
            or len(cron.split()) not in (5, 6, 7)
            or enabled not in (0, 1)
        ):
            raise MigrationError("Invalid flowcron or missing flow")
        rows[m.Cron].append(
            dict(id=UUID(uid), flow_id=UUID(flow), expression=cron, enabled=bool(enabled))
        )
    for (uid,) in db.execute("SELECT adapter_instance_id FROM warningrecipient"):
        recipient = UUID(uid)
        if role(recipient) != "pusher":
            raise MigrationError("Alert recipient must be a pusher")
        used.add(recipient)
        quiet = instances[recipient][0] in CRITICAL_ONLY
        rows[m.AlertRecipient].append(
            dict(
                instance_id=recipient,
                min_severity="critical" if quiet else "normal",
                notify_resolved=not quiet,
            )
        )

    saved = idle = 0
    for uid, (package, identifier) in instances.items():
        key = f"{package}.{identifier}"
        if uid not in used:
            idle += key in configs
            configs.pop(key, None)
            continue
        saved += key in configs
        rows[m.Instance].append(
            dict(
                id=uid,
                plugin_name=package,
                identifier=identifier,
                config=document(configs.pop(key, None)),
                config_version=1,
            )
        )
    plan.count("instance_configs", saved, unused=idle, orphan=len(configs))
    for table, batch in rows.items():
        skipped = {"unused": len(instances) - len(used)} if table is m.Instance else {}
        plan.count(table.__tablename__, len(batch), **skipped)
    for table, reason in SKIP.items():
        total = db.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0]
        plan.count(table, 0, **{reason: total})
    return plan
