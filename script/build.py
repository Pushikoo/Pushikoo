import os
import shutil
import subprocess
from pathlib import Path

ROOT = Path.cwd()
FRONTEND = ROOT / "frontend"
BACKEND = ROOT / "backend"
BACKEND_DIST = BACKEND / "dist"
FRONTEND_DIST = FRONTEND / "dist"
BACKEND_DEVELOPMENT_TARGET_STATIC = BACKEND / "static"
TARGET_STATIC = BACKEND / "src/pushikoo/frontend-static"


def safe_rmdir(path: Path):
    if path.exists():
        print(f"Removing: {path}")  # remove
        shutil.rmtree(path)


def safe_copy(src: Path, dst: Path):
    print(f"Copying {src} -> {dst}")  # move
    shutil.copytree(str(src), str(dst))


def run(cmd, cwd=None):
    print(f"Running: {cmd}")  # run
    subprocess.run(cmd, shell=True, check=True, cwd=cwd)


def main():
    if not (ROOT / ".git").exists():
        raise SystemExit("Error: must run in project root")

    # frontend build
    safe_rmdir(FRONTEND_DIST)
    run("pnpm build", cwd=FRONTEND)

    # backend prepare
    safe_rmdir(BACKEND_DIST)
    safe_rmdir(TARGET_STATIC)
    safe_rmdir(BACKEND_DEVELOPMENT_TARGET_STATIC)
    safe_copy(FRONTEND_DIST, BACKEND_DEVELOPMENT_TARGET_STATIC)
    safe_copy(FRONTEND_DIST, TARGET_STATIC)
    safe_rmdir(FRONTEND_DIST)

    # backend build
    run("uv build", cwd=BACKEND)

    print(f"Done. Aval at {BACKEND_DIST}")  # done


if __name__ == "__main__":
    main()
