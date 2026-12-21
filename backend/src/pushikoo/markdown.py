"""Dependency port for the shared SDK markdown implementation.

No parser, renderer, escaping or normalization is implemented in this module. The flow
service in milestone B injects the version-pinned ``pushikoo_sdk.markdown`` adapter here.
"""

from typing import Protocol


class MarkdownBackend(Protocol):
    """Minimal host-facing port; SDK evolution remains authoritative."""

    def normalize_message(self, message: dict, *, allowed_file_ids: set[str]) -> dict:
        """Return the normalized protocol message or raise a typed node error."""
        ...


class MissingMarkdownBackend(RuntimeError):
    """Raised only if the execution layer calls the port before SDK wiring exists."""


def require_markdown_backend(backend: MarkdownBackend | None) -> MarkdownBackend:
    if backend is None:
        raise MissingMarkdownBackend(
            "pushikoo_sdk.markdown must be wired before message normalization"
        )
    return backend
