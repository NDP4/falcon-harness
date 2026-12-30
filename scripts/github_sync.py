#!/usr/bin/env python3
"""Falcon GitHub Sync — enriched PR & Issue fetch via `gh` CLI (all 8 video filters, comments, mergeable, repo groups)."""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import falcon_core as fc  # noqa: E402
import notify  # noqa: E402


def _age_days(iso_str: str | None) -> int:
    d = fc.parse_iso(iso_str)
    if not d:
        return 0
    return max(0, int((fc.now_utc() - d.astimezone(dt.timezone.utc)).total_seconds() // 86400))


def _age_human(iso_str: str | None) -> str:
    return fc.fmt_ago(iso_str)


def _gh_json(args: list[str], timeout: int = 30) -> tuple[bool, object]:
    res = fc.run_cmd(["gh", *args], timeout=timeout)
    if res.returncode != 0:
        return False, {"error": res.stderr.strip()[:200]}
    try:
        return True, json.loads(res.stdout) if res.stdout.strip() else []
    except Exception as exc:
        return False, {"error": str(exc)[:200]}


def _fetch_login() -> str:
    res = fc.run_cmd(["gh", "api", "user", "--jq", ".login"], timeout=15)
    return res.stdout.strip() if res.returncode == 0 else ""


def _repo_filter_list() -> list[str]:
    raw = fc.get_conf("FALCON_GITHUB_REPOS", "").strip()
    if raw:
        return [r.strip() for r in raw.split(",") if r.strip()]
    return []


def _enrich_pr(repo: str, number: int) -> dict:
    ok, data = _gh_json([
        "pr", "view", str(number), "--repo", repo,
        "--json", "body,comments,reviews,reviewDecision,mergeable,headRefName,baseRefName,additions,deletions,changedFiles,milestone",
    ], timeout=18)
    if not ok or not isinstance(data, dict):
        return {}
    comments = data.get("comments") or []
    last_comment = None
    if comments:
        lc = comments[-1]
        last_comment = {
            "author": (lc.get("author") or {}).get("login", ""),
            "created_at": lc.get("createdAt", ""),
            "age": _age_human(lc.get("createdAt")),
            "body": fc.sanitize_text((lc.get("body") or "")[:500]),
        }
    return {
        "body_full": fc.sanitize_text((data.get("body") or "")[:3000]),
        "review_decision": data.get("reviewDecision") or "",
        "mergeable": data.get("mergeable") or "",
        "head_ref": data.get("headRefName") or "",
        "base_ref": data.get("baseRefName") or "",
        "additions": int(data.get("additions") or 0),
        "deletions": int(data.get("deletions") or 0),
        "changed_files": int(data.get("changedFiles") or 0),
        "reviews_count": len(data.get("reviews") or []),
        "milestone": (data.get("milestone") or {}).get("title") or "",
        "last_comment": last_comment,
    }


def _enrich_issue(repo: str, number: int) -> dict:
    ok, data = _gh_json([
        "issue", "view", str(number), "--repo", repo,
        "--json", "body,comments,milestone",
    ], timeout=15)
    if not ok or not isinstance(data, dict):
        return {}
    comments = data.get("comments") or []
    last_comment = None
    if comments:
        lc = comments[-1]
        last_comment = {
            "author": (lc.get("author") or {}).get("login", ""),
            "created_at": lc.get("createdAt", ""),
            "age": _age_human(lc.get("createdAt")),
            "body": fc.sanitize_text((lc.get("body") or "")[:500]),
        }
    return {
        "body_full": fc.sanitize_text((data.get("body") or "")[:3000]),
        "milestone": (data.get("milestone") or {}).get("title") or "",
        "last_comment": last_comment,
    }


def sync_github(*, notify_new: bool = True) -> dict:
    old_cache = fc.read_json(fc.GITHUB_CACHE_FILE, {"seen_ids": [], "prs": [], "issues": []})
    old_seen = set(old_cache.get("seen_ids", []))
    login = _fetch_login()
    repos = _repo_filter_list()

    if not login:
        cache = {
            "synced_at": fc.now_iso(),
            "login": "",
            "error": "gh CLI belum login atau offline",
            "prs": old_cache.get("prs", []),
            "issues": old_cache.get("issues", []),
            "counts": old_cache.get("counts", {}),
            "repo_issue_counts": old_cache.get("repo_issue_counts", []),
            "seen_ids": list(old_seen),
        }
        fc.write_json(fc.GITHUB_CACHE_FILE, cache)
        return cache

    repo_args: list[str] = []
    for r in repos:
        repo_args += ["--repo", r]

    # 1. Fetch open issues assigned, authored, or involving @me
    issues_map: dict[str, dict] = {}
    for bucket, extra in [
        ("assigned", ["--assignee", "@me", "--state", "open"]),
        ("authored", ["--author", "@me", "--state", "open"]),
        ("involved", ["--involves", "@me", "--state", "open"]),
    ]:
        ok, rows = _gh_json([
            "search", "issues", *extra, *repo_args,
            "--limit", "50",
            "--json", "number,title,url,repository,state,author,assignees,labels,commentsCount,createdAt,updatedAt,body",
        ], timeout=30)
        if ok and isinstance(rows, list):
            for row in rows:
                repo_name = (row.get("repository") or {}).get("nameWithOwner", "")
                short_repo = repo_name.split("/")[-1] if "/" in repo_name else repo_name
                key = f"{repo_name}#{row.get('number')}"
                age = _age_days(row.get("updatedAt") or row.get("createdAt"))
                existing = issues_map.get(key)
                if existing:
                    if bucket not in existing["buckets"]:
                        existing["buckets"].append(bucket)
                    continue
                issues_map[key] = {
                    "id": key,
                    "repo": repo_name,
                    "repo_short": short_repo,
                    "number": row.get("number"),
                    "title": row.get("title", ""),
                    "url": row.get("url", ""),
                    "state": row.get("state", "open"),
                    "author": (row.get("author") or {}).get("login", ""),
                    "assignees": [a.get("login", "") for a in (row.get("assignees") or [])],
                    "labels": [l.get("name", "") for l in (row.get("labels") or [])],
                    "comments": int(row.get("commentsCount") or 0),
                    "created_at": row.get("createdAt"),
                    "updated_at": row.get("updatedAt"),
                    "created_label": fc.fmt_short_ts(row.get("createdAt")),
                    "age_human": _age_human(row.get("createdAt")),
                    "updated_ago": _age_human(row.get("updatedAt")),
                    "age_days": age,
                    "stale": age >= 30,
                    "milestone": "",
                    "last_comment": None,
                    "body": fc.sanitize_text((row.get("body") or "")[:2400]),
                    "buckets": [bucket],
                }

    # 2. Fetch PRs across review-requested, owner repos, mine, involves, and merged
    owner_query = ["--state", "open"] if repos else ["--owner", login, "--state", "open"]
    prs_map: dict[str, dict] = {}
    for bucket, extra in [
        ("review_requested", ["--review-requested", "@me", "--state", "open"]),
        ("owner_open", owner_query),
        ("mine", ["--author", "@me", "--state", "open"]),
        ("involved", ["--involves", "@me", "--state", "open"]),
        ("merged", ["--author", "@me", "--state", "merged"]),
    ]:
        ok, rows = _gh_json([
            "search", "prs", *extra, *repo_args,
            "--limit", "40",
            "--json", "number,title,url,repository,state,author,assignees,labels,commentsCount,createdAt,updatedAt,isDraft,body",
        ], timeout=30)
        if ok and isinstance(rows, list):
            for row in rows:
                repo_name = (row.get("repository") or {}).get("nameWithOwner", "")
                short_repo = repo_name.split("/")[-1] if "/" in repo_name else repo_name
                key = f"{repo_name}#{row.get('number')}"
                age = _age_days(row.get("updatedAt") or row.get("createdAt"))
                existing = prs_map.get(key)
                if existing:
                    if bucket not in existing["buckets"]:
                        existing["buckets"].append(bucket)
                    continue
                is_mine = ((row.get("author") or {}).get("login", "").lower() == login.lower())
                prs_map[key] = {
                    "id": key,
                    "repo": repo_name,
                    "repo_short": short_repo,
                    "number": row.get("number"),
                    "title": row.get("title", ""),
                    "url": row.get("url", ""),
                    "state": (row.get("state") or "open").lower(),
                    "author": (row.get("author") or {}).get("login", ""),
                    "assignees": [a.get("login", "") for a in (row.get("assignees") or [])],
                    "is_mine": is_mine,
                    "is_draft": bool(row.get("isDraft")),
                    "labels": [l.get("name", "") for l in (row.get("labels") or [])],
                    "comments": int(row.get("commentsCount") or 0),
                    "created_at": row.get("createdAt"),
                    "updated_at": row.get("updatedAt"),
                    "created_label": fc.fmt_short_ts(row.get("createdAt")),
                    "age_human": _age_human(row.get("createdAt")),
                    "updated_ago": _age_human(row.get("updatedAt")),
                    "age_days": age,
                    "stale": age >= 30,
                    "mergeable": "",
                    "review_decision": "",
                    "head_ref": "",
                    "base_ref": "",
                    "additions": 0,
                    "deletions": 0,
                    "changed_files": 0,
                    "reviews_count": 0,
                    "milestone": "",
                    "last_comment": None,
                    "body": fc.sanitize_text((row.get("body") or "")[:2400]),
                    "buckets": [bucket],
                }

    issues = sorted(issues_map.values(), key=lambda x: x.get("updated_at") or "", reverse=True)
    prs = sorted(prs_map.values(), key=lambda x: x.get("updated_at") or "", reverse=True)

    # Enrich open PRs (up to 20) & top open Issues (up to 10) for full details + last comment
    open_prs = [p for p in prs if p["state"] == "open"]
    for p in open_prs[:20]:
        extra = _enrich_pr(p["repo"], int(p["number"]))
        if extra:
            if extra.get("body_full"):
                p["body"] = extra["body_full"]
            p["mergeable"] = extra.get("mergeable", "")
            p["review_decision"] = extra.get("review_decision", "")
            p["head_ref"] = extra.get("head_ref", "")
            p["base_ref"] = extra.get("base_ref", "")
            p["additions"] = extra.get("additions", 0)
            p["deletions"] = extra.get("deletions", 0)
            p["changed_files"] = extra.get("changed_files", 0)
            p["reviews_count"] = extra.get("reviews_count", 0)
            p["milestone"] = extra.get("milestone", "")
            p["last_comment"] = extra.get("last_comment")

    # Classify PR review needs consistently for Board & PR modal
    for p in open_prs:
        buckets = p.get("buckets") or []
        is_direct = ("review_requested" in buckets) and (not p["is_draft"])
        is_owner_pending = (
            (not p["is_mine"])
            and (not p["is_draft"])
            and ("owner_open" in buckets)
            and (p.get("review_decision") not in ("CHANGES_REQUESTED", "APPROVED"))
            and (p.get("mergeable") != "CONFLICTING")
        )
        p["needs_review_direct"] = is_direct
        p["needs_review_owner"] = bool(is_owner_pending and not is_direct)
        p["needs_review"] = bool(is_direct or is_owner_pending)

    # Enrich up to 10 recent merged PRs to check reviews_count == 0 ("merged tanpa review")
    merged_prs = [p for p in prs if p["state"] == "merged"]
    for p in merged_prs[:10]:
        extra = _enrich_pr(p["repo"], int(p["number"]))
        if extra:
            p["reviews_count"] = extra.get("reviews_count", 0)
            if p["reviews_count"] == 0 and "merged_no_review" not in p["buckets"]:
                p["buckets"].append("merged_no_review")

    for it in issues[:10]:
        extra = _enrich_issue(it["repo"], int(it["number"]))
        if extra:
            if extra.get("body_full"):
                it["body"] = extra["body_full"]
            it["milestone"] = extra.get("milestone", "")
            it["last_comment"] = extra.get("last_comment")

    # Repo issue summary for Board & Issue filter chips
    repo_counter = Counter(i["repo_short"] for i in issues if i.get("repo_short"))
    repo_issue_counts = [{"repo": k, "count": v} for k, v in repo_counter.most_common(8)]

    # Notify Discord for new items after initial seed
    new_ids = []
    cur_seen = set(old_seen)
    for it in issues:
        if it["id"] not in old_seen:
            cur_seen.add(it["id"])
            if old_seen:
                new_ids.append(f"Issue `{it['id']}`: {it['title']} ({it['url']})")
    for pr in open_prs:
        if pr["id"] not in old_seen:
            cur_seen.add(pr["id"])
            if old_seen:
                new_ids.append(f"PR `{pr['id']}`: {pr['title']} ({pr['url']})")

    discord_res = None
    if notify_new and new_ids:
        discord_res = notify.send_discord("🦅 **Falcon GitHub Update:**\n" + "\n".join(f"- {x}" for x in new_ids[:8]))

    counts = {
        "issues_total": len(issues),
        "issues_assigned": sum(1 for i in issues if "assigned" in i["buckets"]),
        "issues_authored": sum(1 for i in issues if "authored" in i["buckets"]),
        "issues_stale": sum(1 for i in issues if i["stale"]),
        "prs_open": len(open_prs),
        "prs_review_direct": sum(1 for p in open_prs if p.get("needs_review_direct")),
        "prs_review_owner": sum(1 for p in open_prs if p.get("needs_review_owner")),
        "prs_review": sum(1 for p in open_prs if p.get("needs_review")),
        "prs_waiting_author": sum(1 for p in open_prs if p["review_decision"] == "CHANGES_REQUESTED" or p["mergeable"] == "CONFLICTING"),
        "prs_info": sum(1 for p in open_prs if p["is_draft"]),
        "prs_others": sum(1 for p in open_prs if not p["is_mine"]),
        "prs_mine": sum(1 for p in open_prs if p["is_mine"]),
        "prs_stale": sum(1 for p in open_prs if p["stale"]),
        "prs_merged_no_review": sum(1 for p in merged_prs if "merged_no_review" in p["buckets"]),
    }

    cache = {
        "synced_at": fc.now_iso(),
        "login": login,
        "error": "",
        "issues": issues,
        "prs": prs,
        "counts": counts,
        "repo_issue_counts": repo_issue_counts,
        "seen_ids": sorted(cur_seen)[-1000:],
        "discord": discord_res,
    }
    fc.write_json(fc.GITHUB_CACHE_FILE, cache)
    fc.append_event("github.sync", f"Synced {len(prs)} PRs, {len(issues)} issues ({login})", counts)
    return cache


def main() -> None:
    p = argparse.ArgumentParser(description="Falcon GitHub Sync")
    p.add_argument("--no-notify", action="store_true")
    p.add_argument("--quiet", action="store_true")
    args = p.parse_args()
    cache = sync_github(notify_new=not args.no_notify)
    if args.quiet:
        print(json.dumps(cache.get("counts", {})))
    else:
        fc.safe_print_json(cache)


if __name__ == "__main__":
    main()
