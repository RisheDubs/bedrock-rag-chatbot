"""Upload every PDF, Markdown and text file in a folder to a running DocuChat instance.

    python scripts/ingest.py sample_docs --url http://localhost:8000 --admin-key change-me
    python scripts/ingest.py ./client-docs --url https://dxxxx.cloudfront.net --admin-key "$KEY"

The admin key can also come from the ADMIN_API_KEY environment variable.
"""

import argparse
import os
import sys
from pathlib import Path

import httpx

EXTENSIONS = {".pdf", ".md", ".markdown", ".txt"}


def main() -> int:
    parser = argparse.ArgumentParser(description="Bulk-upload documents to DocuChat")
    parser.add_argument("folder", type=Path)
    parser.add_argument("--url", default="http://localhost:8000")
    parser.add_argument("--admin-key", default=os.environ.get("ADMIN_API_KEY"))
    args = parser.parse_args()

    if not args.admin_key:
        print("Provide --admin-key or set ADMIN_API_KEY.", file=sys.stderr)
        return 2
    files = sorted(p for p in args.folder.rglob("*") if p.suffix.lower() in EXTENSIONS)
    if not files:
        print(f"No supported files in {args.folder}", file=sys.stderr)
        return 1

    failures = 0
    with httpx.Client(base_url=args.url.rstrip("/"), timeout=300) as client:
        for path in files:
            res = client.post(
                "/api/documents",
                files={"file": (path.name, path.read_bytes())},
                headers={"X-Admin-Key": args.admin_key},
            )
            if res.status_code == 201:
                print(f"indexed   {path.name} ({res.json()['chunk_count']} chunks)")
            elif res.status_code == 409:
                print(f"skipped   {path.name} (already indexed)")
            else:
                failures += 1
                print(f"FAILED    {path.name}: {res.status_code} {res.text[:200]}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
