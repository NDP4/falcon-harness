# Changelog

All notable changes to **Falcon Harness** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]
### Added
- **Falcon Web Companion (PWA)** (`scripts/web_server.py`, `web/`, `web-start.sh`) — mobile-first & desktop pitch-black dashboard accessible from Android/browser over Tailscale with token-to-`HttpOnly` cookie auth, CSRF protection, Service Worker, manifest, SVG/PNG icons, and full live controls (`Board`, `Inbox`, `PR`, `Issue`, `Kanban`, `+ Worker`, 1-click decisions, and fingerprint-verified `IZIN PERINTAH` `1–4`).
- Automatic worker session resume (`worker.py resume`, called automatically by `ensure_coordinator.py` on Herdr startup) so open workers reopen their exact prior conversation (`--conversation` / `--session` / `--continue`) inside the active `falcon` space without manual triggering.
- Inline command-permission review cards (`Reason`, command, and explicit options `1–4`) in `BOARD`, `WORKER`, and `SESI WORKER` backed by `parse_permission_prompt()` and fingerprint/cursor-verified `worker.py unblock --choice N --expect FP`.
- `scripts/ensure_coordinator.py` idempotent coordinator launcher (detects live coding agents vs. exited shells, protected by file lock + cooldown) and `falcon-harness.desktop` launcher in `install.sh`.
- Explicit `--allow-non-git` flag on `worker.py spawn` so non-Git projects (e.g., Google Apps Script / `.clasp.json`, docs) can still be delegated to dedicated worker tabs without weakening Git worktree isolation.
### Fixed
- Falcon Web Companion now skips background view rebuilds while any input/textarea/select is focused (and preserves draft quick-message text), preventing the mobile keyboard from closing every 6 seconds during polling; PR/Issue search filters now update cards in place.
- `ensure_coordinator.py` now waits briefly for restored spaces before creating a new `falcon` space and removes exited plain-shell coordinator/worker tabs on resume, preventing duplicate spaces and empty bash shells in Herdr Android/desktop.
- `github_sync.py` now fetches `--owner <login> --state open` PRs and counts non-draft owner-repo PRs awaiting review (`needs_review` / `prs_review_direct` / `prs_review_owner`), `falcon-pr`'s `PERLU DITINDAK` filter matches the Board count 1:1, and `falcon-board` auto-refreshes stale GitHub cache (>5m).
- Opening `herdr-app` directly on the `falcon` layout now auto-starts and readies the `falcon` coordinator agent via `falcon-sidebar`.
- `start.sh` now uses `ensure_coordinator.py --focus` instead of string-grepping `falcon / falcon`, so exited `bash` tabs are no longer mistaken for a live coordinator.
- Strengthened mandatory automatic worker-delegation and 1-click Inbox rules directly in `AGENTS.md` and `FALCON.md`.
- `sync.sh restore` copies `hc` templates from the repo instead of onto themselves.
- Worker spawn fails instead of silently running in the main checkout.
- An unreadable `agy` `settings.json` is no longer overwritten.
### Security
- `IZINKAN` no longer confirms command prompts unseen.
- `agy` workers no longer get `--add-dir` on the folder holding `.env`.
- Git guard: workers can push only to their own branch.

## [1.1.0] - 2026-12-28
### Added
- **MIT License** (`LICENSE`, Copyright 2026 NDP4) and License section in `README.md`.
- **Visual Architecture & Workflow Diagrams** in SVG and rendered PNG (`docs/images/architecture.{svg,png}`, `docs/images/workflow.{svg,png}`), embedded directly in `README.md` replacing ASCII art.
- **Pros & Cons Comparison** in `README.md` benchmarking Falcon Harness honestly against direct CLI agents, T3 Code / GUI clients, IDE extensions, and web/"virtual office" harnesses.

### Changed
- Rebranded documentation, local Herdr notes (`herdr/app/AGENTS.local.md`), and repository description to **Falcon Harness — Terminal-First AI Agent Orchestrator** (*Pitch-Black Multi-Worker Cockpit on Herdr*), removing previous edition naming.

## [1.0.0] - 2026-12-28
### Added
- Full **pitch-black (`#000000`)** theme (`herdr/app/themes/falcon.json`) and 3-column layout (`herdr/app/layouts/falcon.json`).
- **10 native GPUI Herdr mods**: `falcon-sidebar`, `falcon-topbar`, `falcon-board`, `falcon-worker`, `falcon-inbox`, `falcon-pr`, `falcon-issue`, `falcon-kanban`, `falcon-stats`, and `falcon-spawn`.
- **Python backend (`scripts/`, pure stdlib)** with atomic JSON + file locking, secret sanitization, and prompt-injection guards: `falcon_core.py`, `inbox.py`, `tracker.py`, `worker.py`, `github_sync.py`, `quota.py`, `notify.py`, `hook_permission.py`, and `dashboard_data.py`.
- **Dual-engine support**: Antigravity CLI (`agy`) coordinator & workers plus OpenCode (`opencode`) worker support inside isolated git worktrees (`.falcon/worktrees/<name>`).
- **Live telemetry & controls**: real `agy` token/cost/context-window tracking, live `agy usage` quota gauges, live `hc` terminal status sync (`KERJA` / `IZIN` / `IDLE` / `SELESAI` / `MATI`), live git worktree status, and auto-logged permission hooks.
- **Structured 1-click decision options**: mandatory `--option`/`--link` rules in `FALCON.md` & `worker_prompt.md`, automatic option/link extraction fallback, and inline clickable buttons in `Inbox`, `BOARD`, `KANBAN`, and `SESI WORKER`.
- **GitHub PR & Issue sync** via `gh` CLI with 8 PR filters, search, auto-refresh (`5m/10m/15m/30m/off`), comments, diff stats, and worker cross-linking.
- **Backup, Recovery & Portable Installer**: `sync.sh` (`backup`/`restore`/`verify`), `install.sh`, `start.sh`, `.env.example`, and comprehensive `README.md`.
