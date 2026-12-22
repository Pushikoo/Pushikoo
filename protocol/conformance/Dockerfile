# Build with protocol/ as the context, never copy developer fixtures or venvs.
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.13.8 /uv /usr/local/bin/uv
WORKDIR /protocol/conformance
COPY conformance/pyproject.toml conformance/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project --no-cache
COPY plugin-api.yaml host-api.yaml /protocol/
COPY conformance/check.py conformance/contract.py conformance/dialect.py conformance/host.py conformance/fake.py ./
USER 65532:65532
ENTRYPOINT [".venv/bin/python", "-B", "check.py"]
