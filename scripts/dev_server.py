"""Run the app locally with demo defaults (offline models, in-memory store, sample docs).

    python scripts/dev_server.py            # http://localhost:8010
    python scripts/dev_server.py --port 9000

Any setting in .env or the environment overrides these defaults.
"""

import argparse
import os
import sys
from pathlib import Path

import uvicorn

ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8010)))
    parser.add_argument("--reload", action="store_true")
    args = parser.parse_args()

    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT))
    os.environ.setdefault("SEED_DOCS_DIR", str(ROOT / "sample_docs"))
    os.environ.setdefault("ADMIN_API_KEY", "change-me-local-admin-key")
    uvicorn.run(
        "app.main:app", host="127.0.0.1", port=args.port, reload=args.reload, server_header=False
    )


if __name__ == "__main__":
    main()
