"""Write the engine's OpenAPI document to a file: python -m engine.export_openapi <path>."""

import json
import sys
from pathlib import Path

from engine.main import app


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("usage: python -m engine.export_openapi <path>")
    path = Path(sys.argv[1])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(app.openapi(), indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
