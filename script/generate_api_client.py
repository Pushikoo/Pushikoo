# /// script
# dependencies = [
#   "requests<3",
#   "rich",
# ]
# ///

import json
from pathlib import Path
import subprocess
from pushikoo.api import app

openapi_file = Path("frontend/openapi.json")
openapi_file.touch(exist_ok=True)
openapi_file.write_text(json.dumps(app.openapi()), encoding="utf-8")
subprocess.check_call(["pnpm", "generate-client"], cwd="frontend", shell=True)
