from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .configuration import mask, require_manifest, save_config, validate_config
from .database import session
from .models import Instance, Plugin
from .schemas import (
    ErrorOut,
    InstanceCreate,
    InstanceOut,
    PluginConfigInput,
    PluginInfo,
    SavedInstance,
    SecretAwareConfig,
)
from .version import PROTOCOL_VERSION

conflict = {409: {"model": ErrorOut, "description": "Plugin not registered, or resource in use"}}
plugins = APIRouter(prefix="/plugins", tags=["plugins"], responses=conflict)
instances = APIRouter(prefix="/instances", tags=["instances"], responses=conflict)


def ui(plugin):
    if plugin.manifest and plugin.manifest.get("ui"):
        return f"/plugins/{plugin.name}/ui/"
    return None


def instance_out(row, plugin):
    return InstanceOut.model_validate(
        {
            **vars(row),
            "registered": plugin.manifest is not None,
            "plugin_role": plugin.role,
            "has_ui": bool(ui(plugin)),
            "ui_url": f"{ui(plugin)}instances/{row.id}/" if ui(plugin) else None,
            "needs_config_fix": row.needs_config_fix or plugin.needs_config_fix,
            "migration_pending": row.migration_pending or plugin.migration_pending,
            "config_errors": (plugin.config_errors or []) + (row.config_errors or []),
        }
    )


@plugins.get("")
async def list_plugins(db: AsyncSession = Depends(session)) -> list[PluginInfo]:
    counts = (
        select(func.count(Instance.id)).where(Instance.plugin_name == Plugin.name).scalar_subquery()
    )
    result = []
    for row, count in await db.execute(select(Plugin, counts).order_by(Plugin.name)):
        m = row.manifest or {}
        result.append(
            PluginInfo.model_validate(
                {
                    **vars(row),
                    "registered": row.manifest is not None,
                    "host_protocol_version": PROTOCOL_VERSION,
                    "manifest_config_version": m.get("config_version"),
                    "has_ui": bool(ui(row)),
                    "ui_url": ui(row),
                    "instance_count": count,
                    **{
                        k: m.get(k)
                        for k in (
                            "config_schema",
                            "instance_config_schema",
                            "default_timeout_seconds",
                        )
                    },
                }
            )
        )
    return result


@plugins.get("/{plugin_name}/config")
async def get_plugin_config(
    plugin_name: str, db: AsyncSession = Depends(session)
) -> SecretAwareConfig:
    row = await db.get(Plugin, plugin_name)
    manifest = require_manifest(row)
    return mask(row, manifest["config_schema"], target_version=manifest["config_version"])


@plugins.put("/{plugin_name}/config")
async def save_plugin_config(
    plugin_name: str, payload: PluginConfigInput, db: AsyncSession = Depends(session)
) -> SecretAwareConfig:
    row = await db.get(Plugin, plugin_name, with_for_update=True)
    manifest = require_manifest(row)
    out = save_config(
        row, manifest["config_schema"], payload.model_dump(), manifest["config_version"]
    )
    await db.commit()
    return out


@plugins.get("/{plugin_name}/config/schema")
async def plugin_schema(plugin_name: str, db: AsyncSession = Depends(session)) -> dict:
    return require_manifest(await db.get(Plugin, plugin_name))["config_schema"]


@plugins.get("/{plugin_name}/instance-config/schema")
async def instance_schema(plugin_name: str, db: AsyncSession = Depends(session)) -> dict:
    return require_manifest(await db.get(Plugin, plugin_name))["instance_config_schema"]


@plugins.delete("/{plugin_name}", status_code=204)
async def delete_plugin(
    request: Request, plugin_name: str, db: AsyncSession = Depends(session)
) -> Response:
    row = await db.get(Plugin, plugin_name, with_for_update=True)
    if not row:
        raise HTTPException(404, "Plugin not found")
    await db.delete(row)
    await db.commit()
    request.app.state.tokens.pop(plugin_name, None)
    return Response(status_code=204)


@instances.get("")
async def list_instances(
    plugin_name: str | None = None, db: AsyncSession = Depends(session)
) -> list[InstanceOut]:
    query = (
        select(Instance, Plugin).join(Plugin).order_by(Instance.plugin_name, Instance.identifier)
    )
    if plugin_name:
        query = query.where(Instance.plugin_name == plugin_name)
    return [instance_out(r, p) for r, p in await db.execute(query)]


@instances.post("", status_code=201)
async def create_instance(
    payload: InstanceCreate, db: AsyncSession = Depends(session)
) -> InstanceOut:
    plugin = await db.get(Plugin, payload.plugin_name, with_for_update=True)
    schema = require_manifest(plugin)["instance_config_schema"]
    row = Instance(
        **payload.model_dump(),
        config={},
        config_version=plugin.manifest["config_version"],
        migration_pending=False,
    )
    validate_config(row, schema)
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return instance_out(row, plugin)


async def get_instance(db, key, lock=False):
    pair = (
        await db.execute(select(Instance, Plugin).join(Plugin).where(Instance.id == key))
    ).one_or_none()
    if not pair:
        raise HTTPException(404, "Instance not found")
    if lock:
        await db.refresh(pair[1], with_for_update=True)
        await db.refresh(pair[0], with_for_update=True)
    return pair


@instances.delete("/{instance_id}", status_code=204)
async def delete_instance(instance_id: UUID, db: AsyncSession = Depends(session)) -> Response:
    row, _ = await get_instance(db, instance_id)
    await db.delete(row)
    await db.commit()
    return Response(status_code=204)


@instances.get("/{instance_id}/config")
async def get_instance_config(
    instance_id: UUID, db: AsyncSession = Depends(session)
) -> SecretAwareConfig:
    row, plugin = await get_instance(db, instance_id)
    manifest = require_manifest(plugin)
    return mask(row, manifest["instance_config_schema"], target_version=manifest["config_version"])


@instances.put("/{instance_id}/config")
async def save_instance_config(
    instance_id: UUID, payload: PluginConfigInput, db: AsyncSession = Depends(session)
) -> SavedInstance:
    row, plugin = await get_instance(db, instance_id, True)
    manifest = require_manifest(plugin)
    out = save_config(
        row, manifest["instance_config_schema"], payload.model_dump(), manifest["config_version"]
    )
    await db.commit()
    await db.refresh(row)
    return SavedInstance(instance=instance_out(row, plugin), config=out)
