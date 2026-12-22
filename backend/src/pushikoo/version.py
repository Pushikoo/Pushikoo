"""Host release version and the negotiated plugin protocol version."""

import os
from typing import Final

from pushikoo_sdk import PROTOCOL_VERSION
from pushikoo_sdk.models import ProtocolVersion

# The image build sets this from the release tag; source checkouts have no release version.
HOST_VERSION: Final = os.getenv("PUSHIKOO_VERSION") or "0.0.0+local"

__all__ = ["HOST_VERSION", "PROTOCOL_VERSION", "ProtocolVersion"]
