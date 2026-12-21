from copy import deepcopy
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from jsonschema import Draft202012Validator, FormatChecker
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .auth import protected
from .database import session
from .models import Instance, Plugin
from .schemas import (
    ErrorOut,
    InstanceCreate,
    InstanceOut,
    PluginConfigInput,
    PluginInfo,
    SecretAwareConfig,
)

plugins = APIRouter(prefix="/plugins", tags=["plugins"], responses={501: {"model": ErrorOut}})
instances = APIRouter(prefix="/instances", tags=["instances"], responses={501: {"model": ErrorOut}})


def instance_out(row: Instance, plugin: Plugin) -> InstanceOut:
    return InstanceOut(
        id=row.id,
        plugin_name=plugin.name,
        plugin_role=plugin.role,
        identifier=row.identifier,
        needs_config_fix=row.needs_config_fix,
        config_errors=row.config_errors,
        has_ui=bool(plugin.manifest.get("ui")),
        ui_url=None,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def choose(schema, value):
    """Select a discriminated branch before applying writeOnly semantics."""
    for branch in schema.get("anyOf", schema.get("oneOf", [])):
        properties = branch.get("properties", {})
        if any(
            "const" in item and value.get(key) == item["const"] for key, item in properties.items()
        ):
            return branch
    return schema


def merge_config(old, incoming, schema):
    schema = choose(schema, incoming) if isinstance(incoming, dict) else schema
    if schema.get("writeOnly"):
        if incoming is None:
            return None
        return incoming if incoming is not None else old
    props = schema.get("properties", {})
    additional = schema.get("additionalProperties")
    if isinstance(incoming, dict) and (
        props or additional is not None or schema.get("type") == "object"
    ):
        result = {}
        previous = old if isinstance(old, dict) else {}
        for name, child in props.items():
            if name in incoming:
                value = merge_config(previous.get(name), incoming[name], child)
                if value is not None:
                    result[name] = value
            else:
                if child.get("writeOnly") and name in previous:
                    result[name] = deepcopy(previous[name])
                elif child.get("type") == "object" and name in previous:
                    value = merge_config(previous[name], {}, child)
                    if value:
                        result[name] = value
        # Dynamic maps keep only explicitly submitted entries; deleting a key also deletes its secret.
        for name, value in incoming.items():
            if name in props:
                continue
            if isinstance(additional, dict):
                merged = merge_config(previous.get(name), value, additional)
                if merged is not None:
                    result[name] = merged
            elif additional is not False:
                result[name] = deepcopy(value)
        return result
    if incoming is None:
        return None
    return deepcopy(incoming)


def redact_config(value, schema, path=""):
    paths, data = [], value
    if schema.get("writeOnly"):
        if isinstance(value, str) and value:
            paths.append(path)
        return None, paths
    if isinstance(value, dict):
        data = {}
        props = schema.get("properties", {})
        additional = schema.get("additionalProperties")
        for key, child_value in value.items():
            child = props.get(key, additional)
            if isinstance(child, dict):
                visible, nested = redact_config(
                    child_value, child, f"{path}.{key}" if path else key
                )
                paths.extend(nested)
                if visible is not None:
                    data[key] = visible
            elif child is not False:
                data[key] = deepcopy(child_value)
    elif isinstance(value, list) and isinstance(schema.get("items"), dict):
        data = []
        for index, child_value in enumerate(value):
            visible, nested = redact_config(child_value, schema["items"], f"{path}.{index}")
            paths.extend(nested)
            data.append(visible)
    return data, paths


def config_response(value, schema, errors):
    visible, paths = redact_config(value or {}, schema)
    return SecretAwareConfig(
        data=visible or {}, set_secret_paths=sorted(paths), schema_errors=errors
    )


@plugins.get("", response_model=list[PluginInfo])
async def list_plugins(_: dict = Depends(protected), db: AsyncSession = Depends(session)):
    rows = (await db.scalars(select(Plugin).order_by(Plugin.name))).all()
    return [
        PluginInfo(
            name=row.name,
            version=row.version,
            protocol=row.protocol,
            host_protocol=1,
            role=row.role,
            status=row.status,
            url=row.url,
            nonce=row.nonce,
            has_ui=bool(row.manifest.get("ui")),
            ui_url=None,
            default_timeout_seconds=row.manifest["default_timeout_seconds"],
            last_heartbeat_at=row.last_heartbeat_at,
            in_flight_calls=row.in_flight_calls,
            duplicate_instance=row.duplicate_instance,
            instance_count=await db.scalar(
                select(__import__("sqlalchemy").func.count())
                .select_from(Instance)
                .where(Instance.plugin_name == row.name)
            ),
            config_schema=row.manifest["config_schema"],
            instance_config_schema=row.manifest["instance_config_schema"],
            registered_at=row.registered_at,
        )
        for row in rows
    ]


@plugins.get("/{plugin_name}/config", response_model=SecretAwareConfig)
async def get_plugin_config(
    plugin_name: str, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    row = await db.get(Plugin, plugin_name)
    if row is None:
        raise HTTPException(404, "Plugin not found")
    return config_response(row.config, row.manifest["config_schema"], row.config_errors)


@plugins.put("/{plugin_name}/config", response_model=SecretAwareConfig)
async def save_plugin_config(
    plugin_name: str,
    payload: PluginConfigInput,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    row = await db.get(Plugin, plugin_name)
    if row is None:
        raise HTTPException(404, "Plugin not found")
    schema = row.manifest["config_schema"]
    data = merge_config(row.config, payload.model_dump(exclude_unset=True), schema)
    errors = sorted(
        Draft202012Validator(schema, format_checker=FormatChecker()).iter_errors(data),
        key=lambda e: list(e.absolute_path),
    )
    if errors:
        raise HTTPException(
            422,
            detail=[
                {
                    "path": ".".join(map(str, e.absolute_path)),
                    "message": f"Invalid value ({e.validator})",
                }
                for e in errors
            ],
        )
    row.config, row.secret_paths, row.config_errors = data, redact_config(data, schema)[1], []
    row.needs_config_fix = False
    await db.commit()
    return config_response(data, schema, [])


@plugins.get("/{plugin_name}/config/schema", response_model=dict)
async def plugin_schema(
    plugin_name: str, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    row = await db.get(Plugin, plugin_name)
    if row is None:
        raise HTTPException(404, "Plugin not found")
    return row.manifest["config_schema"]


@plugins.get("/{plugin_name}/instance-config/schema", response_model=dict)
async def instance_schema(
    plugin_name: str, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    row = await db.get(Plugin, plugin_name)
    if row is None:
        raise HTTPException(404, "Plugin not found")
    return row.manifest["instance_config_schema"]


@plugins.delete("/{plugin_name}", status_code=204, response_model=None)
async def delete_plugin(
    plugin_name: str, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    if await db.get(Plugin, plugin_name) is None:
        raise HTTPException(404, "Plugin not found")
    await db.execute(delete(Plugin).where(Plugin.name == plugin_name))
    await db.commit()
    return Response(status_code=204)


@instances.get("", response_model=list[InstanceOut])
async def list_instances(
    plugin_name: str | None = None,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    query = (
        select(Instance, Plugin).join(Plugin).order_by(Instance.plugin_name, Instance.identifier)
    )
    if plugin_name:
        query = query.where(Instance.plugin_name == plugin_name)
    return [instance_out(row, plugin) for row, plugin in (await db.execute(query)).all()]


@instances.post("", response_model=InstanceOut, status_code=201)
async def create_instance(
    payload: InstanceCreate, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    plugin = await db.get(Plugin, payload.plugin_name)
    if plugin is None:
        raise HTTPException(404, "Plugin not found")
    row = Instance(
        plugin_name=payload.plugin_name,
        identifier=payload.identifier,
        config={},
        secret_paths=[],
        config_errors=[],
        needs_config_fix=False,
    )
    db.add(row)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "Instance already exists") from exc
    await db.refresh(row)
    return instance_out(row, plugin)


@instances.delete("/{instance_id}", status_code=204, response_model=None)
async def delete_instance(
    instance_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    row = await db.get(Instance, instance_id)
    if row is None:
        raise HTTPException(404, "Instance not found")
    await db.delete(row)
    await db.commit()
    return Response(status_code=204)


@instances.get("/{instance_id}/config", response_model=SecretAwareConfig)
async def get_instance_config(
    instance_id: UUID, _: dict = Depends(protected), db: AsyncSession = Depends(session)
):
    row = await db.get(Instance, instance_id)
    if row is None:
        raise HTTPException(404, "Instance not found")
    plugin = await db.get(Plugin, row.plugin_name)
    return config_response(row.config, plugin.manifest["instance_config_schema"], row.config_errors)


@instances.put("/{instance_id}/config", response_model=dict)
async def save_instance_config(
    instance_id: UUID,
    payload: PluginConfigInput,
    _: dict = Depends(protected),
    db: AsyncSession = Depends(session),
):
    row = await db.get(Instance, instance_id)
    if row is None:
        raise HTTPException(404, "Instance not found")
    plugin = await db.get(Plugin, row.plugin_name)
    schema = plugin.manifest["instance_config_schema"]
    data = merge_config(row.config, payload.model_dump(exclude_unset=True), schema)
    errors = sorted(
        Draft202012Validator(schema, format_checker=FormatChecker()).iter_errors(data),
        key=lambda e: list(e.absolute_path),
    )
    if errors:
        raise HTTPException(
            422,
            detail=[
                {
                    "path": ".".join(map(str, e.absolute_path)),
                    "message": f"Invalid value ({e.validator})",
                }
                for e in errors
            ],
        )
    row.config, row.secret_paths, row.config_errors = data, redact_config(data, schema)[1], []
    row.needs_config_fix = False
    await db.commit()
    return {"instance": instance_out(row, plugin), "config": config_response(data, schema, [])}


def unavailable():
    raise HTTPException(501, "Operation is defined; implementation is scheduled for milestone B")
