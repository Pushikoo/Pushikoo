"""Only outbound plugin protocol transport; no ambient credentials or redirects."""

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
from pushikoo_sdk import models as wire
from pydantic import TypeAdapter
from sqlalchemy import select, update

from .files import describe
from .markdown import file_ids
from .models import Instance, Plugin, SystemSettings

log = logging.getLogger(__name__)


def now():
    return datetime.now(UTC)


class Fault(Exception):
    def __init__(
        self,
        message,
        code="node_failed",
        retryable=False,
        action_url=None,
        uncertain=False,
        migration_pending=False,
        from_plugin=False,
    ):
        super().__init__(message)
        self.code = code
        self.retryable = retryable
        self.action_url = action_url
        self.uncertain = uncertain
        self.migration_pending = migration_pending
        self.from_plugin = from_plugin

    @property
    def stored_code(self):
        """The code persisted with a failure; a pending migration is not a broken config."""
        return "migration_pending" if self.migration_pending else self.code

    @classmethod
    def error(cls, error, *, pushing=False):
        uncertain = pushing and error.code == "push_uncertain"
        return cls(
            error.message,
            error.code,
            error.retryable and not uncertain,
            error.action_url,
            uncertain=uncertain,
            from_plugin=True,
        )

    @property
    def replayable(self):
        # Persist the decision before losing the origin of an open-set plugin code.
        return not self.uncertain and (self.retryable or temporary(self))


def temporary(fault):
    return not fault.from_plugin and fault.stored_code in (
        "plugin_offline",
        "plugin_unreachable",
        "draining",
        "migration_pending",
    )


def online(state, plugin):
    token = state.tokens.get(plugin.name)
    return bool(
        token
        and plugin.status == "online"
        and plugin.manifest
        and digest(token) == plugin.session_token_hash
    )


async def invalidate(state, name, token):
    if state.tokens.get(name) != token:
        return
    state.tokens.pop(name, None)
    async with state.sessions.begin() as db:
        await db.execute(
            update(Plugin)
            .where(Plugin.name == name, Plugin.session_token_hash == digest(token))
            .values(status="unknown", session_token_hash=None, in_flight_calls=[])
        )


def digest(token):
    from hashlib import sha256

    return sha256(token.encode()).hexdigest()


async def prepare(state, iid, operation, *, message=None, ids=None, call_id=None):
    async with state.sessions() as db:
        row = (
            await db.execute(select(Instance, Plugin).join(Plugin).where(Instance.id == iid))
        ).one_or_none()
        if not row:
            raise Fault("Instance no longer exists")
        instance, plugin = row
        if not online(state, plugin):
            raise Fault("Plugin unavailable", "plugin_offline")
        token = state.tokens[plugin.name]
        if plugin.migration_pending or instance.migration_pending:
            raise Fault(
                "Configuration migration pending",
                "config_invalid",
                retryable=True,
                migration_pending=True,
            )
        if plugin.needs_config_fix or instance.needs_config_fix:
            raise Fault("Configuration needs repair", "config_invalid")
        if not operation.startswith("/" + plugin.role + "/"):
            raise Fault("Role mismatch")
        policy = await db.get(SystemSettings, 1)
        timeout = plugin.manifest["default_timeout_seconds"]
        proxy = {k: v for k, v in [("http", policy.http_proxy), ("https", policy.https_proxy)] if v}
        ui = (
            f"{policy.public_base_url.rstrip('/')}/plugins/{plugin.name}/ui/"
            if policy.public_base_url and plugin.manifest.get("ui")
            else None
        )
        context = {
            "call_id": call_id or str(uuid4()),
            "deadline": (now() + timedelta(seconds=timeout)).isoformat(),
            "instance_id": str(iid),
            "config": plugin.config,
            "instance_config": instance.config,
            "proxy": proxy or None,
            "public_ui_url": ui,
            "timezone": policy.timezone,
        }
        payload = {"context": context}
        if ids is not None:
            payload["ids"] = ids
        if message is not None:
            payload["message"] = message
            context["files"] = await describe(state, db, file_ids(message["body"]), policy)
        return plugin.name, plugin.url + operation, token, payload, timeout


def validate(operation, data, ids):
    if operation == "/getter/list":
        return TypeAdapter(wire.Ids).validate_python(data)
    if operation == "/getter/fetch":
        if not all("status" in r for r in data["results"]):
            raise ValueError
        response = wire.FetchResponse.model_validate(data)
        pending = set(ids)
        for result in response.results:
            if isinstance(result, wire.Fetched):
                if result.message.source_id != result.id or result.id not in result.covers:
                    raise ValueError
                covered = result.covers
            else:
                covered = [result.id]
            for key in covered:
                pending.remove(key)
        if pending:
            raise ValueError
        return response.results
    if "result" not in data:  # the SDK models default this discriminator
        raise ValueError
    if operation == "/processer/process":
        return TypeAdapter(wire.ProcessResponse).validate_python(data)
    wire.Pushed.model_validate(data)
    return None


async def send(state, operation, prepared):
    try:
        return await exchange(state, operation, prepared)
    except Fault as exc:
        # The plugin logs the same call_id. The message itself is kept with the run.
        log.warning(
            "Call failed plugin=%s operation=%s call_id=%s code=%s cause=%s",
            prepared[0],
            operation,
            prepared[3]["context"]["call_id"],
            exc.code,
            type(exc.__cause__).__name__ if exc.__cause__ else "-",
        )
        raise


async def exchange(state, operation, prepared):
    name, url, token, payload, timeout = prepared
    key = payload["context"]["call_id"]
    if state.tokens.get(name) != token:
        raise Fault("Registration changed", "plugin_offline")
    pushing = operation == "/pusher/push"
    state.starts[key] = now().isoformat()
    state.calls[key] = (name, set(payload["context"].get("files", {})))
    try:
        async with asyncio.timeout(timeout):
            response = await state.http.post(
                url, json=payload, headers={"Authorization": "Bearer " + token}, timeout=timeout
            )
        if response.status_code == 401:
            await invalidate(state, name, token)
            raise Fault("Plugin session expired", "plugin_offline")
        if response.status_code != 200:
            error = wire.Error.model_validate_json(response.content)
            if response.status_code == 503 and error.code == "draining":
                raise Fault("Plugin restarting", "draining", True)
            raise Fault.error(error, pushing=pushing)
        return validate(operation, response.json(), payload.get("ids"))
    except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
        # No connection, so the plugin cannot have received the request.
        raise Fault("Plugin unreachable", "plugin_unreachable", retryable=True) from exc
    except (httpx.TimeoutException, TimeoutError) as exc:
        raise Fault("Plugin timed out", uncertain=pushing) from exc
    except (httpx.HTTPError, KeyError, TypeError, ValueError) as exc:
        raise Fault("Invalid or unavailable plugin response", uncertain=pushing) from exc
    finally:
        state.calls.pop(key, None)
        state.starts.pop(key, None)


async def migrate_config(state, name, url, token, timeout_seconds, *, scope, from_version, config):
    """Call the context-free migration endpoint without logging its secret document."""
    if state.tokens.get(name) != token:
        raise Fault("Registration changed", "plugin_offline", retryable=True)
    try:
        async with asyncio.timeout(timeout_seconds):
            response = await state.http.post(
                url + "/config/migrate",
                json={"scope": scope, "from_version": from_version, "config": config},
                headers={"Authorization": "Bearer " + token},
                timeout=timeout_seconds,
            )
        if response.status_code == 401:
            raise Fault("Plugin session is not ready", "plugin_offline", retryable=True)
        if response.status_code != 200:
            try:
                error = wire.Error.model_validate_json(response.content)
            except ValueError:
                raise Fault("Invalid plugin migration response") from None
            raise Fault.error(error)
        data = response.json()
        if not isinstance(data, dict) or not isinstance(data.get("config"), dict):
            raise Fault("Invalid plugin migration response")
        return data["config"]
    except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
        raise Fault("Plugin unreachable", "plugin_offline", retryable=True) from exc
    except (httpx.TimeoutException, TimeoutError) as exc:
        raise Fault("Plugin migration timed out", retryable=True) from exc
    except (httpx.HTTPError, KeyError, TypeError, ValueError) as exc:
        raise Fault("Invalid or unavailable plugin migration response") from exc


async def call(state, iid, operation, delays=(), **kwargs):
    for attempt in range(len(delays) + 1):
        prepared = await prepare(state, iid, operation, **kwargs)
        try:
            return await send(state, operation, prepared), prepared[3]["context"]["call_id"]
        except Fault as exc:
            if not exc.retryable or exc.code == "action_required" or attempt == len(delays):
                raise
            await asyncio.sleep(delays[attempt])
