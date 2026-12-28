# Changelog

All notable changes to **Falcon Harness** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]
### Fixed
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
