from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Body, File, HTTPException, Response, UploadFile, status

from pushikoo.service.pip import PIPService
from pushikoo.util.setting import CACHE_DIR as BASE_CACHE_DIR

CACHE_DIR = BASE_CACHE_DIR / "api" / "pip"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

router = APIRouter(prefix="/pip", tags=["pip"])


@router.post("/install/{spec:path}", status_code=status.HTTP_200_OK)
def install(
    spec: str,
    force: bool = False,
    upgrade: bool = False,
) -> Response:
    try:
        PIPService.install(
            spec if not spec.strip().startswith(".") else str(Path(spec).resolve()),
            force=force,
            upgrade=upgrade,
        )
        return Response(status_code=status.HTTP_200_OK)
    except RuntimeError as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Installation failed",
        )


@router.post("/install/whl", status_code=status.HTTP_200_OK)
def install_whl(
    file: UploadFile = File(...),
    force: bool = False,
    upgrade: bool = False,
) -> Response:

    filename = Path(file.filename or "").name
    if not filename or not filename.lower().endswith(".whl"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="File must be a .whl"
        )

    dest_path = CACHE_DIR / uuid4().hex / filename
    dest_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        with dest_path.open("wb") as f:
            for chunk in iter(lambda: file.file.read(1024 * 1024), b""):
                f.write(chunk)
        PIPService.install(dest_path, force=force, upgrade=upgrade)
        return Response(status_code=status.HTTP_200_OK)
    except RuntimeError as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Installation failed",
        )
    finally:
        try:
            file.file.close()
        except Exception:
            pass


@router.post("/uninstall/{package_name}", status_code=status.HTTP_200_OK)
def uninstall(
    package_name: str,
    remove_loaded_modules: bool = True,
) -> Response:
    try:
        PIPService.uninstall(package_name, remove_loaded_modules=remove_loaded_modules)
        return Response(status_code=status.HTTP_200_OK)
    except RuntimeError as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Uninstallation failed",
        )


@router.get("/extra-index-urls")
def list_extra_index_urls() -> list[str]:
    try:
        return PIPService.list_extra_index_urls()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.get("/extra-index-urls/{url:path}")
def get_extra_index_url(url: str) -> str:
    try:
        urls = PIPService.list_extra_index_urls()
        if url in urls:
            return url
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )


@router.post("/extra-index-urls/{url:path}", status_code=status.HTTP_201_CREATED)
def add_extra_index_url(url: str) -> str:
    try:
        return PIPService.add_extra_index_url(url)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Conflict")


@router.delete("/extra-index-urls/{url:path}", status_code=status.HTTP_204_NO_CONTENT)
def delete_extra_index_url(url: str) -> Response:
    try:
        PIPService.delete_extra_index_url(url)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal Server Error",
        )
