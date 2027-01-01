#!/usr/bin/env python3
"""Falcon Worker Manager — auto-trust agy workspaces, git worktree isolation, live hc resolution, and Inbox auto-link."""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import falcon_core as fc  # noqa: E402
import inbox  # noqa: E402
import notify  # noqa: E402
import tracker  # noqa: E402


def _find_falcon_space_id() -> str | None:
    return fc.find_active_falcon_space_id()


def _ensure_git_exclude(repo: Path) -> None:
    common = fc.run_cmd(["git", "rev-parse", "--git-common-dir"], cwd=repo)
    if common.returncode != 0:
        return
    git_dir = Path(common.stdout.strip())
    if not git_dir.is_absolute():
        git_dir = (repo / git_dir).resolve()
    excl = git_dir / "info" / "exclude"
    excl.parent.mkdir(parents=True, exist_ok=True)
    content = excl.read_text(encoding="utf-8") if excl.exists() else ""
    if ".falcon/" not in content:
        with open(excl, "a", encoding="utf-8") as fh:
            if content and not content.endswith("\n"):
                fh.write("\n")
            fh.write(".falcon/\n")


def _create_worktree(repo: Path, name: str, base_branch: str | None = None, allow_non_git: bool = False) -> tuple[Path, str, str]:
    git_check = fc.run_cmd(["git", "rev-parse", "--is-inside-work-tree"], cwd=repo)
    if git_check.returncode != 0:
        if allow_non_git:
            return repo, "no-git", "no-git"
        raise RuntimeError(
            f"Bukan repositori git, isolasi worktree tidak mungkin: {repo}. "
            "Tambahkan --allow-non-git bila memang sengaja menjalankan worker di folder non-git."
        )

    _ensure_git_exclude(repo)
    wt_root = repo / ".falcon" / "worktrees"
    wt_root.mkdir(parents=True, exist_ok=True)
    wt_path = wt_root / name
    branch = f"feature/{name}"

    if not base_branch:
        for cand in ("origin/main", "main", "origin/master", "master"):
            chk = fc.run_cmd(["git", "rev-parse", "--verify", cand], cwd=repo)
            if chk.returncode == 0:
                base_branch = cand
                break
        if not base_branch:
            head = fc.run_cmd(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=repo)
            base_branch = head.stdout.strip() or "HEAD"

    if wt_path.exists():
        top = fc.run_cmd(["git", "rev-parse", "--show-toplevel"], cwd=wt_path)
        if top.returncode != 0 or Path(top.stdout.strip()).resolve() != wt_path.resolve():
            raise RuntimeError(f"Folder sudah ada tetapi bukan git worktree: {wt_path}")
        cur = fc.run_cmd(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=wt_path)
        return wt_path, cur.stdout.strip() or branch, base_branch

    br_chk = fc.run_cmd(["git", "rev-parse", "--verify", branch], cwd=repo)
    if br_chk.returncode == 0:
        add = fc.run_cmd(["git", "worktree", "add", str(wt_path), branch], cwd=repo)
    else:
        add = fc.run_cmd(["git", "worktree", "add", "-b", branch, str(wt_path), base_branch], cwd=repo)

    if add.returncode != 0:
        raise RuntimeError(f"git worktree add gagal: {add.stderr.strip()}")
    return wt_path, branch, base_branch


def _render_worker_prompt(item: str, engine: str, repo: Path, branch: str, worktree: Path, task: str) -> str:
    tpl_path = fc.TEMPLATES_DIR / "worker_prompt.md"
    tpl = tpl_path.read_text(encoding="utf-8") if tpl_path.exists() else "Kamu worker {item} ({engine})."
    if task.strip():
        task_section = f"Tugas awal dari Bos:\n{task.strip()}"
    else:
        task_section = (
            "Langkah awal:\n"
            "1. Baca dokumen repo secukupnya (`AGENTS.md`, `CLAUDE.md`, `README.md`, skill repo), kondisi git terbaru, dan issue/PR terbuka.\n"
            f"2. Catat kesiapan di tracker dengan `--decision \"Apa tugas untuk {item}?\"` dan `--report \"<ringkasan kondisi repo>\"`.\n"
            "3. Sapa Bos secara singkat di tab ini (kondisi repo saat ini) lalu tunggu tugas. Jangan mengubah file apa pun sebelum ada tugas."
        )
    return tpl.format(
        item=item,
        coordinator=fc.get_coordinator_name(),
        engine=engine,
        repo=str(repo),
        branch=branch,
        worktree=str(worktree),
        falcon_home=str(fc.FALCON_HOME),
        initial_task_section=task_section,
    )


def _guard_env(branch: str) -> list[str]:
    """Run the worker with git hooks that reject pushes outside its own branch."""
    hooks = fc.FALCON_HOME / "guard" / "githooks"
    if not (hooks / "pre-push").exists() or not os.access(hooks / "pre-push", os.X_OK):
        print(json.dumps({"error": f"Git guard tidak ditemukan / tidak executable: {hooks}"}), file=sys.stderr)
        sys.exit(1)
    return [
        "env",
        f"FALCON_WORKER_BRANCH={branch}",
        "GIT_CONFIG_COUNT=1",
        "GIT_CONFIG_KEY_0=core.hooksPath",
        f"GIT_CONFIG_VALUE_0={hooks}",
    ]


def _build_worker_argv(
    engine: str,
    repo: Path,
    branch: str,
    *,
    prompt: str = "",
    session_uuid: str = "",
    continue_session: bool = False,
) -> list[str]:
    """Build guarded argv for spawning or resuming a worker session."""
    if engine == "agy":
        model = fc.get_conf("FALCON_AGY_MODEL", "").strip()
        argv = [
            "agy", "--mode", "auto",
            "--add-dir", str(repo),
        ]
        # Not FALCON_HOME itself: its root holds .env.
        for sub_dir in (fc.STATE_DIR, fc.FALCON_HOME / "scripts", fc.TEMPLATES_DIR, fc.DOCS_DIR):
            argv += ["--add-dir", str(sub_dir)]
        if model:
            argv += ["--model", model]
        if session_uuid:
            argv += ["--conversation", session_uuid]
        elif continue_session:
            argv += ["--continue"]
        elif prompt:
            argv += ["--prompt-interactive", prompt]
    else:
        model = fc.get_conf("FALCON_OPENCODE_MODEL", "").strip()
        argv = ["opencode", "--auto"]
        if model:
            argv += ["--model", model]
        if session_uuid:
            argv += ["--session", session_uuid]
        elif continue_session:
            argv += ["--continue"]
        elif prompt:
            argv += ["--prompt", prompt]
    return _guard_env(branch) + argv


def _launch_worker_session(
    name: str,
    engine: str,
    wt_path: Path,
    argv: list[str],
    space_id: str | None,
    *,
    no_tab: bool = False,
    focus: bool = False,
) -> tuple[str, str, str]:
    hc_name = f"w-{name}"
    herdr_tab_id = ""
    terminal_id = ""
    spawn_method = "hc"

    if space_id and not no_tab:
        tab_payload = {
            "name": hc_name,
            "space": space_id,
            "folder": str(wt_path),
            "argv": argv,
            "focus": bool(focus),
        }
        res_tab = fc.herdr_cmd(["do", "tab.new", json.dumps(tab_payload)], timeout=20)
        if res_tab.returncode == 0:
            try:
                parsed = json.loads(res_tab.stdout)
                herdr_tab_id = str(parsed.get("tab") or "")
                terminal_id = str(parsed.get("terminal") or "")
                spawn_method = "herdr-tab"
                if terminal_id:
                    fc.hc_cmd(["label", terminal_id, f"falcon.worker={name}", f"falcon.engine={engine}"], timeout=8)
            except Exception:
                pass

    if not terminal_id:
        run_args = [
            "run", "--bg", "--keep",
            "--name", hc_name,
            "--cwd", str(wt_path),
            "--label", f"falcon.worker={name}",
            "--label", f"falcon.engine={engine}",
        ]
        if space_id:
            run_args += ["--label", f"herdr.space={space_id}"]
        run_args += ["--", *argv]
        res_hc = fc.hc_cmd(run_args, timeout=30)
        if res_hc.returncode != 0:
            raise RuntimeError(f"Gagal menjalankan worker via hc: {res_hc.stderr.strip()}")
        try:
            hc_out = json.loads(res_hc.stdout)
            terminal_id = str(hc_out.get("id") or hc_out.get("address") or hc_name)
        except Exception:
            terminal_id = hc_name

    return herdr_tab_id, terminal_id, spawn_method


def _active_worker_count() -> int:
    data = tracker._load()
    return sum(1 for it in data["items"].values() if it.get("status") not in ("done", "dropped"))


def cmd_spawn(args: argparse.Namespace) -> None:
    name = fc.normalize_worker_name(args.name)
    max_w = fc.get_max_workers()
    if _active_worker_count() >= max_w and not args.force:
        print(json.dumps({"error": f"Batas maksimal {max_w} worker aktif tercapai. Tutup atau drop salah satu dulu."}), file=sys.stderr)
        sys.exit(1)

    repo = Path(args.repo).expanduser().resolve()
    if not repo.exists():
        print(json.dumps({"error": f"Folder repo tidak ditemukan: {repo}"}), file=sys.stderr)
        sys.exit(1)

    engine = (args.engine or fc.get_conf("FALCON_WORKER_DEFAULT_ENGINE", "agy")).lower()
    if engine not in ("agy", "opencode"):
        print(json.dumps({"error": f"Engine tidak didukung: {engine} (gunakan agy atau opencode)"}), file=sys.stderr)
        sys.exit(1)

    try:
        wt_path, branch, base_branch = _create_worktree(
            repo, name, args.base or None, allow_non_git=bool(args.allow_non_git)
        )
    except (RuntimeError, OSError) as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        sys.exit(1)

    # CRITICAL FIX: pre-trust repo + worktree in ~/.gemini/antigravity-cli/settings.json
    # so spawned `agy` workers NEVER stall on "Do you trust the contents of this project?"
    if engine == "agy":
        fc.ensure_agy_trusted([repo, wt_path])

    prompt = _render_worker_prompt(name, engine, repo, branch, wt_path, args.task or "")
    prompt_dir = fc.STATE_DIR / "prompts"
    prompt_dir.mkdir(parents=True, exist_ok=True)
    prompt_file = prompt_dir / f"{name}.md"
    prompt_file.write_text(prompt, encoding="utf-8")

    argv = _build_worker_argv(engine, repo, branch, prompt=prompt)

    hc_name = f"w-{name}"
    space_id = _find_falcon_space_id()
    try:
        herdr_tab_id, terminal_id, spawn_method = _launch_worker_session(
            name, engine, wt_path, argv, space_id, no_tab=bool(args.no_tab), focus=bool(args.focus)
        )
    except RuntimeError as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        sys.exit(1)

    worker_meta = {
        "host": "herdr",
        "name": hc_name,
        "engine": engine,
        "herdr_tab": herdr_tab_id,
        "terminal": terminal_id,
        "worktree": str(wt_path),
        "repo": str(repo),
        "branch": branch,
        "base": base_branch,
        "spawn_method": spawn_method,
        "prompt_file": str(prompt_file),
    }

    summary = args.summary or f"Worker siaga {name} ({engine})"
    it = tracker.register_worker(
        name,
        worker_meta,
        summary=summary,
        repo=str(repo),
        engine=engine,
        branch=branch,
        base_branch=base_branch,
        worktree=str(wt_path),
        kind=args.kind,
        origin_task=args.task or summary,
    )
    next_msg = (args.task or "").splitlines()[0][:110] if (args.task or "").strip() else f"Membaca repo & menunggu tugas di tab {hc_name}"
    tracker.upsert_progress(
        name,
        f"Worker {engine} dijalankan di worktree {wt_path.name}",
        phase="build",
        next_step=next_msg,
        status="working",
        pr_ref=args.pr or None,
    )
    fc.safe_print_json({"ok": True, "item": it, "worker": worker_meta})


def _resolve_target(raw_name: str) -> tuple[str, str, dict | None]:
    slug = fc.normalize_worker_name(raw_name)
    data = tracker._load()
    it = data["items"].get(slug)
    rec_term = ((it or {}).get("worker") or {}).get("terminal", "")
    live = fc.resolve_worker_terminal(slug, recorded_term=rec_term)
    if live and live.get("address"):
        return slug, str(live["address"]), it
    if rec_term:
        return slug, str(rec_term), it
    return slug, f"w-{slug}", it


def cmd_send(args: argparse.Namespace) -> None:
    slug, target, _ = _resolve_target(args.name)
    msg = fc.sanitize_text(args.message.strip())
    res = fc.hc_cmd(["send", target, msg], timeout=25)
    ok = res.returncode == 0
    if ok:
        tracker.upsert_progress(slug, f"Pesan dikirim ke w-{slug}: {msg[:80]}", status="working")
    fc.append_event("worker.send", f"-> w-{slug} ({target}): {msg[:120]}", {"worker": slug, "target": target, "ok": ok})
    out = {"ok": ok, "worker": slug, "target": target, "stdout": res.stdout.strip(), "stderr": res.stderr.strip()}
    fc.safe_print_json(out)
    if not ok:
        sys.exit(1)


def cmd_send_falcon(args: argparse.Namespace) -> None:
    context = args.context or []
    msg = fc.guard_message(args.message, context) if args.guard else fc.sanitize_text(args.message.strip())
    send_res = fc.send_to_coordinator(msg, timeout=25, dispatch_key=args.key or "")
    ok = send_res["ok"]
    fc.append_event("falcon.send", args.message[:140], {"target": send_res["target"], "ok": ok, "error": send_res["error"]})
    fc.safe_print_json(send_res)
    if not ok:
        sys.exit(1)


def cmd_report(args: argparse.Namespace) -> None:
    slug = fc.normalize_worker_name(args.name)
    coord = fc.get_coordinator_name()
    links = []
    for raw in args.link or []:
        if "|" in raw:
            label, url = raw.split("|", 1)
            links.append({"label": label.strip(), "url": url.strip()})
        else:
            links.append({"label": raw.strip(), "url": raw.strip()})
    opts = [o.strip() for o in (args.option or []) if o.strip()]
    if args.decision and not opts:
        opts = fc.extract_options_from_text(f"{args.decision}\n{args.message or ''}")
    data = tracker._load()
    pr_ref = (data["items"].get(slug) or {}).get("pr_ref", "")
    if not links:
        links = fc.extract_links_from_text(f"{args.decision}\n{args.message or ''}", pr_ref=pr_ref)

    inbox_item = None
    if args.decision:
        tracker.upsert_progress(
            slug,
            f"Menunggu keputusan Bos: {args.decision}",
            next_step="Menunggu keputusan Bos di Inbox / Kanban",
            decision=args.decision,
            report=args.message or args.decision,
            options=opts,
            links=links,
        )
        inbox_item = inbox.upsert_worker_decision(
            slug,
            args.decision,
            context=args.message or "",
            options=opts,
            links=links,
            pr_ref=pr_ref,
        )
        opts_preview = " / ".join(inbox_item.get("options") or [])
        text = fc.guard_message(
            f"[Worker {slug}] BUTUH KEPUTUSAN (Inbox {inbox_item['id']})",
            [
                f"Pertanyaan: {args.decision}",
                f"Konteks: {args.message}" if args.message else "",
                f"Pilihan: {opts_preview}" if opts_preview else "",
                f"Inbox otomatis dibuat: {inbox_item['id']} (python3 -I {fc.FALCON_HOME}/scripts/inbox.py show {inbox_item['id']})",
                "Jika pilihan belum lengkap/rapi, segera jalankan inbox.py enrich dengan --option \"a: ...\" --option \"b: ...\"!",
            ],
        )
    else:
        tracker.upsert_progress(
            slug,
            f"Selesai/lapor: {(args.message or '')[:120]}",
            next_step=f"Menunggu review {coord.capitalize()} & Bos",
            status="idle",
            report=args.message or "Worker selesai",
        )
        text = fc.guard_message(
            f"[Worker {slug}] LAPORAN SELESAI",
            [
                args.message or "",
                f"Detail tracker: python3 -I {fc.FALCON_HOME}/scripts/tracker.py show {slug}",
            ],
        )
    send_res = fc.send_to_coordinator(text, timeout=25, dispatch_key=f"worker:{slug}")
    tg = None
    if args.notify or (not args.decision and not args.no_notify):
        tg = notify.send_telegram(f"🦅 Falcon — Worker `{slug}`:\n{(args.decision or args.message or '')[:800]}")
    fc.safe_print_json({**send_res, "worker": slug, "inbox": inbox_item, "telegram": tg})
    if not send_res["ok"]:
        sys.exit(1)


def cmd_focus(args: argparse.Namespace) -> None:
    slug, target, it = _resolve_target(args.name)
    tab_id = ((it or {}).get("worker") or {}).get("herdr_tab")
    fc.herdr_cmd(["do", "layout.select", json.dumps({"stack": "panel-body", "child": "falcon-worker"})])
    fc.herdr_cmd(["do", "layout.show", json.dumps({"id": "panel"})])
    if tab_id:
        res = fc.herdr_cmd(["do", "tab.select", json.dumps({"id": tab_id})])
        if res.returncode == 0:
            fc.safe_print_json({"ok": True, "mode": "tab.select", "tab": tab_id, "worker": slug})
            return
    res = fc.herdr_cmd(["do", "agent.focus", json.dumps({"terminal": target})])
    if res.returncode != 0:
        res = fc.herdr_cmd(["do", "terminal.peek", json.dumps({"terminal": target})])
    fc.safe_print_json({"ok": res.returncode == 0, "worker": slug, "target": target, "stderr": res.stderr.strip()})


def _log_hook(worker_name: str, action: str, summary: str) -> None:
    try:
        with fc.file_lock("metrics"):
            data = fc.read_json(fc.METRICS_FILE, {})
            if not isinstance(data, dict):
                data = {}
            hooks = data.setdefault("permission_hooks", [])
            hooks.insert(0, {
                "ts": fc.now_iso(),
                "date": fc.now_local().strftime("%Y-%m-%d"),
                "worker": worker_name,
                "action": action,
                "wait_sec": 0.0,
                "summary": fc.sanitize_text(summary)[:200],
            })
            data["permission_hooks"] = hooks[:500]
            fc.write_json(fc.METRICS_FILE, data)
    except Exception:
        pass


def cmd_unblock(args: argparse.Namespace) -> None:
    """Confirm trust prompt or apply an explicit numbered command-permission choice verified by fingerprint."""
    slug, target, it = _resolve_target(args.name)
    wt = (it or {}).get("worktree") or ""
    rp = (it or {}).get("repo") or ""
    if wt or rp:
        fc.ensure_agy_trusted([p for p in (rp, wt) if p])

    screen = fc.hc_cmd(["read", "--lines", "0", target], timeout=8)
    prompt = fc.parse_permission_prompt(screen.stdout) if screen.returncode == 0 else None
    choice = int(getattr(args, "choice", 0) or 0)
    expect = str(getattr(args, "expect", "") or "").strip()

    # Explicit command-permission choice selected by Bos after reading the command & reason.
    if choice > 0:
        if not prompt or prompt.get("kind") != "command":
            fc.safe_print_json({"ok": False, "unblocked": False, "error": "Dialog izin perintah tidak ditemukan di terminal worker."})
            sys.exit(1)
        if not expect or prompt.get("fingerprint") != expect:
            fc.safe_print_json({
                "ok": False,
                "unblocked": False,
                "stale": True,
                "error": "Dialog perintah sudah berubah; muat ulang dan baca perintah terbaru sebelum memilih.",
                "prompt": prompt,
            })
            sys.exit(1)
        opts = {int(o["number"]): str(o["label"]) for o in (prompt.get("options") or [])}
        if choice not in opts:
            fc.safe_print_json({"ok": False, "unblocked": False, "error": f"Pilihan {choice} tidak tersedia (opsi: {sorted(opts)})."})
            sys.exit(1)

        cur_sel = int(prompt.get("selected") or 1)
        delta = choice - cur_sel
        if delta != 0:
            key_dir = "down" if delta > 0 else "up"
            for _ in range(abs(delta)):
                kres = fc.hc_cmd(["keys", target, key_dir], timeout=8)
                if kres.returncode != 0:
                    fc.safe_print_json({"ok": False, "unblocked": False, "error": f"Gagal navigasi {key_dir}: {kres.stderr.strip()}"})
                    sys.exit(1)
                time.sleep(0.08)
            time.sleep(0.12)
            verify_scr = fc.hc_cmd(["read", "--lines", "0", target], timeout=8)
            recheck = fc.parse_permission_prompt(verify_scr.stdout) if verify_scr.returncode == 0 else None
            if (
                not recheck
                or recheck.get("kind") != "command"
                or recheck.get("fingerprint") != expect
                or int(recheck.get("selected") or 0) != choice
            ):
                fc.safe_print_json({
                    "ok": False,
                    "unblocked": False,
                    "error": "Cursor pilihan belum terverifikasi di nomor yang diminta; Enter dibatalkan demi keamanan.",
                    "prompt": recheck,
                })
                sys.exit(1)

        res = fc.hc_cmd(["keys", target, "enter"], timeout=8)
        opt_label = opts[choice]
        action = "deny" if opt_label.lower().startswith("no") else "allow"
        cmd_short = (prompt.get("command") or "").replace("\n", " ")[:120]
        _log_hook(slug, action, f"[{choice}] {cmd_short} — {opt_label}")
        fc.safe_print_json({
            "ok": res.returncode == 0,
            "unblocked": res.returncode == 0,
            "chosen": choice,
            "label": opt_label,
            "command": prompt.get("command") or "",
            "worker": slug,
            "target": target,
        })
        if res.returncode != 0:
            sys.exit(1)
        return

    if prompt and prompt.get("kind") == "trust":
        res = fc.hc_cmd(["keys", target, "enter"], timeout=8)
        _log_hook(slug, "allow", "Izinkan akses folder worktree")
        fc.safe_print_json({"ok": res.returncode == 0, "unblocked": True, "worker": slug, "target": target})
        return
    if prompt and prompt.get("kind") == "command":
        # Never approve a command unseen: open the worker tab & return parsed prompt so Bos chooses explicitly.
        tab_id = ((it or {}).get("worker") or {}).get("herdr_tab")
        if tab_id:
            fc.herdr_cmd(["do", "tab.select", json.dumps({"id": tab_id})])
        else:
            fc.herdr_cmd(["do", "agent.focus", json.dumps({"terminal": target})])
        fc.safe_print_json({
            "ok": True,
            "unblocked": False,
            "needs_review": True,
            "worker": slug,
            "target": target,
            "prompt": prompt,
        })
        return
    fc.safe_print_json({"ok": True, "unblocked": False, "reason": "tidak sedang di dialog izin", "worker": slug, "target": target})


def cmd_close(args: argparse.Namespace) -> None:
    slug, target, it = _resolve_target(args.name)
    tab_id = ((it or {}).get("worker") or {}).get("herdr_tab")
    if tab_id:
        fc.herdr_cmd(["do", "tab.close", json.dumps({"id": tab_id})])
    fc.hc_cmd(["kill", target], timeout=8)
    status = "dropped" if args.drop else "done"
    tracker.cmd_close(argparse.Namespace(name=slug, note=args.note or f"Worker ditutup ({status})"), status)


WORKER_BOOT_STATE_FILE = fc.STATE_DIR / "worker_boot.json"
WORKER_BOOT_COOLDOWN_SEC = 25


def resume_open_workers(
    space_id: str | None = None,
    target_name: str = "",
    *,
    focus: bool = False,
    force: bool = False,
) -> dict:
    """Automatically reopen chat sessions for open tracker workers whose agent exited/stopped."""
    fc.ensure_dirs()
    resumed: list[dict] = []
    skipped: list[dict] = []
    errors: list[dict] = []
    slug_filter = fc.normalize_worker_name(target_name) if target_name else ""

    with fc.file_lock("worker_boot"):
        live = fc.get_live_hc_terminals()
        active_space = space_id or fc.find_active_falcon_space_id(live)
        agy_telem = fc.read_all_agy_telemetry()
        boot_state = fc.read_json(WORKER_BOOT_STATE_FILE, {})
        if not isinstance(boot_state, dict):
            boot_state = {}
        now = time.time()
        data = tracker._load()

        for slug, it in sorted((data.get("items") or {}).items()):
            if slug_filter and slug != slug_filter:
                continue
            if it.get("status") in ("done", "dropped"):
                continue

            wm = dict(it.get("worker") or {})
            rec_term = str(wm.get("terminal") or "")
            live_t = fc.resolve_worker_terminal(slug, recorded_term=rec_term, live_terms=live)
            if fc.is_agent_terminal(live_t) and not force:
                skipped.append({"worker": slug, "reason": "already_running", "terminal": str(live_t.get("address") or "")})
                continue

            last_ts = float(boot_state.get(slug) or 0.0)
            if not force and (now - last_ts) < WORKER_BOOT_COOLDOWN_SEC:
                skipped.append({"worker": slug, "reason": "cooldown"})
                continue

            wt_str = str(it.get("worktree") or wm.get("worktree") or "")
            repo_str = str(it.get("repo") or wm.get("repo") or wt_str)
            if not wt_str:
                skipped.append({"worker": slug, "reason": "no_worktree"})
                continue
            wt_path = Path(wt_str).expanduser().resolve()
            repo_path = Path(repo_str).expanduser().resolve() if repo_str else wt_path
            if not wt_path.exists():
                skipped.append({"worker": slug, "reason": "worktree_missing", "worktree": str(wt_path)})
                continue

            engine = str(it.get("engine") or wm.get("engine") or "agy").lower()
            if engine not in ("agy", "opencode"):
                engine = "agy"
            branch = str(it.get("branch") or wm.get("branch") or "no-git")
            telem = agy_telem.get(str(wt_path)) or {}
            session_uuid = str(telem.get("session_uuid") or wm.get("session_uuid") or "").strip()
            prompt_file = Path(str(wm.get("prompt_file") or (fc.STATE_DIR / "prompts" / f"{slug}.md")))
            fallback_prompt = prompt_file.read_text(encoding="utf-8") if (not session_uuid and prompt_file.exists()) else ""

            if engine == "agy":
                fc.ensure_agy_trusted([repo_path, wt_path])

            argv = _build_worker_argv(
                engine,
                repo_path,
                branch,
                prompt=fallback_prompt,
                session_uuid=session_uuid,
                continue_session=(not session_uuid and not fallback_prompt),
            )
            boot_state[slug] = now
            fc.write_json(WORKER_BOOT_STATE_FILE, boot_state)

            try:
                tab_id, term_id, method = _launch_worker_session(
                    slug, engine, wt_path, argv, active_space, focus=bool(focus and slug_filter)
                )
            except RuntimeError as exc:
                boot_state[slug] = 0.0
                fc.write_json(WORKER_BOOT_STATE_FILE, boot_state)
                errors.append({"worker": slug, "error": str(exc)})
                continue

            # Clean up exited plain-shell tabs belonging to this worker so Android/desktop stay tidy.
            stale_cleaned: list[str] = []
            for old_t in live:
                old_addr = str(old_t.get("address") or "")
                if not old_addr or old_addr == term_id or fc.is_agent_terminal(old_t):
                    continue
                old_labels = old_t.get("labels") or {}
                old_where = str(old_t.get("where") or old_labels.get("where") or "").lower()
                if (
                    old_addr == rec_term
                    or old_labels.get("falcon.worker") == slug
                    or old_where.endswith(f"/ w-{slug}")
                ):
                    old_tab = str(old_labels.get("herdr.tab") or "")
                    if old_tab and old_tab != tab_id:
                        fc.herdr_cmd(["do", "tab.close", json.dumps({"id": old_tab})], timeout=6)
                    fc.hc_cmd(["kill", old_addr], timeout=6)
                    fc.hc_cmd(["rm", old_addr], timeout=6)
                    stale_cleaned.append(old_addr)

            with fc.file_lock("tracker"):
                tdata = tracker._load()
                if slug in tdata.get("items", {}):
                    cur_wm = dict(tdata["items"][slug].get("worker") or {})
                    cur_wm.update({
                        "host": "herdr",
                        "name": f"w-{slug}",
                        "engine": engine,
                        "herdr_tab": tab_id or cur_wm.get("herdr_tab", ""),
                        "terminal": term_id,
                        "spawn_method": method,
                        "worktree": str(wt_path),
                        "repo": str(repo_path),
                        "branch": branch,
                    })
                    if session_uuid:
                        cur_wm["session_uuid"] = session_uuid
                    tdata["items"][slug]["worker"] = cur_wm
                    tdata["items"][slug]["updated_at"] = fc.now_iso()
                    fc.write_json(fc.TRACKER_FILE, tdata)

            fc.append_event(
                "worker.autoresume",
                f"Auto-resumed {slug} ({engine}) -> {term_id}" + (f" [{session_uuid[:8]}]" if session_uuid else ""),
                {"worker": slug, "engine": engine, "terminal": term_id, "tab": tab_id, "session_uuid": session_uuid},
            )
            resumed.append({
                "worker": slug,
                "engine": engine,
                "terminal": term_id,
                "tab": tab_id,
                "session_uuid": session_uuid,
                "mode": "conversation" if session_uuid else ("prompt" if fallback_prompt else "continue"),
            })

    return {"ok": len(errors) == 0, "space": active_space or "", "resumed": resumed, "skipped": skipped, "errors": errors}


def cmd_resume(args: argparse.Namespace) -> None:
    out = resume_open_workers(
        target_name=args.name or "",
        focus=bool(args.focus),
        force=bool(args.force),
    )
    fc.safe_print_json(out)
    if not out.get("ok"):
        sys.exit(1)


def cmd_list(_args: argparse.Namespace) -> None:
    terms = fc.get_live_hc_terminals()
    fc.safe_print_json({"count": len(terms), "terminals": terms})


def cmd_discover_repos(_args: argparse.Namespace) -> None:
    roots_raw = fc.get_conf("FALCON_REPO_ROOTS", "~/development:~")
    roots = [Path(r).expanduser().resolve() for r in roots_raw.split(":") if r.strip()]
    seen: set[str] = set()
    repos: list[dict[str, str]] = []

    def add_if_repo(p: Path) -> None:
        try:
            rp = str(p.resolve())
            if rp not in seen and p.is_dir() and (p / ".git").exists():
                seen.add(rp)
                repos.append({"name": p.name, "path": rp})
        except Exception:
            pass

    add_if_repo(fc.FALCON_HOME)

    # Include known workspaces from agy settings.json (e.g. /mnt/windowsG/... repos)
    if fc.AGY_SETTINGS_FILE.exists():
        try:
            cfg = json.loads(fc.AGY_SETTINGS_FILE.read_text(encoding="utf-8"))
            for ws in cfg.get("trustedWorkspaces") or []:
                wp = Path(ws)
                if ".falcon/worktrees" not in str(wp):
                    add_if_repo(wp)
        except Exception:
            pass

    skip = {
        ".git", "node_modules", ".cache", ".local", ".config", ".cargo",
        ".rustup", ".npm", ".gemini", "miniconda3", "Android", "Downloads",
        "Gambar", "Musik", "Video", "Destop", "Dokumen",
    }
    for root in roots:
        if not root.exists():
            continue
        add_if_repo(root)
        try:
            for entry in sorted(root.iterdir()):
                if not entry.is_dir() or entry.name in skip or entry.name.startswith("."):
                    continue
                add_if_repo(entry)
        except PermissionError:
            continue
    fc.safe_print_json(repos[:60])


def main() -> None:
    p = argparse.ArgumentParser(description="Falcon Worker Manager")
    sub = p.add_subparsers(dest="cmd", required=True)

    ps = sub.add_parser("spawn")
    ps.add_argument("name")
    ps.add_argument("--repo", required=True)
    ps.add_argument("--engine", choices=["agy", "opencode"])
    ps.add_argument("--base", default="")
    ps.add_argument("--pr", default="")
    ps.add_argument("--kind", default="code", choices=["code", "review", "content", "docs", "video", "other"])
    ps.add_argument("--summary", default="")
    ps.add_argument("--task", default="")
    ps.add_argument("--focus", action="store_true")
    ps.add_argument("--no-tab", action="store_true")
    ps.add_argument("--allow-non-git", action="store_true", help="Izinkan folder non-git tanpa isolasi worktree")
    ps.add_argument("--force", action="store_true")
    ps.set_defaults(func=cmd_spawn)

    pm = sub.add_parser("send")
    pm.add_argument("name")
    pm.add_argument("message")
    pm.set_defaults(func=cmd_send)

    pf = sub.add_parser("send-falcon")
    pf.add_argument("message")
    pf.add_argument("--context", action="append")
    pf.add_argument("--key", default="")
    pf.add_argument("--guard", action="store_true", default=True)
    pf.set_defaults(func=cmd_send_falcon)

    pr = sub.add_parser("report")
    pr.add_argument("name")
    pr.add_argument("message", nargs="?", default="")
    pr.add_argument("--decision", default="")
    pr.add_argument("--option", action="append")
    pr.add_argument("--link", action="append", help="label|url")
    pr.add_argument("--notify", action="store_true")
    pr.add_argument("--no-notify", action="store_true")
    pr.set_defaults(func=cmd_report)

    pfo = sub.add_parser("focus")
    pfo.add_argument("name")
    pfo.set_defaults(func=cmd_focus)

    pub = sub.add_parser("unblock")
    pub.add_argument("name")
    pub.add_argument("--choice", type=int, default=0, help="Nomor opsi (1..N) untuk dialog 'Run this command?'")
    pub.add_argument("--expect", default="", help="Fingerprint dialog izin untuk mencegah salah-klik saat prompt berubah")
    pub.set_defaults(func=cmd_unblock)

    pcl = sub.add_parser("close")
    pcl.add_argument("name")
    pcl.add_argument("--drop", action="store_true")
    pcl.add_argument("--note", default="")
    pcl.set_defaults(func=cmd_close)

    pr_res = sub.add_parser("resume", help="Resume chat sessions for open workers whose agent is no longer running")
    pr_res.add_argument("name", nargs="?", default="")
    pr_res.add_argument("--focus", action="store_true")
    pr_res.add_argument("--force", action="store_true")
    pr_res.set_defaults(func=cmd_resume)

    pl = sub.add_parser("list")
    pl.set_defaults(func=cmd_list)

    pd = sub.add_parser("discover-repos")
    pd.set_defaults(func=cmd_discover_repos)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
