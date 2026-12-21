"""Ephemeral database exclusively owned by the invoking process."""

import os
import secrets
import subprocess
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def postgres():
    name = "pushikoo-test-" + secrets.token_hex(6)
    password = secrets.token_urlsafe(24)
    env = {**os.environ, "TEST_POSTGRES_PASSWORD": password}

    def compose(*args):
        return subprocess.run(
            ["docker", "compose", "-f", "compose.test.yml", "-p", name, *args],
            cwd=ROOT,
            env=env,
            check=True,
            text=True,
            stdout=subprocess.PIPE,
        ).stdout

    try:
        compose("up", "-d", "--wait", "--wait-timeout", "100")
        address = compose("port", "postgres", "5432").strip()
        yield f"postgresql+asyncpg://pushikoo:{password}@{address}/test_host"
    finally:
        compose("down", "-v", "--timeout", "3")
