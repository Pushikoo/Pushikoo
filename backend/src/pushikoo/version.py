"""One source of truth for the negotiated plugin protocol version."""

from typing import Final

from pushikoo_sdk.models import ProtocolVersion

PROTOCOL_VERSION: Final = "1.1.0"

__all__ = ["PROTOCOL_VERSION", "ProtocolVersion"]
