#!/usr/bin/env python3
"""Falcon Notification CLI — Telegram Bot & Discord Webhook (graceful no-op if unconfigured)."""
from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import falcon_core as fc  # noqa: E402


def send_telegram(text: str) -> dict:
    token = fc.get_conf("TELEGRAM_BOT_TOKEN")
    chat_id = fc.get_conf("TELEGRAM_CHAT_ID")
    if not token or not chat_id:
        return {"ok": False, "skipped": True, "reason": "TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID belum diisi di ~/falcon/.env"}
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    payload = json.dumps({
        "chat_id": chat_id,
        "text": fc.sanitize_text(text)[:4000],
        "disable_web_page_preview": True,
    }).encode("utf-8")
    req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = json.loads(resp.read().decode("utf-8", errors="ignore"))
            fc.append_event("notify.telegram", text[:120], {"ok": bool(body.get("ok"))})
            return {"ok": bool(body.get("ok")), "result": body.get("result", {}).get("message_id")}
    except Exception as exc:
        return {"ok": False, "error": str(exc)[:200]}


def send_discord(text: str, *, username: str = "Falcon Harness") -> dict:
    webhook = fc.get_conf("DISCORD_WEBHOOK_URL")
    if not webhook:
        return {"ok": False, "skipped": True, "reason": "DISCORD_WEBHOOK_URL belum diisi di ~/falcon/.env"}
    payload = json.dumps({
        "username": username,
        "content": fc.sanitize_text(text)[:1900],
    }).encode("utf-8")
    req = urllib.request.Request(webhook, data=payload, headers={"Content-Type": "application/json", "User-Agent": "FalconHarness/1.0"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            ok = 200 <= resp.status < 300
            fc.append_event("notify.discord", text[:120], {"ok": ok})
            return {"ok": ok, "status": resp.status}
    except Exception as exc:
        return {"ok": False, "error": str(exc)[:200]}


def main() -> None:
    p = argparse.ArgumentParser(description="Falcon Notification CLI")
    sub = p.add_subparsers(dest="channel", required=True)

    pt = sub.add_parser("telegram")
    pt.add_argument("message")

    pd = sub.add_parser("discord")
    pd.add_argument("message")

    ps = sub.add_parser("status")

    args = p.parse_args()
    if args.channel == "status":
        fc.safe_print_json({
            "telegram_configured": bool(fc.get_conf("TELEGRAM_BOT_TOKEN") and fc.get_conf("TELEGRAM_CHAT_ID")),
            "discord_configured": bool(fc.get_conf("DISCORD_WEBHOOK_URL")),
            "env_file": str(fc.ENV_FILE),
            "env_exists": fc.ENV_FILE.exists(),
        })
    elif args.channel == "telegram":
        fc.safe_print_json(send_telegram(args.message))
    elif args.channel == "discord":
        fc.safe_print_json(send_discord(args.message))


if __name__ == "__main__":
    main()
