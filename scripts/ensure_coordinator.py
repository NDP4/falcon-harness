#!/usr/bin/env python3
"""Ensure the Falcon coordinator agent is running & ready inside Herdr (idempotent, lock-protected)."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import falcon_core as fc  # noqa: E402
import worker  # noqa: E402

BOOT_STATE_FILE = fc.STATE_DIR / "coordinator_boot.json"
BOOT_COOLDOWN_SEC = 20

BOOTSTRAP_PROMPT = (
    "Baca AGENTS.md dan FALCON.md di ~/falcon. Kamu adalah Falcon, koordinator utama (single point of contact). "
    "ATURAN WAJIB: (1) Untuk setiap permintaan yang menganalisa, mengaudit, mereview, atau mengubah repo/proyek lain, "
    "DILARANG mengerjakannya langsung di sesi ini — wajib cek tracker.py list --open lalu spawn worker otomatis via "
    "worker.py spawn (gunakan --allow-non-git hanya jika folder bukan repo git). "
    "(2) Setiap pertanyaan atau opsi tindak lanjut wajib dimasukkan ke Inbox dengan --option sebelum menjawab di chat. "
    "Sekarang sapa Bos singkat dalam Bahasa Indonesia, laporkan status tracker/inbox/PR saat ini, dan siap menerima instruksi."
)


def _find_space(coord: str, live: list[dict] | None = None) -> str | None:
    return fc.find_active_falcon_space_id(live)


def _wait_for_space(coord: str, live: list[dict] | None = None, attempts: int = 6, delay: float = 0.35) -> str | None:
    """Wait briefly for herdr-app to finish restoring existing spaces before creating a new one."""
    for idx in range(attempts):
        sp = _find_space(coord, live)
        if sp:
            return sp
        if idx < attempts - 1:
            time.sleep(delay)
    return None


def _cleanup_stale_coordinator_shells(coord: str, keep_addr: str) -> list[str]:
    """Remove exited plain-shell coordinator tabs so Android/desktop lists stay clean."""
    cleaned: list[str] = []
    coord_low = coord.lower()
    target_where = f"{coord_low} / {coord_low}"
    for t in fc.get_live_hc_terminals():
        addr = str(t.get("address") or "")
        if not addr or addr == keep_addr or fc.is_agent_terminal(t):
            continue
        labels = t.get("labels") or {}
        where = str(t.get("where") or labels.get("where") or "").lower()
        if labels.get("falcon.role") == "coordinator" or where == target_where:
            old_tab = str(labels.get("herdr.tab") or "")
            if old_tab:
                fc.herdr_cmd(["do", "tab.close", json.dumps({"id": old_tab})], timeout=6)
            fc.hc_cmd(["kill", addr], timeout=6)
            fc.hc_cmd(["rm", addr], timeout=6)
            cleaned.append(addr)
    return cleaned


def _focus_coordinator(entry: dict, space_id: str | None) -> None:
    addr = str(entry.get("address") or "")
    if addr:
        fc.herdr_cmd(["do", "agent.focus", json.dumps({"terminal": addr})], timeout=8)
    elif space_id:
        fc.herdr_cmd(["do", "space.select", json.dumps({"id": space_id})], timeout=8)
    fc.herdr_cmd(["do", "layout.select", json.dumps({"stack": "panel-body", "child": "falcon-board"})], timeout=8)
    fc.herdr_cmd(["do", "layout.show", json.dumps({"id": "panel"})], timeout=8)


def _kick_background_refresh() -> None:
    for script, args in (
        ("quota.py", ["--refresh"]),
        ("github_sync.py", ["--no-notify", "--quiet"]),
    ):
        try:
            subprocess.Popen(
                ["python3", "-I", str(fc.FALCON_HOME / "scripts" / script), *args],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
        except Exception:
            pass


def ensure_coordinator(
    focus: bool = False,
    quiet: bool = False,
    force_spawn: bool = False,
    cleanup_stale: bool = False,
) -> dict:
    coord = fc.get_coordinator_name()
    fc.ensure_dirs()
    with fc.file_lock("ensure_coordinator"):
        live = fc.get_live_hc_terminals()
        existing = fc.find_coordinator_entry(live, require_agent=True)
        space_id = _find_space(coord, live)
        if existing and not force_spawn:
            keep_addr = str(existing.get("address") or existing.get("name") or coord)
            if focus:
                _focus_coordinator(existing, space_id)
            cleaned = _cleanup_stale_coordinator_shells(coord, keep_addr) if cleanup_stale else []
            worker_out = worker.resume_open_workers(space_id=space_id, focus=False)
            return {
                "ok": True,
                "action": "already_running",
                "terminal": keep_addr,
                "agent": str(existing.get("agent") or ""),
                "space": space_id or "",
                "cleaned_shells": cleaned,
                "workers_resumed": worker_out.get("resumed", []),
                "workers_skipped": worker_out.get("skipped", []),
            }

        # Prevent rapid double-spawn when UI mods reload during startup.
        now = time.time()
        boot = fc.read_json(BOOT_STATE_FILE, {})
        last_ts = float(boot.get("ts") or 0) if isinstance(boot, dict) else 0.0
        if not force_spawn and (now - last_ts) < BOOT_COOLDOWN_SEC:
            return {"ok": True, "action": "cooldown", "wait_sec": round(BOOT_COOLDOWN_SEC - (now - last_ts), 1)}

        # Ensure herdr-app window is reachable and restored spaces are visible before spawning.
        st = fc.herdr_cmd(["status"], timeout=5)
        if st.returncode != 0:
            return {"ok": False, "action": "herdr_not_ready", "error": (st.stderr or st.stdout).strip()[:200]}
        if not space_id:
            space_id = _wait_for_space(coord, live)

        fc.ensure_agy_trusted([fc.FALCON_HOME])
        engine = fc.get_conf("FALCON_DEFAULT_ENGINE", "agy").strip().lower()
        if engine == "opencode":
            model = fc.get_conf("FALCON_OPENCODE_MODEL", "").strip()
            argv = ["opencode", "--auto"]
            if model:
                argv += ["--model", model]
            argv += ["--prompt", BOOTSTRAP_PROMPT]
        else:
            model = fc.get_conf("FALCON_AGY_MODEL", "").strip()
            argv = ["agy", "--mode", "auto"]
            if model:
                argv += ["--model", model]
            argv += ["--prompt-interactive", BOOTSTRAP_PROMPT]

        fc.write_json(BOOT_STATE_FILE, {"ts": now, "engine": engine, "iso": fc.now_iso()})
        _kick_background_refresh()

        if space_id:
            payload = {
                "name": coord,
                "space": space_id,
                "folder": str(fc.FALCON_HOME),
                "argv": argv,
                "focus": True,
            }
            res = fc.herdr_cmd(["do", "tab.new", json.dumps(payload)], timeout=20)
        else:
            payload = {
                "name": coord,
                "folder": str(fc.FALCON_HOME),
                "tab": coord,
                "argv": argv,
                "focus": True,
            }
            res = fc.herdr_cmd(["do", "space.new", json.dumps(payload)], timeout=20)

        term_id = ""
        tab_id = ""
        if res.returncode == 0 and res.stdout.strip():
            try:
                parsed = json.loads(res.stdout)
                term_id = str(parsed.get("terminal") or "")
                tab_id = str(parsed.get("tab") or "")
                space_id = str(parsed.get("space") or space_id or "")
            except Exception:
                pass
        if term_id:
            fc.hc_cmd(["label", term_id, "falcon.role=coordinator", f"falcon.engine={engine}"], timeout=8)
            fc.herdr_cmd(["do", "layout.select", json.dumps({"stack": "panel-body", "child": "falcon-board"})], timeout=8)
            fc.herdr_cmd(["do", "layout.show", json.dumps({"id": "panel"})], timeout=8)

        ok = res.returncode == 0 and bool(term_id)
        if not ok:
            fc.write_json(BOOT_STATE_FILE, {"ts": 0, "error": (res.stderr or res.stdout).strip()[:200]})
        fc.append_event(
            "coordinator.autostart",
            f"Coordinator {coord} ({engine}) spawned -> {term_id or 'failed'}",
            {"ok": ok, "terminal": term_id, "tab": tab_id, "space": space_id or ""},
        )
        cleaned = _cleanup_stale_coordinator_shells(coord, term_id) if ok else []
        worker_out = worker.resume_open_workers(space_id=space_id, focus=False) if ok else {"resumed": [], "skipped": []}
        return {
            "ok": ok,
            "action": "spawned" if ok else "failed",
            "terminal": term_id,
            "tab": tab_id,
            "space": space_id or "",
            "engine": engine,
            "cleaned_shells": cleaned,
            "workers_resumed": worker_out.get("resumed", []),
            "workers_skipped": worker_out.get("skipped", []),
            "error": "" if ok else (res.stderr or res.stdout).strip()[:240],
        }


def main() -> None:
    p = argparse.ArgumentParser(description="Ensure Falcon coordinator is running in Herdr")
    p.add_argument("--if-missing", action="store_true", help="Only spawn if no live coordinator agent exists")
    p.add_argument("--focus", action="store_true", help="Focus the coordinator tab if already running")
    p.add_argument("--force", action="store_true", help="Spawn a fresh coordinator tab even if one exists")
    p.add_argument("--cleanup-stale", action="store_true", help="Remove exited plain-shell coordinator tabs")
    p.add_argument("--quiet", action="store_true", help="Suppress stdout on success")
    args = p.parse_args()
    out = ensure_coordinator(
        focus=args.focus,
        quiet=args.quiet,
        force_spawn=args.force,
        cleanup_stale=args.cleanup_stale,
    )
    if not args.quiet or not out.get("ok"):
        fc.safe_print_json(out)
    if not out.get("ok"):
        sys.exit(1)


if __name__ == "__main__":
    main()
