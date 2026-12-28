#!/usr/bin/env python3
"""Falcon Inbox CLI — triage items, worker decision auto-sync, enrichment, snooze, and reply."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import falcon_core as fc  # noqa: E402


def _load() -> dict:
    data = fc.read_json(fc.INBOX_FILE, None)
    if not isinstance(data, dict):
        return {"next_id": 1, "items": []}
    data.setdefault("next_id", 1)
    data.setdefault("items", [])
    # Auto-unsnooze due items
    now = fc.now_utc()
    changed = False
    for it in data["items"]:
        if it.get("status") == "snoozed" and it.get("snooze_until"):
            due = fc.parse_iso(it["snooze_until"])
            if due and due <= now:
                it["status"] = "open"
                it["status_note"] = "Snooze selesai — perlu ditanggapi"
                it["snooze_until"] = None
                changed = True
    if changed:
        fc.write_json(fc.INBOX_FILE, data)
    return data


def _save(data: dict) -> None:
    fc.write_json(fc.INBOX_FILE, data)


def _find(data: dict, item_id: str) -> dict | None:
    want = item_id.strip().lower()
    for it in data["items"]:
        if it["id"].lower() == want:
            return it
    return None


def upsert_worker_decision(
    worker_name: str,
    question: str,
    context: str = "",
    options: list[str] | None = None,
    links: list[dict] | None = None,
    pr_ref: str = "",
) -> dict:
    """Create or update an open decision item in Inbox when a worker asks for Boss's decision."""
    slug = fc.normalize_worker_name(worker_name)
    now = fc.now_iso()
    clean_opts = [fc.sanitize_text(o.strip()) for o in (options or []) if o and o.strip()]
    if not clean_opts:
        clean_opts = fc.extract_options_from_text(f"{question}\n{context}")
    clean_links = list(links or [])
    if not clean_links:
        clean_links = fc.extract_links_from_text(f"{question}\n{context}", pr_ref=pr_ref)

    with fc.file_lock("inbox"):
        data = _load()
        existing = next(
            (it for it in data["items"] if it.get("tracker") == slug and it.get("kind") == "decision" and it.get("status") == "open"),
            None,
        )
        if existing:
            existing["ask"] = fc.sanitize_text(question.strip())
            if context:
                existing["context"] = fc.sanitize_text(context.strip())
            if clean_opts:
                existing["options"] = clean_opts
            if clean_links:
                existing["links"] = clean_links
            existing["status_note"] = "Lengkap, menunggu pilihan Bos" if existing.get("options") else "Menunggu putusan Bos"
            existing["updated_at"] = now
            existing["history"].insert(0, {"ts": now, "action": "updated", "detail": f"putusan diperbarui oleh w-{slug}" + (f" ({len(clean_opts)} opsi)" if clean_opts else "")})
            _save(data)
            return existing

        item_id = f"i{data['next_id']}"
        data["next_id"] += 1
        item = {
            "id": item_id,
            "title": f"{slug}: {fc.sanitize_text(question.strip())[:90]}",
            "kind": "decision",
            "urgency": "today",
            "status": "open",
            "status_note": "Lengkap, menunggu pilihan Bos" if clean_opts else "Menunggu putusan Bos",
            "source": "Worker",
            "from": f"w-{slug}",
            "ask": fc.sanitize_text(question.strip()),
            "context": fc.sanitize_text(context.strip()),
            "links": clean_links,
            "options": clean_opts,
            "chosen_option": "",
            "tracker": slug,
            "snooze_until": None,
            "note_only": False,
            "created_at": now,
            "updated_at": now,
            "closed_at": None,
            "last_sent_at": None,
            "last_sent_label": "",
            "history": [
                {"ts": now, "action": "added", "detail": f"putusan diminta oleh w-{slug}" + (f" ({len(clean_opts)} opsi)" if clean_opts else "")}
            ],
        }
        data["items"].insert(0, item)
        _save(data)
    fc.append_event("inbox.worker_decision", f"[{item['id']}] w-{slug}: {question[:100]}", {"id": item["id"], "worker": slug, "options_count": len(clean_opts)})
    return item


def resolve_worker_decisions(worker_name: str, note: str = "Putusan terjawab") -> None:
    slug = fc.normalize_worker_name(worker_name)
    now = fc.now_iso()
    with fc.file_lock("inbox"):
        data = _load()
        changed = False
        for it in data["items"]:
            if it.get("tracker") == slug and it.get("kind") == "decision" and it.get("status") == "open":
                it["status"] = "done"
                it["closed_at"] = now
                it["updated_at"] = now
                it["status_note"] = note
                it["history"].insert(0, {"ts": now, "action": "done", "detail": note})
                changed = True
        if changed:
            _save(data)


def add_item(
    title: str,
    *,
    kind: str = "todo",
    urgency: str = "normal",
    source: str = "Chat · Herdr · Tangkap Cepat",
    sender: str = "boss",
    ask: str = "",
    context: str = "",
    links: list[dict] | None = None,
    options: list[str] | None = None,
    tracker: str = "",
    note_only: bool = False,
    notify_falcon: bool = True,
    snooze_until: str | None = None,
) -> dict:
    auto_snooze, _ = fc.parse_snooze(title)
    final_snooze = snooze_until or auto_snooze
    now = fc.now_iso()
    coord = fc.get_coordinator_name()

    with fc.file_lock("inbox"):
        data = _load()
        item_id = f"i{data['next_id']}"
        data["next_id"] += 1
        item = {
            "id": item_id,
            "title": fc.sanitize_text(title.strip()),
            "kind": kind,
            "urgency": urgency,
            "status": "snoozed" if final_snooze else "open",
            "status_note": (
                "Catatan tersimpan" if note_only
                else f"Di-snooze sampai {fc.fmt_short_ts(final_snooze)}" if final_snooze
                else f"{coord.capitalize()} lagi melengkapi" if notify_falcon
                else "Menunggu ditanggapi"
            ),
            "source": source,
            "from": sender,
            "ask": fc.sanitize_text(ask.strip()),
            "context": fc.sanitize_text(context.strip()),
            "links": links or [],
            "options": options or [],
            "chosen_option": "",
            "tracker": fc.normalize_worker_name(tracker) if tracker else "",
            "snooze_until": final_snooze,
            "note_only": note_only,
            "created_at": now,
            "updated_at": now,
            "closed_at": None,
            "last_sent_at": None,
            "last_sent_label": "",
            "history": [
                {"ts": now, "action": "added", "detail": "added"}
            ],
        }
        if notify_falcon and not note_only:
            item["history"].insert(0, {"ts": now, "action": "enrich_req", "detail": f"📝 {coord.capitalize()} lagi melengkapi"})
        data["items"].insert(0, item)
        _save(data)

    fc.append_event("inbox.added", f"[{item_id}] {item['title']}", {"id": item_id, "kind": kind, "urgency": urgency})

    send_res = {"ok": False, "sent": False, "skipped": True}
    if notify_falcon and not note_only:
        msg = fc.guard_message(
            f"[Inbox {item_id}] lengkapi: {item['title']} | konteks: repo ~/falcon",
            [
                f"Jenis: {kind} | Urgensi: {urgency} | Sumber: {source}",
                f"Terkait tracker: {item['tracker']}" if item["tracker"] else "",
                f"Konteks awal: {context}" if context else "",
                f"Wajib jalankan: python3 -I {fc.FALCON_HOME}/scripts/inbox.py enrich {item_id} --title \"...\" --ask \"...\" --context \"...\" --option \"a: ...\" --option \"b: ...\" --option \"c: simpan dulu\"",
            ],
        )
        send_res = fc.send_to_coordinator(msg, timeout=20, dispatch_key=f"inbox:{item_id}")
        sent_ts = fc.now_iso()
        with fc.file_lock("inbox"):
            data = _load()
            it = _find(data, item_id)
            if it:
                it["last_sent_at"] = sent_ts
                it["last_sent_label"] = f"Terkirim ke {coord.capitalize()} {fc.fmt_clock_ts(sent_ts)} ✓" if send_res["ok"] else "Menunggu Falcon siap"
                it["history"].insert(0, {
                    "ts": sent_ts,
                    "action": "sent",
                    "detail": f"dikirim ke {coord.capitalize()}: [Inbox {item_id}] lengkapi: {item['title'][:80]}" + ("" if send_res["ok"] else " (gagal kirim)"),
                })
                _save(data)
    return {"item": item, "dispatch": send_res}


def cmd_add(args: argparse.Namespace) -> None:
    links = []
    for raw in args.link or []:
        if "|" in raw:
            label, url = raw.split("|", 1)
            links.append({"label": label.strip(), "url": url.strip()})
        else:
            links.append({"label": raw.strip(), "url": raw.strip()})
    if not links:
        links = fc.extract_links_from_text(f"{args.title}\n{args.ask}\n{args.context}")
    opts = list(args.option or [])
    if not opts:
        opts = fc.extract_options_from_text(f"{args.ask}\n{args.context}")
    res = add_item(
        args.title,
        kind=args.kind,
        urgency="urgent" if args.urgent else args.urgency,
        source=args.source,
        sender=args.sender,
        ask=args.ask,
        context=args.context,
        links=links,
        options=opts,
        tracker=args.tracker,
        note_only=args.note_only,
        notify_falcon=not args.no_notify and not args.note_only,
    )
    fc.safe_print_json(res)


def cmd_list(args: argparse.Namespace) -> None:
    data = _load()
    items = data["items"]
    if args.open:
        items = [it for it in items if it["status"] in ("open", "snoozed")]
    if args.kind:
        items = [it for it in items if it["kind"] == args.kind]
    if args.json:
        fc.safe_print_json(items)
        return
    for it in items:
        print(f"{it['id']:>4}  [{it['status']:<7}] [{it['kind']:<8}] [{it['urgency']:<6}] {it['title']}")


def cmd_show(args: argparse.Namespace) -> None:
    data = _load()
    it = _find(data, args.id)
    if not it:
        print(json.dumps({"error": f"inbox item {args.id} tidak ditemukan"}), file=sys.stderr)
        sys.exit(1)
    fc.safe_print_json(it)


def cmd_enrich(args: argparse.Namespace) -> None:
    now = fc.now_iso()
    coord = fc.get_coordinator_name().capitalize()
    with fc.file_lock("inbox"):
        data = _load()
        it = _find(data, args.id)
        if not it:
            print(json.dumps({"error": f"inbox item {args.id} tidak ditemukan"}), file=sys.stderr)
            sys.exit(1)
        changed = []
        if args.title:
            it["title"] = fc.sanitize_text(args.title.strip())
            changed.append("title")
        if args.ask is not None:
            it["ask"] = fc.sanitize_text(args.ask.strip())
            changed.append("ask")
        if args.context is not None:
            it["context"] = fc.sanitize_text(args.context.strip())
            changed.append("context")
        if args.kind:
            it["kind"] = args.kind
            changed.append("kind")
        if args.urgency:
            it["urgency"] = args.urgency
            changed.append("urgency")
        if args.tracker:
            it["tracker"] = fc.normalize_worker_name(args.tracker)
            changed.append("tracker")
        if args.source:
            it["source"] = args.source.strip()
            changed.append("source")
        if args.link:
            links = []
            for raw in args.link:
                if "|" in raw:
                    label, url = raw.split("|", 1)
                    links.append({"label": label.strip(), "url": url.strip()})
                else:
                    links.append({"label": raw.strip(), "url": raw.strip()})
            it["links"] = links
            changed.append("links")
        if args.option:
            it["options"] = [fc.sanitize_text(o.strip()) for o in args.option if o.strip()]
            changed.append("options")
        it["status_note"] = "Lengkap, menunggu pilihan Bos" if it["options"] else "Lengkap, menunggu tanggapan Bos"
        it["updated_at"] = now
        it["history"].insert(0, {"ts": now, "action": "ready", "detail": it["status_note"]})
        it["history"].insert(1, {
            "ts": now,
            "action": "enriched",
            "detail": f"updated {', '.join(sorted(changed))}; Dilengkapi {coord}",
        })
        _save(data)
    fc.append_event("inbox.enriched", f"[{args.id}] dilengkapi {coord}", {"id": args.id, "fields": changed})
    fc.safe_print_json(it)


def cmd_choose(args: argparse.Namespace) -> None:
    now = fc.now_iso()
    coord = fc.get_coordinator_name()
    with fc.file_lock("inbox"):
        data = _load()
        it = _find(data, args.id)
        if not it:
            print(json.dumps({"error": f"inbox item {args.id} tidak ditemukan"}), file=sys.stderr)
            sys.exit(1)
        choice_text = args.choice.strip()
        links_str = " · ".join(f"{l.get('label','')} {l.get('url','')}".strip() for l in it.get("links", []))
        opts_str = " / ".join(it.get("options", []))
        msg = fc.guard_message(
            f"[Inbox {it['id']}] pilih: {choice_text}",
            [
                f"Item: {it['title']} | {it['kind']}, {it['urgency']} | dari {it['from']} | sumber {it['source']}",
                f"Diminta: {it['ask']}" if it.get("ask") else "",
                f"Pilihan: {opts_str}" if opts_str else "",
                f"Link: {links_str}" if links_str else "",
                f"Terkait: {it['tracker']}" if it.get("tracker") else "",
                f"Detail lengkap: python3 -I {fc.FALCON_HOME}/scripts/inbox.py show {it['id']}",
            ],
        )
        send_res = fc.send_to_coordinator(msg, timeout=20, dispatch_key=f"inbox:{it['id']}")
        it["chosen_option"] = choice_text
        it["last_sent_at"] = now
        it["last_sent_label"] = f"Terkirim ke {coord.capitalize()} {fc.fmt_clock_ts(now)} ✓" if send_res["ok"] else "Gagal kirim ke Falcon"
        it["updated_at"] = now
        it["status_note"] = f"Dipilih: {choice_text}"
        it["history"].insert(0, {
            "ts": now,
            "action": "chosen",
            "detail": f"dikirim ke {coord.capitalize()}: pilih: {choice_text}" + ("" if send_res["ok"] else " (gagal)"),
        })
        _save(data)
    fc.append_event("inbox.chosen", f"[{args.id}] {choice_text}", {"id": args.id, "sent": send_res["ok"]})
    fc.safe_print_json({"item": it, "dispatch": send_res})


def cmd_reply(args: argparse.Namespace) -> None:
    now = fc.now_iso()
    coord = fc.get_coordinator_name()
    with fc.file_lock("inbox"):
        data = _load()
        it = _find(data, args.id)
        if not it:
            print(json.dumps({"error": f"inbox item {args.id} tidak ditemukan"}), file=sys.stderr)
            sys.exit(1)
        text = fc.sanitize_text(args.message.strip())
        msg = fc.guard_message(
            f"[Inbox {it['id']}] {text}",
            [
                f"Item: {it['title']} | {it['kind']}, {it['urgency']} | sumber {it['source']}",
                f"Terkait: {it['tracker']}" if it.get("tracker") else "",
                f"Detail lengkap: python3 -I {fc.FALCON_HOME}/scripts/inbox.py show {it['id']}",
            ],
        )
        send_res = fc.send_to_coordinator(msg, timeout=20, dispatch_key=f"inbox:{it['id']}")
        it["last_sent_at"] = now
        it["last_sent_label"] = f"Terkirim ke {coord.capitalize()} {fc.fmt_clock_ts(now)} ✓" if send_res["ok"] else "Gagal kirim ke Falcon"
        it["updated_at"] = now
        it["history"].insert(0, {
            "ts": now,
            "action": "reply",
            "detail": f"dikirim ke {coord.capitalize()}: {text[:120]}",
        })
        _save(data)
    fc.append_event("inbox.reply", f"[{args.id}] {text[:120]}", {"id": args.id, "sent": send_res["ok"]})
    fc.safe_print_json({"item": it, "dispatch": send_res})


def cmd_close(args: argparse.Namespace, new_status: str) -> None:
    now = fc.now_iso()
    with fc.file_lock("inbox"):
        data = _load()
        it = _find(data, args.id)
        if not it:
            print(json.dumps({"error": f"inbox item {args.id} tidak ditemukan"}), file=sys.stderr)
            sys.exit(1)
        it["status"] = new_status
        it["closed_at"] = now
        it["updated_at"] = now
        it["status_note"] = args.note or ("Selesai" if new_status == "done" else "Di-drop")
        it["history"].insert(0, {"ts": now, "action": new_status, "detail": it["status_note"]})
        _save(data)
    fc.append_event(f"inbox.{new_status}", f"[{args.id}] {it['title']}", {"id": args.id})
    fc.safe_print_json(it)


def cmd_snooze(args: argparse.Namespace) -> None:
    when_iso, _ = fc.parse_snooze(args.when)
    if not when_iso:
        when_iso = args.when
    now = fc.now_iso()
    with fc.file_lock("inbox"):
        data = _load()
        it = _find(data, args.id)
        if not it:
            print(json.dumps({"error": f"inbox item {args.id} tidak ditemukan"}), file=sys.stderr)
            sys.exit(1)
        it["status"] = "snoozed"
        it["snooze_until"] = when_iso
        it["status_note"] = f"Di-snooze sampai {fc.fmt_short_ts(when_iso)}"
        it["updated_at"] = now
        it["history"].insert(0, {"ts": now, "action": "snooze", "detail": it["status_note"]})
        _save(data)
    fc.safe_print_json(it)


def main() -> None:
    p = argparse.ArgumentParser(description="Falcon Inbox CLI")
    sub = p.add_subparsers(dest="cmd", required=True)

    pa = sub.add_parser("add")
    pa.add_argument("title")
    pa.add_argument("--kind", default="todo", choices=["todo", "decision", "review", "info"])
    pa.add_argument("--urgency", default="normal", choices=["normal", "today", "urgent"])
    pa.add_argument("--urgent", action="store_true")
    pa.add_argument("--source", default="Chat · Herdr · Tangkap Cepat")
    pa.add_argument("--sender", default="boss")
    pa.add_argument("--ask", default="")
    pa.add_argument("--context", default="")
    pa.add_argument("--link", action="append", help="label|url")
    pa.add_argument("--option", action="append")
    pa.add_argument("--tracker", default="")
    pa.add_argument("--note-only", action="store_true")
    pa.add_argument("--no-notify", action="store_true")
    pa.set_defaults(func=cmd_add)

    pl = sub.add_parser("list")
    pl.add_argument("--open", action="store_true")
    pl.add_argument("--kind", default="")
    pl.add_argument("--json", action="store_true")
    pl.set_defaults(func=cmd_list)

    ps = sub.add_parser("show")
    ps.add_argument("id")
    ps.set_defaults(func=cmd_show)

    pe = sub.add_parser("enrich")
    pe.add_argument("id")
    pe.add_argument("--title")
    pe.add_argument("--ask")
    pe.add_argument("--context")
    pe.add_argument("--kind", choices=["todo", "decision", "review", "info"])
    pe.add_argument("--urgency", choices=["normal", "today", "urgent"])
    pe.add_argument("--tracker")
    pe.add_argument("--source")
    pe.add_argument("--link", action="append")
    pe.add_argument("--option", action="append")
    pe.set_defaults(func=cmd_enrich)

    pc = sub.add_parser("choose")
    pc.add_argument("id")
    pc.add_argument("choice")
    pc.set_defaults(func=cmd_choose)

    pr = sub.add_parser("reply")
    pr.add_argument("id")
    pr.add_argument("message")
    pr.set_defaults(func=cmd_reply)

    pz = sub.add_parser("snooze")
    pz.add_argument("id")
    pz.add_argument("when")
    pz.set_defaults(func=cmd_snooze)

    pd = sub.add_parser("done")
    pd.add_argument("id")
    pd.add_argument("--note", default="")
    pd.set_defaults(func=lambda a: cmd_close(a, "done"))

    px = sub.add_parser("drop")
    px.add_argument("id")
    px.add_argument("--note", default="")
    px.set_defaults(func=lambda a: cmd_close(a, "dropped"))

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
