import ensurepip
import importlib
import subprocess
import sys
from importlib import metadata
from pathlib import Path
from typing import Iterable

from loguru import logger
from sqlmodel import select

from pushikoo.db import PipExtraIndexUrl as PipExtraIndexUrlDB
from pushikoo.db import get_session


def _join_output(stdout: str, stderr: str) -> str:
    stdout = stdout or ""
    stderr = stderr or ""
    if stdout and stderr:
        return stdout.rstrip() + "\n" + stderr.lstrip()
    return stdout or stderr


class PIPService:
    """Service for managing adapter packages using pip."""

    @staticmethod
    def _ensure_pip():
        if importlib.util.find_spec("pip") is None:
            ensurepip.bootstrap()

    @staticmethod
    def _reload_adapters_if_needed() -> None:
        """
        Reload adapter packages after a pip operation.

        This is only concerned with distributions that expose the
        'pushikoo.adapter' entry point group, and will:
        - purge their loaded modules from sys.modules
        - re-initialize AdapterInstanceService
        - reload CronService to ensure scheduler uses fresh instances
        """
        from importlib import metadata as _metadata  # local import

        from pushikoo.service.adapter import (
            ADAPTER_ENTRY_GROUP,
            AdapterInstanceService,
        )
        from pushikoo.service.refresh import CronService

        try:
            adapter_dist_names: set[str] = set()
            for dist in _metadata.distributions():
                try:
                    entry_points = dist.entry_points
                except Exception:
                    continue
                for ep in entry_points:
                    if ep.group == ADAPTER_ENTRY_GROUP:
                        dist_name = dist.metadata.get("Name")
                        if dist_name:
                            adapter_dist_names.add(dist_name)
                        break

            if not adapter_dist_names:
                return

            for dist_name in adapter_dist_names:
                PIPService._purge_modules_by_distribution(dist_name)

            AdapterInstanceService.init()
            CronService._reload()
            logger.info(
                "Reloaded adapter instances and scheduler after pip operation "
                f"for distributions: {sorted(adapter_dist_names)}"
            )
        except Exception as e:  # pragma: no cover - defensive
            logger.error(f"Failed to reload adapters after pip operation: {e}")

    @staticmethod
    def _purge_modules_by_distribution(dist_name: str) -> None:
        """Purge all modules belonging to a given installed distribution, using importlib.metadata."""
        try:
            dist = metadata.distribution(dist_name)
        except metadata.PackageNotFoundError:
            logger.warning(f"Distribution '{dist_name}' not found; nothing to purge.")
            return

        # Gets all top-level packages (directory names) corresponding to this distribution package
        top_levels = set()
        try:
            top_level_text = dist.read_text("top_level.txt")
            if top_level_text:
                for line in top_level_text.splitlines():
                    name = line.strip()
                    if name:
                        top_levels.add(name)
        except FileNotFoundError:
            # Some packages do not have top_level.txt, so the next best choice is to use the package name to infer
            top_levels.add(dist.metadata["Name"].replace("-", "_"))

        logger.debug(f"Purging modules for dist '{dist_name}': {sorted(top_levels)}")

        removed_any = False
        for mod in list(sys.modules):
            if any(mod == top or mod.startswith(top + ".") for top in top_levels):
                del sys.modules[mod]
                removed_any = True
                logger.debug(f"Unloaded module: {mod}")

        if removed_any:
            logger.info(f"Purged modules from distribution '{dist_name}'.")
        else:
            logger.info(f"No loaded modules found for distribution '{dist_name}'.")

    @staticmethod
    def _get_extra_index_args() -> list[str]:
        """Get extra index URL arguments for pip commands."""
        extra_urls = PIPService.list_extra_index_urls()
        if not extra_urls:
            return []

        args = []
        for url in extra_urls:
            args.extend(["--extra-index-url", url])
        return args

    @staticmethod
    def add_extra_index_url(url: str) -> str:
        """Add a new extra index URL."""
        with get_session() as session:
            # Check if URL already exists
            existing = session.exec(
                select(PipExtraIndexUrlDB).where(PipExtraIndexUrlDB.url == url)
            ).first()
            if existing:
                raise ValueError(f"Extra index URL '{url}' already exists")

            db_obj = PipExtraIndexUrlDB(url=url)
            session.add(db_obj)
            session.commit()
            logger.info(f"Added extra index URL: {url}")
            return url

    @staticmethod
    def list_extra_index_urls(
        *, limit: int | None = None, offset: int | None = None
    ) -> list[str]:
        """List all extra index URLs."""
        with get_session() as session:
            q = select(PipExtraIndexUrlDB).order_by(PipExtraIndexUrlDB.url)
            if offset is not None:
                q = q.offset(offset)
            if limit is not None:
                q = q.limit(limit)
            rows = session.exec(q).all()
            return [row.url for row in rows]

    @staticmethod
    def delete_extra_index_url(url: str) -> bool:
        """Delete an extra index URL by URL string."""
        with get_session() as session:
            db_obj = session.exec(
                select(PipExtraIndexUrlDB).where(PipExtraIndexUrlDB.url == url)
            ).first()
            if db_obj:
                session.delete(db_obj)
                session.commit()
                logger.info(f"Deleted extra index URL: {url}")
                return True
            return False

    @staticmethod
    def install(
        spec: str | Path,
        *,
        force: bool = False,
        upgrade: bool = False,
        extra_args: Iterable[str] | None = None,
    ) -> dict[str, object]:
        """
        Install a package using pip.

        Args:
            spec: Package specification or path to install
            force: Force reinstall even if already installed
            upgrade: Upgrade package if already installed
            extra_args: Additional arguments to pass to pip
        """
        PIPService._ensure_pip()
        target = (
            str(spec.expanduser().resolve()) if isinstance(spec, Path) else spec.strip()
        )
        cmd = [sys.executable, "-m", "pip", "install", target]
        if force:
            cmd.append("--force-reinstall")
        if upgrade:
            cmd.append("--upgrade")
        # Add extra index URLs
        cmd.extend(PIPService._get_extra_index_args())

        if extra_args:
            cmd.extend(list(extra_args))

        logger.info(f"Installing package: {target}")
        logger.debug(f"Executing command: {' '.join(cmd)}")

        result = subprocess.run(cmd, capture_output=True, text=True)

        logger.debug(f"pip stdout:\n{result.stdout.strip()}")
        if result.stderr.strip():
            logger.warning(f"pip stderr:\n{result.stderr.strip()}")

        output = _join_output(result.stdout, result.stderr)

        if result.returncode != 0:
            logger.error(f"Installation failed for {target} (code={result.returncode})")
            return {
                "ok": False,
                "target": target,
                "output": output,
            }

        logger.info(f"Successfully installed package: {target}")

        # After a successful install, refresh adapter-related packages so that
        # newly installed adapter versions are picked up without restarting.
        PIPService._reload_adapters_if_needed()

        return {
            "ok": True,
            "target": target,
            "output": f"Successfully installed package: {target}",
        }

    @staticmethod
    def uninstall(
        package_name: str, *, remove_loaded_modules: bool = True
    ) -> dict[str, object]:
        """
        Uninstall a package using pip.

        Args:
            package_name: Name of the package to uninstall
            remove_loaded_modules: Whether to remove loaded modules from memory
        """
        PIPService._ensure_pip()

        # Pre-check if package is installed so that "not installed" is exposed clearly.
        try:
            metadata.distribution(package_name)
        except metadata.PackageNotFoundError:
            logger.warning(f"Cannot uninstall '{package_name}': not installed")
            return {
                "ok": False,
                "target": package_name,
                "output": f"Package '{package_name}' is not installed",
            }
        logger.info(f"Uninstalling package: {package_name}")

        cmd = [sys.executable, "-m", "pip", "uninstall", "-y", package_name]
        logger.debug(f"Executing command: {' '.join(cmd)}")

        result = subprocess.run(cmd, capture_output=True, text=True)

        logger.debug(f"pip stdout:\n{result.stdout.strip()}")
        if result.stderr.strip():
            logger.warning(f"pip stderr:\n{result.stderr.strip()}")

        output = _join_output(result.stdout, result.stderr)

        if result.returncode != 0:
            logger.error(
                f"Uninstallation failed for {package_name} (code={result.returncode})"
            )
            return {
                "ok": False,
                "target": package_name,
                "output": output,
            }

        logger.info(f"Package uninstalled successfully: {package_name}")

        if remove_loaded_modules:
            logger.debug(f"Purging loaded modules for distribution: {package_name}")
            PIPService._purge_modules_by_distribution(package_name)
            logger.info(f"Modules purged for distribution: {package_name}")

        # After a successful uninstall, also refresh adapter-related packages so
        # that in-memory state is consistent with the new environment.
        PIPService._reload_adapters_if_needed()

        return {
            "ok": True,
            "target": package_name,
            "output": f"Package uninstalled successfully: {package_name}",
        }
