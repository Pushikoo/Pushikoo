"""A hand-written plugin. No SDK, protocol loader or host implementation imports."""

import os
from contextlib import asynccontextmanager
from uuid import uuid4

import httpx
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


def plugin(role, base, host, secret):
    manifest = {
        "name": "pushikoo-example-" + role,
        "version": "1.0.0",
        "role": role,
        "config_version": 2,
        "config_schema": {"type": "object", "properties": {}},
        "instance_config_schema": {"type": "object", "properties": {}},
        "ui": False,
        "default_timeout_seconds": 15,
    }
    headers = {}
    nonce = str(uuid4())

    @asynccontextmanager
    async def lifespan(app):
        async with httpx.AsyncClient(
            base_url=host, timeout=10, trust_env=False
        ) as client:
            response = await client.post(
                "/host/register",
                json={
                    "join_secret": secret,
                    "nonce": nonce,
                    "protocol_version": "1.1.0",
                    "url": base,
                    "manifest": manifest,
                },
            )
            response.raise_for_status()
            registration = response.json()
            if registration["host"]["protocol_version"].split(".")[0] != "1":
                raise ValueError("Incompatible protocol")
            headers["Authorization"] = "Bearer " + registration["session_token"]
            heartbeat = await client.post(
                "/host/heartbeat", headers=headers, json={"nonce": nonce, "calls": []}
            )
            heartbeat.raise_for_status()
            if heartbeat.json()["host_boot_id"] != registration["host"]["host_boot_id"]:
                raise ValueError("Host restarted")
            app.state.client = client
            yield

    app = FastAPI(lifespan=lifespan)

    @app.middleware("http")
    async def auth(request: Request, call_next):
        if request.headers.get("Authorization") != headers["Authorization"]:
            return JSONResponse(
                {
                    "code": "unauthorized",
                    "message": "Session required",
                    "retryable": False,
                },
                401,
            )
        return await call_next(request)

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return JSONResponse(
            {
                "code": "invalid_request",
                "message": "Invalid request",
                "retryable": False,
            },
            422,
        )

    @app.get("/manifest")
    async def inspect():
        return manifest

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.post("/config/migrate")
    async def migrate(payload: dict):
        config = payload["config"].copy()
        if payload["from_version"] == 1 and "legacy" in config:
            config["current"] = config.pop("legacy")
        return {"config": config}

    if role == "getter":

        @app.post("/getter/list")
        async def timeline(payload: dict):
            return ["a", "b", "gone", "later", "login"]

        @app.post("/getter/fetch")
        async def fetch(payload: dict):
            ids = payload["ids"]
            results = []
            articles = [i for i in ids if i in ("a", "b")]
            if articles:
                upload = await app.state.client.post(
                    "/host/files",
                    headers=headers,
                    data={"call_id": payload["context"]["call_id"]},
                    files={"file": ("example.txt", b"example", "text/plain")},
                )
                upload.raise_for_status()
                file = upload.json()
                saved = await app.state.client.get(
                    "/host/files/" + file["id"], headers=headers
                )
                saved.raise_for_status()
                if saved.content != b"example":
                    raise ValueError("File transfer failed")
                results.append(
                    {
                        "id": articles[0],
                        "status": "message",
                        "covers": articles,
                        "message": {
                            "source_id": articles[0],
                            "ts": "2026-12-21T12:00:00Z",
                            "body": f"[example.txt]({file['uri']})",
                        },
                    }
                )
            for item in ids:
                if item in articles:
                    continue
                if item in ("later", "login"):
                    error = (
                        {
                            "code": "action_required",
                            "message": "Login expired",
                            "retryable": False,
                            "action_url": None,
                        }
                        if item == "login"
                        else {"code": "busy", "message": "Try later", "retryable": True}
                    )
                    results.append({"id": item, "status": "error", "error": error})
                else:
                    results.append({"id": item, "status": "gone"})
            return {"results": results}

    elif role == "processer":

        @app.post("/processer/process")
        async def process(payload: dict):
            message = payload["message"]
            if message["body"] == "DROP":
                return {"result": "drop", "reason": "test filter"}
            return {
                "result": "message",
                "message": {**message, "body": message["body"] + "\n\nOK"},
            }

    elif role == "pusher":

        @app.post("/pusher/push")
        async def push(payload: dict):
            for key, info in payload["context"]["files"].items():
                if info["internal_url"] != f"{host.rstrip('/')}/host/files/{key}":
                    raise ValueError("Unexpected file origin")
                response = await app.state.client.get(
                    info["internal_url"], headers=headers
                )
                response.raise_for_status()
            message = payload["message"]
            if not payload.get("dry_run", False):
                app.state.last_message = message
            return {
                "result": "ok",
                "preview": [{"type": "text", "text": message["body"]}],
            }

    return app


def factory():
    return plugin(
        os.getenv("ROLE", "getter"),
        os.environ["PUSHIKOO_PLUGIN_URL"],
        os.environ["PUSHIKOO_URL"],
        os.environ["PUSHIKOO_JOIN_SECRET"],
    )
