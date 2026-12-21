FROM node:22-alpine AS frontend-build
# Milestone A deliberately leaves a valid static mount. P5 will replace this stage
# with the frontend build context/artifact without coupling backend tests to Vue.
RUN mkdir -p /web && printf '%s\n' '<!doctype html><html><body><p>Frontend build is supplied by P5.</p></body></html>' > /web/index.html

FROM ghcr.io/astral-sh/uv:0.13.8 AS python-build
FROM python:3.12-slim AS runtime
COPY --from=python-build /uv /uvx /usr/local/bin/
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_NO_DEV=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/app/src \
    API_HOST=0.0.0.0 \
    API_PORT=8000 \
    STATIC_DIR=/app/static
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
COPY backend/src ./src
RUN uv sync --locked --no-dev && mkdir -p /app/static
COPY backend/alembic.ini ./alembic.ini
COPY backend/migrations ./migrations
COPY --from=frontend-build /web/ /app/static/
RUN useradd --create-home --uid 10001 pushikoo && chown -R pushikoo:pushikoo /app /opt/venv
USER 10001:10001
EXPOSE 8000
CMD ["/opt/venv/bin/uvicorn", "pushikoo.app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
