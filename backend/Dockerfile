FROM node:22-alpine AS frontend-build
ARG BUILD_FRONTEND=auto
WORKDIR /source
# A backend-only checkout or the old Vue tree may be used until P5 merges.
COPY . .
RUN mkdir /web && if [ "$BUILD_FRONTEND" = true ] || ( [ "$BUILD_FRONTEND" = auto ] && [ -f frontend/package.json ] && grep -q '"react"' frontend/package.json ); then \
    cd frontend && corepack enable && pnpm install --frozen-lockfile && VITE_API_MODE=http pnpm build && cp -r dist/. /web/; \
    else echo '<!doctype html><title>Pushikoo</title>Backend only' > /web/index.html; fi

FROM python:3.12-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.8 /uv /usr/bin/uv
WORKDIR /app
ENV UV_PROJECT_ENVIRONMENT=/opt/venv
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY backend/src ./src
RUN uv sync --locked --no-dev --no-editable

FROM python:3.12-slim
ENV PATH="/opt/venv/bin:$PATH" PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 STATIC_DIR=/app/static
WORKDIR /app
COPY --from=build /opt/venv /opt/venv
COPY backend/alembic.ini .
COPY backend/migrations ./migrations
COPY --from=frontend-build /web/ /app/static/
RUN useradd --create-home --uid 10001 pushikoo && mkdir /data && chown pushikoo /data
USER 10001:10001
EXPOSE 8000
CMD ["sh", "-ec", "alembic upgrade head && exec pushikoo"]
