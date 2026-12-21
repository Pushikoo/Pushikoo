import secrets

from sqlalchemy import select
from test_auth_and_api import client_for

from pushikoo.models import Instance, Plugin


async def test_unregistered(migrated_database):
    join, admin = secrets.token_urlsafe(), secrets.token_urlsafe()
    async with client_for(migrated_database, pushikoo_join_secret=join, secret_tokens=[admin]) as (
        c,
        app,
    ):
        async with app.state.sessions() as db:
            p = Plugin(
                name="imported",
                role="getter",
                manifest=None,
                config={"auth": {"default": "hidden-value"}},
            )
            db.add(p)
            await db.flush()
            i = Instance(
                plugin_name=p.name, identifier="one", config={"account": {"token": "other-hidden"}}
            )
            db.add(i)
            await db.commit()
            assert await db.scalar(select(Plugin.name).where(Plugin.manifest.is_(None))) == p.name
        c.headers["Authorization"] = "Bearer " + admin
        prefix = "/api/v1/plugins/imported"
        path = f"/api/v1/instances/{i.id}/config"
        for url in ["/api/v1/plugins", "/api/v1/instances"]:
            res = await c.get(url)
            assert (
                res.status_code == 200
                and not res.json()[0]["registered"]
                and "hidden" not in res.text
            )
        for url in [
            prefix + "/config",
            path,
            prefix + "/config/schema",
            prefix + "/instance-config/schema",
        ]:
            for method in ["GET"] if url.endswith("schema") else ["GET", "PUT"]:
                res = await c.request(method, url, json={})
                assert res.status_code == 409
                assert res.json()["code"] == "plugin_not_registered" and "hidden" not in res.text
        key = {"type": "string", "writeOnly": True}
        manifest = {
            "name": p.name,
            "version": "1",
            "role": "getter",
            "config_version": 1,
            "ui": False,
            "default_timeout_seconds": 10,
            "config_schema": {
                "type": "object",
                "properties": {"auth": {"type": "object", "additionalProperties": key}},
            },
            "instance_config_schema": {
                "type": "object",
                "required": ["uid"],
                "$defs": {"Account": {"type": "object", "properties": {"token": key}}},
                "properties": {"account": {"$ref": "#/$defs/Account"}, "uid": {"type": "string"}},
            },
        }
        res = await c.post(
            "/host/register",
            json={
                "join_secret": join,
                "protocol_version": "1.0.0",
                "nonce": "boot",
                "url": "http://plugin:8000",
                "manifest": manifest,
            },
        )
        assert res.status_code == 200
        assert (await c.get("/api/v1/plugins")).json()[0]["registered"]
        assert (await c.get("/api/v1/instances")).json()[0]["needs_config_fix"]
        for url, secret in [(prefix + "/config", "auth.default"), (path, "account.token")]:
            res = await c.get(url)
            assert "hidden" not in res.text and res.json()["set_secret_paths"] == [secret]
        res = await c.put(path, json={"uid": "42", "account": {}})
        assert not res.json()["instance"]["needs_config_fix"] and "hidden" not in res.text
        async with app.state.sessions() as db:
            assert (await db.get(Instance, i.id)).config["account"]["token"] == "other-hidden"
            assert (await db.get(Plugin, p.name)).secret_paths == ["auth.default"]
