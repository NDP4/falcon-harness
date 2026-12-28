#!/usr/bin/env python3
"""Falcon Permission Hook Logger — tracks IZIN count and median answer time."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import falcon_core as fc  # noqa: E402


def main() -> None:
    p = argparse.ArgumentParser(description="Falcon Permission Hook Logger")
    p.add_argument("worker")
    p.add_argument("--action", default="ask", choices=["ask", "allow", "deny"])
    p.add_argument("--wait-sec", type=float, default=0.0)
    p.add_argument("--summary", default="")
    args = p.parse_args()

    with fc.file_lock("metrics"):
        data = fc.read_json(fc.METRICS_FILE, {})
        if not isinstance(data, dict):
            data = {}
        hooks = data.setdefault("permission_hooks", [])
        hooks.insert(0, {
            "ts": fc.now_iso(),
            "date": fc.now_local().strftime("%Y-%m-%d"),
            "worker": args.worker,
            "action": args.action,
            "wait_sec": round(args.wait_sec, 1),
            "summary": fc.sanitize_text(args.summary)[:200],
        })
        data["permission_hooks"] = hooks[:500]
        fc.write_json(fc.METRICS_FILE, data)
    fc.safe_print_json({"ok": True, "count": len(data["permission_hooks"])})


if __name__ == "__main__":
    main()
