"""Export the FastAPI contract, or fail if the checked-in snapshot is stale."""

import argparse
import json
from pathlib import Path

from pushikoo.app import app

OUTPUT = Path(__file__).resolve().parents[1] / "openapi.json"


def rendered():
    return json.dumps(app.openapi(), indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    value = rendered()
    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_text(encoding="utf-8") != value:
            parser.error("openapi.json is stale; run python scripts/export_openapi.py")
    else:
        OUTPUT.write_text(value, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
