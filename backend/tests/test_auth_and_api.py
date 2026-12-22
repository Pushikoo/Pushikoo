import logging
from contextlib import asynccontextmanager
from urllib.parse import parse_qs, urlparse

import httpx
import jwt
import respx
from cryptography.hazmat.primitives.asymmetric import rsa
from httpx import ASGITransport
from pydantic import SecretStr

from pushikoo.app import create_app
from pushikoo.settings import Settings


@asynccontextmanager
async def client_for(db, **settings_options):
    settings = Settings(
        _env_file=None,
        database_url=SecretStr(db),
        session_secret=SecretStr("test-only-signing-key-with-more-than-32-chars"),
        **settings_options,
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=ASGITransport(app), base_url="http://test"
        ) as client:
            yield client, app


async def add_plugin(app, schema):
    from pushikoo.models import Plugin

    async with app.state.sessions() as db:
        db.add(
            Plugin(
                name="pushikoo-example",
                version="1.2.3",
                role="pusher",
                protocol_version="1.0.0",
                manifest={
                    "name": "pushikoo-example",
                    "version": "1.2.3",
                    "role": "pusher",
                    "config_version": 1,
                    "config_schema": schema,
                    "instance_config_schema": {
                        "type": "object",
                        "properties": {"target": {"type": "string"}},
                    },
                    "ui": False,
                    "default_timeout_seconds": 10,
                },
                url="http://example:8000",
                nonce="n",
                config={},
                secret_paths=[],
                config_errors=[],
                needs_config_fix=False,
                in_flight_calls=[],
            )
        )
        await db.commit()


def test_static_token_session_and_protection(migrated_database):
    import asyncio

    async def run():
        async with client_for(migrated_database, secret_tokens=[SecretStr("local-test-token")]) as (
            client,
            app,
        ):
            assert (await client.get("/api/v1/plugins")).status_code == 401
            assert (
                await client.post("/api/v1/auth/token", json={"token": "bad"})
            ).status_code == 401
            response = await client.post("/api/v1/auth/token", json={"token": "local-test-token"})
            assert response.status_code == 200
            data = response.json()
            assert data["user"]["method"] == "token"
            assert "pushikoo_session" in response.headers["set-cookie"]
            assert (
                await client.get(
                    "/api/v1/plugins", headers={"Authorization": "Bearer " + data["token"]}
                )
            ).json() == []
            assert (await client.get("/api/v1/auth/session")).json()["user"]["method"] == "token"
            assert (await client.post("/api/v1/auth/logout")).status_code == 204

    asyncio.run(run())


def test_writeonly_nested_config_preserves_rotates_clears_and_removes(migrated_database):
    import asyncio

    schema = {
        "type": "object",
        "properties": {
            "accounts": {
                "type": "object",
                "additionalProperties": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string"},
                        "token": {"type": "string", "writeOnly": True},
                    },
                },
            }
        },
    }

    async def run():
        async with client_for(migrated_database, secret_tokens=[SecretStr("local-test-token")]) as (
            client,
            app,
        ):
            await add_plugin(app, schema)
            headers = {"Authorization": "Bearer local-test-token"}
            saved = await client.put(
                "/api/v1/plugins/pushikoo-example/config",
                headers=headers,
                json={
                    "accounts": {
                        "primary": {"name": "P", "token": "private-value"},
                        "old": {"name": "O", "token": "another-private"},
                    }
                },
            )
            assert saved.status_code == 200
            result = await client.get("/api/v1/plugins/pushikoo-example/config", headers=headers)
            assert result.json()["data"] == {
                "accounts": {"primary": {"name": "P"}, "old": {"name": "O"}}
            }
            assert result.json()["set_secret_paths"] == [
                "accounts.old.token",
                "accounts.primary.token",
            ]
            # The UI omits hidden leaves; they are backfilled without leaking to the response.
            saved = await client.put(
                "/api/v1/plugins/pushikoo-example/config",
                headers=headers,
                json=result.json()["data"],
            )
            assert saved.status_code == 200
            updated = await client.put(
                "/api/v1/plugins/pushikoo-example/config",
                headers=headers,
                json={"accounts": {"primary": {"name": "P2", "token": None}, "old": {"name": "O"}}},
            )
            assert updated.status_code == 200
            read = (
                await client.get("/api/v1/plugins/pushikoo-example/config", headers=headers)
            ).json()
            assert read["data"] == {"accounts": {"primary": {"name": "P2"}, "old": {"name": "O"}}}
            assert read["set_secret_paths"] == ["accounts.old.token"]
            # A removed dictionary key deletes its secret; absent top-level map is empty.
            removed = await client.put(
                "/api/v1/plugins/pushikoo-example/config", headers=headers, json={"accounts": {}}
            )
            assert removed.status_code == 200
            assert removed.json()["data"] == {"accounts": {}}
            bad = await client.put(
                "/api/v1/plugins/pushikoo-example/config",
                headers=headers,
                json={"accounts": {"new": {"token": 42}}},
            )
            assert bad.status_code == 422
            assert "private-value" not in bad.text

    asyncio.run(run())


def test_system_settings_include_dry_run_and_validate_timezone(migrated_database):
    import asyncio

    async def run():
        async with client_for(migrated_database, secret_tokens=[SecretStr("local-test-token")]) as (
            client,
            app,
        ):
            headers = {"Authorization": "Bearer local-test-token"}
            initial = await client.get("/api/v1/system/settings", headers=headers)
            assert initial.status_code == 200
            assert initial.json()["push_dry_run"] is False
            saved = await client.patch(
                "/api/v1/system/settings",
                headers=headers,
                json={
                    "push_dry_run": True,
                    "timezone": "Asia/Shanghai",
                    "public_base_url": "https://pushikoo.example.test",
                },
            )
            assert saved.status_code == 200
            assert saved.json()["push_dry_run"] is True
            assert saved.json()["timezone"] == "Asia/Shanghai"
            bad = await client.patch(
                "/api/v1/system/settings", headers=headers, json={"timezone": "not/a-real-timezone"}
            )
            assert bad.status_code == 422
            assert (await client.get("/api/v1/system/settings", headers=headers)).json()[
                "push_dry_run"
            ] is True

    asyncio.run(run())


def test_openapi_paths_include_frontend_and_host_contract(migrated_database):
    import asyncio

    async def run():
        async with client_for(migrated_database, secret_tokens=[SecretStr("local-test-token")]) as (
            client,
            app,
        ):
            spec = (await client.get("/openapi.json")).json()
            required = {
                "/api/v1/auth/session",
                "/api/v1/auth/token",
                "/api/v1/auth/oidc/login",
                "/api/v1/plugins",
                "/api/v1/plugins/{plugin_name}/config",
                "/api/v1/instances",
                "/api/v1/instances/{instance_id}/config",
                "/api/v1/flows",
                "/api/v1/flows/{flow_id}/execute",
                "/api/v1/flows/instances",
                "/api/v1/flows/items",
                "/api/v1/flows/items/{item_id}/retry",
                "/api/v1/flows/items/manual-send",
                "/api/v1/crons",
                "/api/v1/messages",
                "/api/v1/files/{file_id}/content",
                "/api/v1/alerts",
                "/api/v1/alerts/recipients",
                "/api/v1/system/settings",
                "/host/register",
                "/host/heartbeat",
                "/host/files",
                "/host/files/{id}",
            }
            assert required <= set(spec["paths"])
            assert (
                await client.get(
                    "/api/v1/flows/instances", headers={"Authorization": "Bearer local-test-token"}
                )
            ).status_code == 200
            assert "/api/api/v1/auth/session" not in spec["paths"]
            assert spec["components"]["securitySchemes"]["HTTPBearer"]["scheme"] == "bearer"
            assert spec["components"]["schemas"]["SystemSettingsOut"]["properties"]["push_dry_run"]
            assert spec["components"]["schemas"]["FlowRunOut"]["properties"]["push_dry_run"]
            assert spec["components"]["schemas"]["FlowItemOut"]["properties"]["push_dry_run"]

    asyncio.run(run())


def test_oidc_mock_provider_discovery_token_jwks_and_admin_check(migrated_database, caplog):
    import asyncio
    from datetime import UTC, datetime, timedelta

    async def run():
        private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        settings = dict(
            sso_client_id="test-client",
            sso_client_secret=SecretStr("test-secret"),
            sso_issuer_url="http://issuer.test",
            admin_users=["admin@example.test"],
        )
        issuer = "http://issuer.test"
        metadata = {
            "issuer": issuer,
            "authorization_endpoint": issuer + "/authorize",
            "token_endpoint": issuer + "/token",
            "jwks_uri": issuer + "/jwks",
            "response_types_supported": ["code"],
            "subject_types_supported": ["public"],
            "id_token_signing_alg_values_supported": ["RS256"],
            "token_endpoint_auth_methods_supported": ["client_secret_basic"],
        }
        public = jwt.algorithms.RSAAlgorithm.to_jwk(private.public_key(), as_dict=True)
        public.update({"kid": "test-key", "use": "sig", "alg": "RS256"})
        with respx.mock(assert_all_called=True) as mock:
            mock.get(issuer + "/.well-known/openid-configuration").respond(200, json=metadata)
            mock.get(issuer + "/jwks").respond(200, json={"keys": [public]})
            token_route = mock.post(issuer + "/token")
            async with client_for(migrated_database, **settings) as (client, app):
                logging.getLogger().addHandler(caplog.handler)
                login = await client.get(
                    "/api/v1/auth/oidc/login?redirect=/flows", follow_redirects=False
                )
                assert login.status_code == 302
                query = parse_qs(urlparse(login.headers["location"]).query)
                nonce = query["nonce"][0]
                now = datetime.now(UTC)
                identity = {
                    "iss": issuer,
                    "sub": "user-1",
                    "aud": "test-client",
                    "iat": int(now.timestamp()),
                    "exp": int((now + timedelta(minutes=5)).timestamp()),
                    "nonce": nonce,
                    "email": "admin@example.test",
                    "email_verified": True,
                    "name": "Admin",
                }
                id_token = jwt.encode(
                    identity, private, algorithm="RS256", headers={"kid": "test-key"}
                )
                token_route.respond(
                    200,
                    json={
                        "access_token": "opaque",
                        "token_type": "Bearer",
                        "expires_in": 300,
                        "id_token": id_token,
                    },
                )
                callback = await client.get(
                    "/api/v1/auth/oidc/callback?code=test-code&state=" + query["state"][0],
                    follow_redirects=False,
                )
                assert callback.status_code == 303
                assert callback.headers["location"] == "/flows"
                assert (await client.get("/api/v1/plugins")).status_code == 200
                # Non-admin identity is rejected even with a validly signed provider token.
                assert callback.headers["set-cookie"].startswith("pushikoo_session=")
                app.state.settings.admin_users = []
                login = await client.get("/api/v1/auth/oidc/login", follow_redirects=False)
                query = parse_qs(urlparse(login.headers["location"]).query)
                identity["nonce"] = query["nonce"][0]
                token_route.respond(
                    200,
                    json={
                        "access_token": "opaque",
                        "token_type": "Bearer",
                        "id_token": jwt.encode(
                            identity, private, algorithm="RS256", headers={"kid": "test-key"}
                        ),
                    },
                )
                path = "/api/v1/auth/oidc/callback?code=test-code&state=" + query["state"][0]
                assert (await client.get(path)).status_code == 403
                assert "not listed in ADMIN_USERS" in caplog.text
                assert "admin@example.test" not in caplog.text

                for error, logged in (("access_denied", "access_denied"), ("X y\nz", "-")):
                    caplog.clear()
                    response = await client.get(
                        "/api/v1/auth/oidc/callback", params={"error": error, "state": "s"}
                    )
                    assert response.status_code == 401
                    failures = [r for r in caplog.records if r.name == "pushikoo.auth"]
                    assert failures[0].getMessage() == f"OIDC login failed error={logged}"

    asyncio.run(run())
