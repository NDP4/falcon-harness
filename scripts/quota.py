#!/usr/bin/env python3
"""Falcon Quota & Stats collector — reads live `agy usage` and `opencode stats`."""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import falcon_core as fc  # noqa: E402


def parse_agy_usage() -> dict:
    res = fc.run_cmd(["agy", "usage"], timeout=15)
    quotas = []
    if res.returncode == 0:
        for line in res.stdout.splitlines():
            parts = line.split("\t")
            if len(parts) < 3:
                continue
            model_group = parts[0].strip()
            window = parts[1].strip()
            pct_raw = parts[2].strip().replace("%", "")
            reset_iso = parts[3].strip() if len(parts) >= 4 else ""
            try:
                pct = float(pct_raw)
            except ValueError:
                pct = 0.0
            quotas.append({
                "group": model_group,
                "window": window,
                "remaining_pct": pct,
                "used_pct": max(0.0, round(100.0 - pct, 1)),
                "reset_at": reset_iso,
                "reset_label": fc.fmt_duration_until(reset_iso) if reset_iso else "-",
            })
    return {"ok": res.returncode == 0, "items": quotas, "error": res.stderr.strip()[:200] if res.returncode != 0 else ""}


def parse_opencode_stats() -> dict:
    res = fc.run_cmd(["opencode", "stats"], timeout=15)
    sessions = 0
    messages = 0
    cost_usd = 0.0
    if res.returncode == 0:
        txt = res.stdout
        m_sess = re.search(r"sessions\s+([\d,]+)", txt, re.IGNORECASE)
        if m_sess:
            sessions = int(m_sess.group(1).replace(",", ""))
        m_msg = re.search(r"messages\s+([\d,]+)", txt, re.IGNORECASE)
        if m_msg:
            messages = int(m_msg.group(1).replace(",", ""))
        m_cost = re.search(r"\$([\d,.]+)", txt)
        if m_cost:
            try:
                cost_usd = float(m_cost.group(1).replace(",", ""))
            except ValueError:
                pass
    return {
        "ok": res.returncode == 0,
        "sessions": sessions,
        "messages": messages,
        "cost_usd": cost_usd,
    }


def refresh_metrics() -> dict:
    existing = fc.read_json(fc.METRICS_FILE, {})
    if not isinstance(existing, dict):
        existing = {}
    agy_q = parse_agy_usage()
    oc_s = parse_opencode_stats()
    existing["updated_at"] = fc.now_iso()
    existing["agy_quota"] = agy_q
    existing["opencode_stats"] = oc_s
    existing.setdefault("permission_hooks", [])
    existing.setdefault("daily_cost", [])
    existing.setdefault("health_checks", [])

    # Record today's health check snapshot
    today = fc.now_local().strftime("%Y-%m-%d")
    health = existing["health_checks"]
    ok_check = agy_q["ok"] or oc_s["ok"]
    entry = next((h for h in health if h.get("date") == today), None)
    if not entry:
        health.append({"date": today, "ok": 1 if ok_check else 0, "fail": 0 if ok_check else 1})
    else:
        if ok_check:
            entry["ok"] = int(entry.get("ok", 0)) + 1
        else:
            entry["fail"] = int(entry.get("fail", 0)) + 1
    existing["health_checks"] = health[-60:]

    fc.write_json(fc.METRICS_FILE, existing)
    return existing


def main() -> None:
    p = argparse.ArgumentParser(description="Falcon Quota & Stats Collector")
    p.add_argument("--refresh", action="store_true")
    args = p.parse_args()
    if args.refresh or not fc.METRICS_FILE.exists():
        data = refresh_metrics()
    else:
        data = fc.read_json(fc.METRICS_FILE, {})
    fc.safe_print_json(data)


if __name__ == "__main__":
    main()
