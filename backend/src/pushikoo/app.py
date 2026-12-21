import logging
import time
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from itsdangerous import URLSafeTimedSerializer
from sqlalchemy.exc import IntegrityError
from starlette.exceptions import HTTPException
from starlette.middleware.sessions import SessionMiddleware

from . import files, proxy, runtime
from .database import database
from .host_api import host
from .routes import api
from .schemas import ErrorOut
from .settings import Settings


class JSONFormatter(logging.Formatter):
    """Log request metadata only; never serialize credentials or request bodies."""

    def format(self, record):
        return __import__("json").dumps(
            {
                "timestamp": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
                "level": record.levelname.lower(),
                "logger": record.name,
                "message": record.getMessage(),
            },
            ensure_ascii=False,
        )


def configure_logging(level="INFO"):
    handler = logging.StreamHandler()
    handler.setFormatter(JSONFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("apscheduler").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(app):
    settings: Settings = app.state.settings
    engine, sessions = database(settings)
    app.state.engine, app.state.sessions = engine, sessions
    app.state.boot_id = str(uuid4())
    app.state.tokens = {}
    # A deliberate command is available for migration; app startup never silently changes schema.
    try:
        await runtime.start(app.state)
        yield
    finally:
        await runtime.stop(app.state)
        await engine.dispose()


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    configure_logging()
    app = FastAPI(
        title="Pushikoo",
        version="1.0.0",
        description="Asynchronous Pushikoo host API",
        responses={n: {"model": ErrorOut} for n in (400, 401, 403, 404, 409, 422, 500)},
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.signer = URLSafeTimedSerializer(
        settings.session_secret.get_secret_value(), salt="pushikoo-session-v1"
    )
    app.add_middleware(
        SessionMiddleware,
        secret_key=settings.session_secret.get_secret_value(),
        session_cookie="pushikoo_oidc",
        same_site="lax",
        https_only=settings.base_host.scheme == "https",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.origin],
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        request.state.request_id = request.headers.get("X-Request-ID") or str(uuid4())
        started = time.monotonic()
        response = await call_next(request)
        if (
            response.status_code >= 400
            and request.url.path.startswith(("/api/", "/host/", "/f/"))
            and not response.headers.get("content-type", "").startswith("application/json")
        ):
            response = JSONResponse(
                ErrorOut(
                    code=f"http_{response.status_code}", message="Request rejected"
                ).model_dump(),
                status_code=response.status_code,
            )
        response.headers["X-Request-ID"] = request.state.request_id
        logging.getLogger("pushikoo.http").info(
            "%s %s %d %.1fms",
            request.method,
            request.url.path,
            response.status_code,
            (time.monotonic() - started) * 1000,
        )
        return response

    app.include_router(api)
    app.include_router(host)
    app.include_router(files.public)
    app.include_router(proxy.router)

    @app.exception_handler(HTTPException)
    async def http_errors(request: Request, exc: HTTPException):
        if isinstance(exc.detail, ErrorOut):
            return JSONResponse(exc.detail.model_dump(mode="json"), status_code=exc.status_code)
        return JSONResponse(
            headers=exc.headers,
            status_code=exc.status_code,
            content=ErrorOut(
                code=f"http_{exc.status_code}", message=str(exc.detail), retryable=False
            ).model_dump(),
        )

    @app.exception_handler(RequestValidationError)
    async def validation_errors(request: Request, exc: RequestValidationError):
        return JSONResponse(
            status_code=422,
            content=ErrorOut(
                code="invalid_request", message="Request validation failed", retryable=False
            ).model_dump(),
        )

    @app.exception_handler(IntegrityError)
    async def conflict(request, exc):
        return JSONResponse(
            {"code": "conflict", "message": "Duplicate or referenced resource", "retryable": False},
            status_code=409,
        )

    @app.exception_handler(Exception)
    async def safe_errors(request: Request, exc):
        logging.getLogger("pushikoo.error").exception("request failed")
        return JSONResponse(
            status_code=500,
            content=ErrorOut(
                code="internal_error", message="Internal server error", retryable=False
            ).model_dump(),
        )

    @app.get("/healthz", tags=["operations"])
    async def ready():
        return {"status": "ok", "boot_id": app.state.boot_id}

    class SPA(StaticFiles):
        async def get_response(self, path, scope):
            parts = scope["path"].lstrip("/").split("/")
            if (len(parts) >= 3 and parts[0] == "plugins" and parts[2] == "ui") or parts[0] in {
                "api",
                "host",
                "f",
                "healthz",
                "docs",
                "redoc",
                "openapi.json",
            }:
                raise HTTPException(404, "Not found")
            try:
                return await super().get_response(path, scope)
            except HTTPException as exc:
                if exc.status_code != 404 or "." in path.rsplit("/", 1)[-1]:
                    raise
                return await super().get_response("index.html", scope)

    if settings.static_dir.is_dir() and (settings.static_dir / "index.html").is_file():
        app.mount("/", SPA(directory=settings.static_dir, html=True), name="web")
    return app


app = create_app()


def main():
    import uvicorn

    uvicorn.run(
        "pushikoo.app:app",
        host=app.state.settings.api_host,
        port=app.state.settings.api_port,
        workers=1,
        access_log=False,
    )
