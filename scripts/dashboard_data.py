#!/usr/bin/env python3
"""Falcon Dashboard Data Aggregator — merges tracker, live hc status, live agy/opencode telemetry, git worktree status, inbox, and GitHub."""
from __future__ import annotations

import argparse
import datetime as dt
import statistics
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import falcon_core as fc  # noqa: E402
import inbox as inbox_mod  # noqa: E402


def _days_back(days: int) -> list[str]:
    today = fc.now_local().date()
    return [(today - dt.timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days - 1, -1, -1)]


def _iso_to_local_date(val: str | None) -> str:
    d = fc.parse_iso(val)
    return d.astimezone().strftime("%Y-%m-%d") if d else ""


def build_snapshot(days: int = 7) -> dict:
    tracker_data = fc.read_json(fc.TRACKER_FILE, {"items": {}})
    inbox_data = inbox_mod._load()
    gh_cache = fc.read_json(fc.GITHUB_CACHE_FILE, {"synced_at": None, "login": "", "prs": [], "issues": [], "counts": {}, "repo_issue_counts": []})
    metrics = fc.read_json(fc.METRICS_FILE, {})
    dispatches = fc.read_json(fc.DISPATCH_LOG_FILE, {})

    live_terms = fc.get_live_hc_terminals()
    agy_telemetry = fc.read_all_agy_telemetry()

    coord_name = fc.get_coordinator_name()
    coord_term_addr = fc.resolve_coordinator_terminal(live_terms)
    coord_live = next((t for t in live_terms if t.get("address") == coord_term_addr), None)
    coord_telem = agy_telemetry.get(str(fc.FALCON_HOME), {})

    tracker_items = list((tracker_data.get("items") or {}).values())
    tracker_items.sort(key=lambda x: x.get("updated_at") or "", reverse=True)

    izin_live = 1 if (coord_live or {}).get("status") == "blocked" else 0

    # Enrich every tracker worker with LIVE hc status, LIVE agy telemetry, and LIVE git worktree state
    for it in tracker_items:
        slug = it["name"]
        rec_term = (it.get("worker") or {}).get("terminal", "")
        live_t = fc.resolve_worker_terminal(slug, recorded_term=rec_term, live_terms=live_terms)
        agent_alive = fc.is_agent_terminal(live_t)
        it["terminal_alive"] = agent_alive
        it["live_terminal"] = (live_t or {}).get("address") or rec_term or f"w-{slug}"
        hc_status = ((live_t or {}).get("status") if agent_alive else None) or ("offline" if it.get("status") not in ("done", "dropped") else "done")
        it["hc_status"] = hc_status
        if hc_status == "blocked" and it.get("status") not in ("done", "dropped"):
            izin_live += 1
            scr = fc.hc_cmd(["read", "--lines", "0", it["live_terminal"]], timeout=4)
            it["permission_prompt"] = fc.parse_permission_prompt(scr.stdout) if scr.returncode == 0 else None
        else:
            it["permission_prompt"] = None

        # Compute truthful UI display status combining tracker state + live hc state
        if it.get("status") in ("done", "dropped"):
            it["ui_status"] = it["status"]
        elif hc_status == "blocked":
            it["ui_status"] = "blocked"
        elif it.get("status") == "needs_decision" or it.get("decision"):
            it["ui_status"] = "needs_decision"
        elif hc_status == "working":
            it["ui_status"] = "working"
        elif hc_status in ("done", "idle"):
            it["ui_status"] = "idle"
        elif it.get("status") == "queued":
            it["ui_status"] = "queued"
        else:
            it["ui_status"] = "offline"

        wt_str = it.get("worktree") or ""
        wt_resolved = str(Path(wt_str).resolve()) if wt_str else ""
        telem = agy_telemetry.get(wt_resolved) or {}
        if telem:
            it["cost_usd"] = max(float(it.get("cost_usd") or 0.0), float(telem.get("cost_usd") or 0.0))
            it["today_cost_usd"] = float(telem.get("today_cost_usd") or 0.0)
            it["cost_by_day"] = telem.get("cost_by_day") or {}
            it["context_pct"] = float(telem.get("context_pct") or it.get("context_pct") or 0.0)
            it["context_label"] = telem.get("context_label") or it.get("context_label") or ""
            it["session_uuid"] = telem.get("session_uuid") or ""
            it["transcript_kb"] = int(telem.get("transcript_kb") or 0)
            it["calls"] = int(telem.get("calls") or 0)
            it["model"] = telem.get("model") or ""
            it["recent_messages"] = telem.get("recent_messages") or []
            last_act = telem.get("last_activity") or it.get("updated_at")
        else:
            it["today_cost_usd"] = float(it.get("cost_usd") or 0.0) if _iso_to_local_date(it.get("updated_at")) == fc.now_local().strftime("%Y-%m-%d") else 0.0
            it["cost_by_day"] = {}
            it["session_uuid"] = (it.get("worker") or {}).get("session_uuid", "")
            it["transcript_kb"] = 0
            it["calls"] = 0
            it["model"] = ""
            it["recent_messages"] = []
            last_act = it.get("updated_at")

        git_info = fc.read_git_worktree_info(wt_str)
        it["git_info"] = git_info
        if git_info.get("branch") and git_info["branch"] != "-":
            it["branch"] = git_info["branch"]

        it["age_label"] = fc.fmt_ago(last_act)
        it["last_activity_label"] = fc.fmt_short_ts(last_act)
        it["last_report_label"] = fc.fmt_short_ts(it.get("last_report_at") or it.get("updated_at"))
        it["origin_date_label"] = fc.fmt_short_ts(it.get("origin_at") or it.get("created_at"))
        it["repo_short"] = Path(it["repo"]).name if it.get("repo") else ""
        disp = dispatches.get(f"kanban:{slug}") or dispatches.get(f"worker:{slug}")
        it["last_dispatch_label"] = f"Terkirim ke {coord_name.capitalize()} {disp['clock']} ✓" if disp and disp.get("ok") else ""

    inbox_items = list(inbox_data.get("items") or [])
    for it in inbox_items:
        it["age_label"] = fc.fmt_ago(it.get("updated_at") or it.get("created_at"))
        it["created_label"] = fc.fmt_short_ts(it.get("created_at"))
        it["updated_label"] = fc.fmt_short_ts(it.get("updated_at"))

    # Link open decision Inbox items & clickable options directly onto each worker card
    open_decision_by_tracker = {}
    for ib in inbox_items:
        if ib.get("status") == "open" and ib.get("tracker") and (ib.get("kind") == "decision" or ib.get("options")):
            open_decision_by_tracker.setdefault(ib["tracker"], ib)
    for it in tracker_items:
        linked_ib = open_decision_by_tracker.get(it["name"])
        if linked_ib:
            it["decision_inbox_id"] = linked_ib["id"]
            it["decision_options"] = linked_ib.get("options") or []
        else:
            it["decision_inbox_id"] = ""
            it["decision_options"] = fc.extract_options_from_text(f"{it.get('decision','')}\n{it.get('report','')}") if it.get("decision") else []

    # Cross-link PRs & Issues to tracker items & inbox items + dispatch status
    tracker_by_pr = {it["pr_ref"].lower(): it["name"] for it in tracker_items if it.get("pr_ref")}
    inbox_by_url = {}
    for ib in inbox_items:
        for lk in ib.get("links") or []:
            if lk.get("url"):
                inbox_by_url[lk["url"]] = ib["id"]

    for pr in gh_cache.get("prs", []):
        pid_low = pr["id"].lower()
        pr["linked_tracker"] = tracker_by_pr.get(pid_low, "")
        pr["linked_inbox"] = inbox_by_url.get(pr.get("url", ""), "")
        d = dispatches.get(f"pr:{pr['id']}")
        pr["last_dispatch_label"] = f"Terkirim ke {coord_name.capitalize()} {d['clock']} ✓" if d and d.get("ok") else "belum pernah dikirim"

    for iss in gh_cache.get("issues", []):
        iss_low = iss["id"].lower()
        iss["linked_tracker"] = tracker_by_pr.get(iss_low, "")
        iss["linked_inbox"] = inbox_by_url.get(iss.get("url", ""), "")
        d = dispatches.get(f"issue:{iss['id']}")
        iss["last_dispatch_label"] = f"Terkirim ke {coord_name.capitalize()} {d['clock']} ✓" if d and d.get("ok") else "belum pernah dikirim"

    open_inbox = [i for i in inbox_items if i.get("status") == "open"]
    today_str = fc.now_local().strftime("%Y-%m-%d")
    inbox_today = sum(1 for i in inbox_items if _iso_to_local_date(i.get("created_at")) == today_str)

    open_workers = [i for i in tracker_items if i.get("status") not in ("done", "dropped")]
    needs_decision = [i for i in open_workers if i.get("ui_status") in ("needs_decision", "blocked")]
    working = [i for i in open_workers if i.get("ui_status") in ("working", "idle", "offline")]
    queued = [i for i in open_workers if i.get("ui_status") == "queued"]
    done_workers = [i for i in tracker_items if i.get("status") == "done"][:20]

    # Build Stats & Daily Series
    date_keys = _days_back(days)
    date_set = set(date_keys)

    cost_by_day: dict[str, float] = defaultdict(float)
    for dk, v in (coord_telem.get("cost_by_day") or {}).items():
        if dk in date_set:
            cost_by_day[dk] += float(v)
    for it in tracker_items:
        cbd = it.get("cost_by_day") or {}
        if cbd:
            for dk, v in cbd.items():
                if dk in date_set:
                    cost_by_day[dk] += float(v)
        else:
            d = _iso_to_local_date(it.get("updated_at"))
            if d in date_set:
                cost_by_day[d] += float(it.get("cost_usd", 0.0))

    coord_cost_today = round(float(coord_telem.get("today_cost_usd") or 0.0), 2)
    coord_cost_total = round(float(coord_telem.get("cost_usd") or 0.0), 2)
    workers_open_cost_today = round(sum(float(i.get("today_cost_usd") or 0.0) for i in open_workers), 2)
    today_cost = round(cost_by_day.get(today_str, coord_cost_today + workers_open_cost_today), 2)
    total_cost = round(sum(cost_by_day.values()), 2)

    in_by_day: Counter[str] = Counter()
    done_by_day: Counter[str] = Counter()
    kinds_by_day: dict[str, Counter[str]] = defaultdict(Counter)
    kind_totals: Counter[str] = Counter()
    dropped_count = sum(1 for i in tracker_items if i.get("status") == "dropped")
    item_durations: list[float] = []

    for it in tracker_items:
        cd = _iso_to_local_date(it.get("created_at"))
        k = it.get("kind", "code")
        if cd in date_set:
            in_by_day[cd] += 1
            kinds_by_day[cd][k] += 1
            kind_totals[k] += 1
        fd = _iso_to_local_date(it.get("closed_at"))
        if fd in date_set and it.get("status") == "done":
            done_by_day[fd] += 1
            t0, t1 = fc.parse_iso(it.get("created_at")), fc.parse_iso(it.get("closed_at"))
            if t0 and t1:
                item_durations.append(max(0.0, (t1 - t0).total_seconds() / 60.0))

    inbox_in_day: Counter[str] = Counter()
    inbox_done_day: Counter[str] = Counter()
    inbox_urg: Counter[str] = Counter()
    inbox_src: Counter[str] = Counter()
    inbox_durations: list[float] = []
    for it in inbox_items:
        cd = _iso_to_local_date(it.get("created_at"))
        if cd in date_set:
            inbox_in_day[cd] += 1
            inbox_urg[it.get("urgency", "normal")] += 1
            src_key = "worker" if (it.get("source") or "").lower() == "worker" else "boss"
            inbox_src[src_key] += 1
        fd = _iso_to_local_date(it.get("closed_at"))
        if fd in date_set and it.get("status") == "done":
            inbox_done_day[fd] += 1
            t0, t1 = fc.parse_iso(it.get("created_at")), fc.parse_iso(it.get("closed_at"))
            if t0 and t1:
                inbox_durations.append(max(0.0, (t1 - t0).total_seconds() / 60.0))

    hooks = metrics.get("permission_hooks", [])
    hooks_in_window = [h for h in hooks if h.get("date") in date_set]
    hooks_by_day = Counter(h.get("date") for h in hooks_in_window)
    wait_secs = [float(h.get("wait_sec", 0.0)) for h in hooks_in_window if float(h.get("wait_sec", 0.0)) > 0]
    median_wait = round(statistics.median(wait_secs), 1) if wait_secs else None
    health_map = {h.get("date"): h for h in metrics.get("health_checks", [])}

    # Rankings (include coordinator `falcon` itself just like `rani` in video!)
    cost_candidates = [
        {"name": coord_name, "summary": f"{coord_name.capitalize()} sendiri (koordinator)", "cost": coord_cost_total},
        *[{"name": i["name"], "summary": i.get("summary", ""), "cost": round(float(i.get("cost_usd", 0.0)), 2)} for i in tracker_items],
    ]
    top_cost = [x for x in sorted(cost_candidates, key=lambda x: x["cost"], reverse=True) if x["cost"] > 0][:5]
    oldest_open = [
        {"name": i["name"], "summary": i.get("summary", ""), "age": fc.fmt_ago(i.get("created_at"))}
        for i in sorted(open_workers, key=lambda x: x.get("created_at") or "")[:5]
    ]
    repo_cost: dict[str, float] = defaultdict(float)
    if coord_cost_total > 0:
        repo_cost[coord_name] += coord_cost_total
    for it in tracker_items:
        rp = Path(it.get("repo", "")).name if it.get("repo") else it.get("name", "unknown")
        repo_cost[rp] += float(it.get("cost_usd", 0.0))
    top_repos = [{"name": k, "cost": round(v, 2)} for k, v in sorted(repo_cost.items(), key=lambda kv: kv[1], reverse=True) if v > 0][:5]
    stale_prs = [
        {"id": p["id"], "title": p.get("title", ""), "age_days": p.get("age_days", 0)}
        for p in sorted([p for p in gh_cache.get("prs", []) if p.get("state") == "open"], key=lambda x: x.get("age_days", 0), reverse=True)[:5]
    ]

    gh_counts = gh_cache.get("counts") or {}
    stats = {
        "days": days,
        "computed_clock": fc.fmt_clock_ts(fc.now_iso()),
        "range_label": f"{dt.datetime.strptime(date_keys[0], '%Y-%m-%d').strftime('%d %b')} - {dt.datetime.strptime(date_keys[-1], '%Y-%m-%d').strftime('%d %b')}",
        "total_cost": total_cost,
        "avg_cost_per_day": round(total_cost / max(1, days), 2),
        "max_cost_per_day": round(max([cost_by_day.get(dk, 0.0) for dk in date_keys] or [0.0]), 2),
        "today_cost": today_cost,
        "today_breakdown": {
            "personal": today_cost,
            "item_buka": workers_open_cost_today,
            "sesi_falcon": coord_cost_today,
        },
        "items_done": sum(done_by_day.values()),
        "items_in": sum(in_by_day.values()),
        "items_dropped": dropped_count,
        "items_median_min": round(statistics.median(item_durations)) if item_durations else None,
        "workers_run": len(tracker_items),
        "workers_open": len(open_workers),
        "hooks_total": len(hooks_in_window),
        "hooks_today": hooks_by_day.get(today_str, 0),
        "hooks_median_sec": median_wait,
        "inbox_in": sum(inbox_in_day.values()),
        "inbox_done": sum(inbox_done_day.values()),
        "inbox_today": inbox_today,
        "inbox_median_min": round(statistics.median(inbox_durations)) if inbox_durations else None,
        "inbox_urgency": {"normal": inbox_urg["normal"], "today": inbox_urg["today"], "urgent": inbox_urg["urgent"]},
        "inbox_sources": dict(inbox_src),
        "kinds": dict(kind_totals),
        "series": [
            {
                "date": dk,
                "label": dk[-2:],
                "cost": round(cost_by_day.get(dk, 0.0), 2),
                "items_in": in_by_day.get(dk, 0),
                "items_done": done_by_day.get(dk, 0),
                "inbox_in": inbox_in_day.get(dk, 0),
                "inbox_done": inbox_done_day.get(dk, 0),
                "kind_code": kinds_by_day[dk]["code"],
                "kind_review": kinds_by_day[dk]["review"],
                "kind_content": kinds_by_day[dk]["content"] + kinds_by_day[dk]["docs"] + kinds_by_day[dk]["video"],
                "kind_other": kinds_by_day[dk]["other"],
                "hooks": hooks_by_day.get(dk, 0),
                "health_ok": int((health_map.get(dk) or {}).get("ok", 0)),
                "health_fail": int((health_map.get(dk) or {}).get("fail", 0)),
            }
            for dk in date_keys
        ],
        "top_cost": top_cost,
        "oldest_open": oldest_open,
        "stale_prs": stale_prs,
        "top_repos": top_repos,
    }

    return {
        "generated_at": fc.now_iso(),
        "greeting": fc.greeting_id(),
        "coordinator": {
            "name": coord_name,
            "engine": fc.get_conf("FALCON_DEFAULT_ENGINE", "agy"),
            "home": str(fc.FALCON_HOME),
            "terminal": coord_term_addr,
            "live_status": (coord_live or {}).get("status") or "idle",
            "cost_usd": coord_cost_total,
            "today_cost_usd": coord_cost_today,
            "context_pct": coord_telem.get("context_pct", 0.0),
            "context_label": coord_telem.get("context_label", ""),
            "age_label": fc.fmt_ago(coord_telem.get("last_activity")),
        },
        "max_workers": fc.get_max_workers(),
        "counts": {
            "izin_live": izin_live,
            "inbox_open": len(open_inbox),
            "inbox_today": inbox_today,
            "inbox_decision": sum(1 for i in open_inbox if i.get("kind") == "decision"),
            "inbox_urgent": sum(1 for i in open_inbox if i.get("urgency") == "urgent"),
            "workers_open": len(open_workers),
            "workers_decision": len(needs_decision),
            "workers_working": len(working),
            "workers_queued": len(queued),
            "hooks_today": stats["hooks_today"],
            "hooks_total": stats["hooks_total"],
            "prs_open": gh_counts.get("prs_open", 0),
            "prs_review_direct": gh_counts.get("prs_review_direct", gh_counts.get("prs_review", 0)),
            "prs_review_owner": gh_counts.get("prs_review_owner", 0),
            "prs_review": gh_counts.get("prs_review", 0),
            "prs_waiting_author": gh_counts.get("prs_waiting_author", 0),
            "prs_info": gh_counts.get("prs_info", 0),
            "prs_others": gh_counts.get("prs_others", 0),
            "prs_mine": gh_counts.get("prs_mine", 0),
            "prs_stale": gh_counts.get("prs_stale", 0),
            "prs_merged_no_review": gh_counts.get("prs_merged_no_review", 0),
            "issues_total": gh_counts.get("issues_total", 0),
            "issues_assigned": gh_counts.get("issues_assigned", 0),
            "issues_authored": gh_counts.get("issues_authored", 0),
            "issues_stale": gh_counts.get("issues_stale", 0),
        },
        "board": {
            "needs_decision": needs_decision,
            "working": working,
            "queued": queued,
            "done": done_workers,
        },
        "workers": open_workers,
        "all_workers": tracker_items,
        "inbox": inbox_items,
        "open_inbox": open_inbox,
        "github": {
            "synced_at": gh_cache.get("synced_at"),
            "synced_label": fc.fmt_short_ts(gh_cache.get("synced_at")),
            "synced_ago": fc.fmt_ago(gh_cache.get("synced_at")),
            "login": gh_cache.get("login", ""),
            "error": gh_cache.get("error", ""),
            "repo_issue_counts": gh_cache.get("repo_issue_counts", []),
            "prs": gh_cache.get("prs", []),
            "issues": gh_cache.get("issues", []),
        },
        "quota": metrics.get("agy_quota", {"ok": False, "items": []}),
        "opencode_stats": metrics.get("opencode_stats", {"ok": False, "sessions": 0, "messages": 0, "cost_usd": 0.0}),
        "stats": stats,
        "notifications": {
            "telegram": bool(fc.get_conf("TELEGRAM_BOT_TOKEN") and fc.get_conf("TELEGRAM_CHAT_ID")),
            "discord": bool(fc.get_conf("DISCORD_WEBHOOK_URL")),
        },
    }


def main() -> None:
    p = argparse.ArgumentParser(description="Falcon Dashboard Data Aggregator")
    p.add_argument("--days", type=int, default=7, choices=[7, 14, 30])
    args = p.parse_args()
    fc.safe_print_json(build_snapshot(days=args.days))


if __name__ == "__main__":
    main()
