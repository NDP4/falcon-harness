#!/usr/bin/env python3
"""Falcon Tracker CLI — normalized worker names, auto-linked Inbox decisions, phases, and history."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import falcon_core as fc  # noqa: E402
import inbox  # noqa: E402


def _load() -> dict:
    data = fc.read_json(fc.TRACKER_FILE, None)
    if not isinstance(data, dict):
        return {"items": {}}
    data.setdefault("items", {})
    return data


def _save(data: dict) -> None:
    fc.write_json(fc.TRACKER_FILE, data)


def _new_item(
    name: str,
    summary: str,
    *,
    kind: str = "code",
    repo: str = "",
    engine: str = "agy",
    account: str = "personal",
    branch: str = "",
    base_branch: str = "main",
    worktree: str = "",
    origin_task: str = "",
) -> dict:
    now = fc.now_iso()
    slug = fc.normalize_worker_name(name)
    return {
        "name": slug,
        "summary": fc.sanitize_text(summary or slug),
        "kind": kind,
        "status": "queued",
        "phase": "build",
        "next": "Menunggu mulai",
        "decision": "",
        "report": "",
        "origin_task": fc.sanitize_text(origin_task)[:400],
        "origin_at": now,
        "repo": repo,
        "engine": engine,
        "account": account,
        "branch": branch,
        "base_branch": base_branch or "main",
        "worktree": worktree,
        "pr_ref": "",
        "cost_usd": 0.0,
        "context_pct": 0.0,
        "context_label": "",
        "worker": {},
        "created_at": now,
        "updated_at": now,
        "last_report_at": None,
        "closed_at": None,
        "history": [
            {"ts": now, "action": "added", "detail": fc.sanitize_text(summary or slug)}
        ],
    }


def upsert_progress(
    raw_name: str,
    message: str,
    *,
    phase: str | None = None,
    next_step: str | None = None,
    status: str | None = None,
    decision: str | None = None,
    report: str | None = None,
    pr_ref: str | None = None,
    options: list[str] | None = None,
    links: list[dict] | None = None,
    cost_usd: float | None = None,
    context_pct: float | None = None,
    context_label: str | None = None,
) -> dict:
    name = fc.normalize_worker_name(raw_name)
    now = fc.now_iso()
    msg = fc.sanitize_text(message.strip())
    cleared_decision = False
    new_decision = ""

    with fc.file_lock("tracker"):
        data = _load()
        it = data["items"].get(name)
        if not it:
            it = _new_item(name, msg)
            data["items"][name] = it
        if phase in ("build", "ship"):
            it["phase"] = phase
        if next_step is not None:
            it["next"] = fc.sanitize_text(next_step.strip())
        if decision is not None:
            it["decision"] = fc.sanitize_text(decision.strip())
            if it["decision"]:
                it["status"] = "needs_decision"
                new_decision = it["decision"]
        if status in ("queued", "working", "needs_decision", "idle"):
            it["status"] = status
            if status == "working" and not decision:
                if it.get("decision"):
                    cleared_decision = True
                it["decision"] = ""
        elif not decision and it["status"] == "queued":
            it["status"] = "working"
        if report is not None:
            it["report"] = fc.sanitize_text(report.strip())
            it["last_report_at"] = now
            it["history"].insert(0, {"ts": now, "action": "report", "detail": it["report"][:240]})
        if pr_ref is not None:
            it["pr_ref"] = pr_ref.strip()
        if cost_usd is not None:
            it["cost_usd"] = round(float(cost_usd), 4)
        if context_pct is not None:
            it["context_pct"] = round(float(context_pct), 1)
        if context_label is not None:
            it["context_label"] = context_label.strip()
        it["updated_at"] = now
        detail = f"{msg} (phase={it['phase']}, next={it['next']}, status={it['status']})"
        it["history"].insert(0, {"ts": now, "action": "progress", "detail": detail})
        it["history"] = it["history"][:80]
        _save(data)

    if new_decision:
        inbox.upsert_worker_decision(
            name,
            new_decision,
            context=report or msg,
            options=options,
            links=links,
            pr_ref=it.get("pr_ref", ""),
        )
    elif cleared_decision:
        inbox.resolve_worker_decisions(name, note="Worker lanjut bekerja")

    fc.append_event("tracker.progress", f"[{name}] {msg}", {"item": name, "status": it["status"], "phase": it["phase"]})
    return it


def register_worker(
    raw_name: str,
    worker_meta: dict,
    *,
    summary: str = "",
    repo: str = "",
    engine: str = "agy",
    branch: str = "",
    base_branch: str = "main",
    worktree: str = "",
    kind: str = "code",
    origin_task: str = "",
) -> dict:
    name = fc.normalize_worker_name(raw_name)
    now = fc.now_iso()
    with fc.file_lock("tracker"):
        data = _load()
        it = data["items"].get(name)
        if not it:
            it = _new_item(
                name, summary or f"Worker siaga {name}",
                kind=kind, repo=repo, engine=engine,
                branch=branch, base_branch=base_branch, worktree=worktree,
                origin_task=origin_task,
            )
            data["items"][name] = it
        else:
            if summary:
                it["summary"] = fc.sanitize_text(summary)
            if repo:
                it["repo"] = repo
            if engine:
                it["engine"] = engine
            if branch:
                it["branch"] = branch
            if base_branch:
                it["base_branch"] = base_branch
            if worktree:
                it["worktree"] = worktree
            if kind:
                it["kind"] = kind
            if origin_task:
                it["origin_task"] = fc.sanitize_text(origin_task)[:400]
                it["origin_at"] = now
        it["worker"] = worker_meta
        it["status"] = "working"
        it["updated_at"] = now
        it["history"].insert(0, {"ts": now, "action": "worker", "detail": json.dumps(worker_meta, ensure_ascii=False)})
        _save(data)
    fc.append_event("tracker.worker", f"[{name}] spawned ({engine})", {"item": name, "engine": engine})
    return it


def cmd_add(args: argparse.Namespace) -> None:
    name = fc.normalize_worker_name(args.name)
    with fc.file_lock("tracker"):
        data = _load()
        it = _new_item(
            name, args.summary,
            kind=args.kind, repo=args.repo, engine=args.engine,
            branch=args.branch, worktree=args.worktree,
        )
        data["items"][name] = it
        _save(data)
    fc.safe_print_json(it)


def cmd_progress(args: argparse.Namespace) -> None:
    links = []
    for raw in args.link or []:
        if "|" in raw:
            label, url = raw.split("|", 1)
            links.append({"label": label.strip(), "url": url.strip()})
        else:
            links.append({"label": raw.strip(), "url": raw.strip()})
    it = upsert_progress(
        args.name,
        args.message,
        phase=args.phase,
        next_step=args.next,
        status=args.status,
        decision=args.decision,
        report=args.report,
        pr_ref=args.pr,
        options=args.option or None,
        links=links or None,
        cost_usd=args.cost,
        context_pct=args.context_pct,
        context_label=args.context_label,
    )
    fc.safe_print_json(it)


def cmd_set(args: argparse.Namespace) -> None:
    name = fc.normalize_worker_name(args.name)
    now = fc.now_iso()
    with fc.file_lock("tracker"):
        data = _load()
        it = data["items"].get(name)
        if not it:
            print(json.dumps({"error": f"tracker item {name} tidak ditemukan"}), file=sys.stderr)
            sys.exit(1)
        notes = []
        for field in ("status", "phase", "next", "repo", "engine", "account", "branch", "worktree", "pr_ref", "kind", "summary", "decision"):
            val = getattr(args, field, None)
            if val is not None:
                it[field] = fc.sanitize_text(val) if isinstance(val, str) else val
                notes.append(f"{field}={val}")
        if args.cost is not None:
            it["cost_usd"] = round(float(args.cost), 4)
            notes.append(f"cost={args.cost}")
        it["updated_at"] = now
        it["history"].insert(0, {"ts": now, "action": "set", "detail": ", ".join(notes)})
        _save(data)
    if getattr(args, "status", None) == "working" and not it.get("decision"):
        inbox.resolve_worker_decisions(name)
    fc.safe_print_json(it)


def cmd_show(args: argparse.Namespace) -> None:
    name = fc.normalize_worker_name(args.name)
    data = _load()
    it = data["items"].get(name)
    if not it:
        print(json.dumps({"error": f"tracker item {name} tidak ditemukan"}), file=sys.stderr)
        sys.exit(1)
    fc.safe_print_json(it)


def cmd_list(args: argparse.Namespace) -> None:
    data = _load()
    items = list(data["items"].values())
    if args.open:
        items = [i for i in items if i["status"] not in ("done", "dropped")]
    items.sort(key=lambda x: x.get("updated_at", ""), reverse=True)
    if args.json:
        fc.safe_print_json(items)
        return
    for it in items:
        print(f"{it['name']:<24} [{it['engine']:<8}] [{it['phase']:<5}] [{it['status']:<14}] {it['summary'][:60]}")


def cmd_close(args: argparse.Namespace, new_status: str) -> None:
    name = fc.normalize_worker_name(args.name)
    now = fc.now_iso()
    with fc.file_lock("tracker"):
        data = _load()
        it = data["items"].get(name)
        if not it:
            print(json.dumps({"error": f"tracker item {name} tidak ditemukan"}), file=sys.stderr)
            sys.exit(1)
        it["status"] = new_status
        it["closed_at"] = now
        it["updated_at"] = now
        it["decision"] = ""
        if args.note:
            it["report"] = fc.sanitize_text(args.note)
        it["history"].insert(0, {"ts": now, "action": new_status, "detail": args.note or new_status})
        _save(data)
    inbox.resolve_worker_decisions(name, note=f"Item {new_status}")
    fc.append_event(f"tracker.{new_status}", f"[{name}] {args.note or new_status}", {"item": name})
    fc.safe_print_json(it)


def cmd_board(_args: argparse.Namespace) -> None:
    data = _load()
    cols = {"queued": [], "working": [], "needs_decision": [], "done": []}
    for it in data["items"].values():
        st = it.get("status", "queued")
        if st == "needs_decision":
            cols["needs_decision"].append(it)
        elif st in ("working", "idle"):
            cols["working"].append(it)
        elif st == "done":
            cols["done"].append(it)
        elif st == "queued":
            cols["queued"].append(it)
    fc.safe_print_json(cols)


def main() -> None:
    p = argparse.ArgumentParser(description="Falcon Tracker CLI")
    sub = p.add_subparsers(dest="cmd", required=True)

    pa = sub.add_parser("add")
    pa.add_argument("name")
    pa.add_argument("summary", nargs="?", default="")
    pa.add_argument("--kind", default="code", choices=["code", "review", "content", "docs", "video", "other"])
    pa.add_argument("--repo", default="")
    pa.add_argument("--engine", default="agy", choices=["agy", "opencode"])
    pa.add_argument("--branch", default="")
    pa.add_argument("--worktree", default="")
    pa.set_defaults(func=cmd_add)

    pp = sub.add_parser("progress")
    pp.add_argument("name")
    pp.add_argument("message")
    pp.add_argument("--phase", choices=["build", "ship"])
    pp.add_argument("--next")
    pp.add_argument("--status", choices=["queued", "working", "needs_decision", "idle"])
    pp.add_argument("--decision")
    pp.add_argument("--report")
    pp.add_argument("--pr")
    pp.add_argument("--option", action="append")
    pp.add_argument("--link", action="append", help="label|url")
    pp.add_argument("--cost", type=float)
    pp.add_argument("--context-pct", type=float)
    pp.add_argument("--context-label")
    pp.set_defaults(func=cmd_progress)

    pset = sub.add_parser("set")
    pset.add_argument("name")
    for f in ("status", "phase", "next", "repo", "engine", "account", "branch", "worktree", "pr_ref", "kind", "summary", "decision"):
        pset.add_argument(f"--{f.replace('_', '-')}", dest=f)
    pset.add_argument("--cost", type=float)
    pset.set_defaults(func=cmd_set)

    ps = sub.add_parser("show")
    ps.add_argument("name")
    ps.set_defaults(func=cmd_show)

    pl = sub.add_parser("list")
    pl.add_argument("--open", action="store_true")
    pl.add_argument("--json", action="store_true")
    pl.set_defaults(func=cmd_list)

    pd = sub.add_parser("done")
    pd.add_argument("name")
    pd.add_argument("--note", default="")
    pd.set_defaults(func=lambda a: cmd_close(a, "done"))

    px = sub.add_parser("drop")
    px.add_argument("name")
    px.add_argument("--note", default="")
    px.set_defaults(func=lambda a: cmd_close(a, "dropped"))

    pb = sub.add_parser("board")
    pb.set_defaults(func=cmd_board)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
