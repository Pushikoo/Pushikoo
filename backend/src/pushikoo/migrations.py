"""Versioned configuration migration without exposing configuration values."""

import logging
from copy import deepcopy

from sqlalchemy import select

from . import alerts, rpc
from .configuration import document_errors, validate_config
from .models import Instance, Plugin

log = logging.getLogger(__name__)


def _reason(target: int, outcome: str) -> str:
    return f"Configuration migration to version {target} {outcome}"


def stage(row, schema, target: int) -> bool:
    """Mark upgrades pending; validate same-version and downgrade registrations."""
    if row.config_version < target:
        terminal = {
            _reason(target, "failed"),
            _reason(target, "returned an invalid result"),
        }
        if row.needs_config_fix and set(row.config_errors or []) & terminal:
            row.migration_pending = False
            return True
        row.migration_pending = True
        row.needs_config_fix = False
        row.config_errors = []
        return False
    row.migration_pending = False
    validate_config(row, schema)
    return row.needs_config_fix


async def _snapshot(state, name, token, scope, instance_id, target):
    async with state.sessions.begin() as db:
        plugin = await db.get(Plugin, name, with_for_update=True)
        row = (
            plugin
            if scope == "plugin"
            else await db.get(Instance, instance_id, with_for_update=True)
        )
        if (
            not plugin
            or not row
            or state.tokens.get(name) != token
            or plugin.session_token_hash != rpc.digest(token)
            or not plugin.manifest
            or plugin.manifest["config_version"] != target
            or not row.migration_pending
            or row.config_version >= target
        ):
            return None
        return (
            row.config_version,
            deepcopy(row.config),
            plugin.url,
            plugin.manifest["default_timeout_seconds"],
        )


async def _record_failure(state, name, token, scope, instance_id, target, retryable, invalid=False):
    outcome = (
        "returned an invalid result" if invalid else ("will be retried" if retryable else "failed")
    )
    reason = _reason(target, outcome)
    async with state.sessions.begin() as db:
        plugin = await db.get(Plugin, name, with_for_update=True)
        row = (
            plugin
            if scope == "plugin"
            else await db.get(Instance, instance_id, with_for_update=True)
        )
        if (
            not plugin
            or not row
            or state.tokens.get(name) != token
            or plugin.session_token_hash != rpc.digest(token)
            or not plugin.manifest
            or plugin.manifest["config_version"] != target
            or row.config_version >= target
        ):
            return
        row.migration_pending = retryable
        row.needs_config_fix = not retryable
        row.config_errors = [reason]
        await alerts.issue(
            db,
            "config_invalid",
            "Configuration migration pending" if retryable else "Configuration needs repair",
            plugin=name,
            iid=instance_id,
        )
    log.warning(
        "Configuration migration %s for plugin=%s scope=%s instance=%s",
        "deferred" if retryable else "failed",
        name,
        scope,
        instance_id or "-",
    )


async def _migrate_one(state, name, token, scope, instance_id, target, schema):
    snapshot = await _snapshot(state, name, token, scope, instance_id, target)
    if snapshot is None:
        return
    from_version, config, url, timeout = snapshot
    try:
        migrated = await rpc.migrate_config(
            state,
            name,
            url,
            token,
            timeout,
            scope=scope,
            from_version=from_version,
            config=config,
        )
    except rpc.Fault as exc:
        await _record_failure(state, name, token, scope, instance_id, target, exc.retryable)
        return
    if document_errors(migrated, schema):
        await _record_failure(state, name, token, scope, instance_id, target, False, invalid=True)
        return
    async with state.sessions.begin() as db:
        plugin = await db.get(Plugin, name, with_for_update=True)
        row = (
            plugin
            if scope == "plugin"
            else await db.get(Instance, instance_id, with_for_update=True)
        )
        if (
            not plugin
            or not row
            or state.tokens.get(name) != token
            or plugin.session_token_hash != rpc.digest(token)
            or not plugin.manifest
            or plugin.manifest["config_version"] != target
            or row.config_version != from_version
            or not row.migration_pending
        ):
            return
        row.config = migrated
        row.config_version = target
        row.migration_pending = False
        validate_config(row, schema)
    log.info(
        "Configuration migrated for plugin=%s scope=%s instance=%s version=%s",
        name,
        scope,
        instance_id or "-",
        target,
    )


async def run(state, name: str, token: str):
    """Migrate every pending scope for the session created by one registration."""
    async with state.migration_locks[name]:
        async with state.sessions() as db:
            plugin = await db.get(Plugin, name)
            if (
                not plugin
                or not plugin.manifest
                or state.tokens.get(name) != token
                or plugin.session_token_hash != rpc.digest(token)
            ):
                return
            target = plugin.manifest["config_version"]
            plugin_schema = plugin.manifest["config_schema"]
            instance_schema = plugin.manifest["instance_config_schema"]
            ids = list(
                await db.scalars(
                    select(Instance.id)
                    .where(Instance.plugin_name == name, Instance.migration_pending.is_(True))
                    .order_by(Instance.id)
                )
            )
        await _migrate_one(state, name, token, "plugin", None, target, plugin_schema)
        for instance_id in ids:
            await _migrate_one(
                state,
                name,
                token,
                "instance",
                instance_id,
                target,
                instance_schema,
            )
