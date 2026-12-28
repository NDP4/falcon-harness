# Changelog

All notable changes to **Falcon AI Agent Harness** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-28
### Added
- Full **AMOLED black (`#000000`)** theme (`herdr/app/themes/falcon.json`) and 3-column layout (`herdr/app/layouts/falcon.json`).
- **10 native GPUI Herdr mods**: `falcon-sidebar`, `falcon-topbar`, `falcon-board`, `falcon-worker`, `falcon-inbox`, `falcon-pr`, `falcon-issue`, `falcon-kanban`, `falcon-stats`, and `falcon-spawn`.
- **Python backend (`scripts/`, pure stdlib)** with atomic JSON + file locking, secret sanitization, and prompt-injection guards: `falcon_core.py`, `inbox.py`, `tracker.py`, `worker.py`, `github_sync.py`, `quota.py`, `notify.py`, `hook_permission.py`, and `dashboard_data.py`.
- **Dual-engine support**: Antigravity CLI (`agy`) coordinator & workers plus OpenCode (`opencode`) worker support inside isolated git worktrees (`.falcon/worktrees/<name>`).
- **Live telemetry & controls**: real `agy` token/cost/context-window tracking, live `agy usage` quota gauges, live `hc` terminal status sync (`KERJA` / `IZIN` / `IDLE` / `SELESAI` / `MATI`), live git worktree status, and auto-logged permission hooks.
- **Structured 1-click decision options**: mandatory `--option`/`--link` rules in `FALCON.md` & `worker_prompt.md`, automatic option/link extraction fallback, and inline clickable buttons in `Inbox`, `BOARD`, `KANBAN`, and `SESI WORKER`.
- **GitHub PR & Issue sync** via `gh` CLI with 8 PR filters, search, auto-refresh (`5m/10m/15m/30m/off`), comments, diff stats, and worker cross-linking.
- **Backup, Recovery & Portable Installer**: `sync.sh` (`backup`/`restore`/`verify`), `install.sh`, `start.sh`, `.env.example`, and comprehensive `README.md`.
