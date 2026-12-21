"""Single-plugin mock host. A registration never selects where the checker sends requests."""

from secrets import compare_digest, token_urlsafe
from threading import Event
from uuid import uuid4

from contract import DOCS, Violation, check, check_manifest
from fastapi import FastAPI, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response

LIMIT = 50 * 1024 * 1024


def reply(path, payload, status=200):
    check("host", path, payload, status)
    return JSONResponse(payload, status_code=status)


def failure(path, status, code, **extra):
    return reply(path, dict(code=code, message=code, retryable=False, **extra), status)


class Host:
    def __init__(self, target, secret):
        self.target = target.rstrip("/")
        self.secret = secret
        self.ready = Event()
        self.token = None
        self.boot = str(uuid4())
        self.manifest = None
        self.nonce = None
        self.calls = []
        self.active = None
        self.files = {}  # logical UUID -> (call_id, mime, bytes)
        self.failures = []
        self.app = FastAPI()
        self.routes()

    def routes(self):
        app = self.app

        @app.exception_handler(RequestValidationError)
        @app.exception_handler(Violation)
        async def invalid(request: Request, exc):
            path = request.scope["route"].path
            self.failures.append(f"Invalid request to {path}")
            return failure(path, 422, "invalid_request")

        @app.middleware("http")
        async def auth(request: Request, call_next):
            if request.url.path != "/host/register":
                value = request.headers.get("authorization", "").encode()
                if not self.token or not compare_digest(
                    value, f"Bearer {self.token}".encode()
                ):
                    return failure("/host/heartbeat", 401, "unauthorized")
            return await call_next(request)

        @app.post("/host/register")
        async def register(body: dict):
            path = "/host/register"
            if not compare_digest(
                str(body.get("join_secret", "")).encode(), self.secret.encode()
            ):
                return failure(path, 401, "unauthorized")
            check("host", path, body)
            version = DOCS["host"]["info"]["version"]
            if body["protocol_version"].split(".")[0] != version.split(".")[0]:
                return failure(
                    path, 409, "protocol_incompatible", protocol_version=version
                )
            if body["url"].rstrip("/") != self.target:
                raise Violation("Unexpected plugin URL")
            check_manifest(body["manifest"])
            self.manifest = body["manifest"]
            self.nonce = body["nonce"]
            self.token = token_urlsafe(32)
            result = reply(
                path,
                {
                    "session_token": self.token,
                    "host": {
                        "host_version": "1.0.0",
                        "protocol_version": version,
                        "host_boot_id": self.boot,
                        "markdown": "pushikoo-md-1",
                        "max_upload_bytes": LIMIT,
                        "public_url_enabled": False,
                        "ui_proxy_enabled": False,
                    },
                },
            )
            self.ready.set()
            return result

        @app.post("/host/heartbeat")
        async def heartbeat(body: dict):
            path = "/host/heartbeat"
            check("host", path, body)
            if body["nonce"] != self.nonce:
                return failure(path, 401, "nonce_changed")
            self.calls = body["calls"]
            return reply(path, {"host_boot_id": self.boot})

        @app.post("/host/files")
        async def upload(request: Request, file: UploadFile):
            path = "/host/files"
            form = await request.form()
            call_id = form.get("call_id")
            # Binary is checked by FastAPI; validate the text fields as sent.
            check(
                "host",
                path,
                {"call_id": call_id, "file": file.filename or ""},
                media="multipart/form-data",
            )
            if not self.active or call_id != self.active:
                return failure(path, 403, "inactive_call")
            data = await file.read(LIMIT + 1)
            if len(data) > LIMIT:
                return failure(path, 413, "file_too_large")
            key = str(uuid4())
            self.files[key] = (
                call_id,
                file.content_type or "application/octet-stream",
                data,
            )
            return reply(path, {"id": key, "uri": f"pushikoo://files/{key}"}, 201)

        @app.get("/host/files/{id}")
        async def download(id: str):
            item = self.files.get(id)
            if item is None:
                return failure("/host/files/{id}", 404, "not_found")
            return Response(item[2], media_type=item[1])
