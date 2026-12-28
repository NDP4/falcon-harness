# Falcon Harness Setup (Local Notes)

This machine runs **Falcon Harness** (a custom pitch-black terminal-first AI agent orchestrator built on **Herdr** + **Antigravity CLI (`agy`)** + **OpenCode**).

- **Workspace & Coordinator Home:** `~/falcon` (Git repo: private backup repository)
- **Coordinator Persona:** `~/falcon/FALCON.md` (default name: `falcon`, default engine: `agy --mode auto`)
- **Theme:** `themes/falcon.json` (pitch-black `#000000` + acid-lime `#d7ff00`)
- **Layout:** `layouts/falcon.json`
- **Custom Mods (10):**
  - `falcon-sidebar` — explorer, `IZIN · PUTUSAN`, `falcon` pinned coordinator + live worker list (no close buttons)
  - `falcon-topbar` — `Inbox`, `PR`, `Issue`, `Kanban`, `Ringkasan`, `Files`, `Changes`, `Worker`/`Board`, `+ Worker`
  - `falcon-board` — right-side board with `WORKER x/20`, `BIAYA HARI INI`, `PR PERLU REVIEW`, `ISSUE`, live `BENSIN · KUOTA AGY`, `IZIN` hook stats, `01 / PERLU DIJAWAB` (with 1-click decision options), `02 / DIKERJAIN`
  - `falcon-worker` — worker inspector (`RINGKAS`, `DETAIL`, `RIWAYAT`, `BOARD ▸`) with live git worktree, token/context %, and cost
  - `falcon-inbox` — inbox triage, `+ BARU` quick capture, snooze (`◷ 2J` + natural-language), 1-click options (`a`/`b`/`c` with `REKOMENDASI` highlight), replies
  - `falcon-pr` — GitHub PR tracker (`gh` CLI), 8 filters, search, auto-refresh, comments, send-to-Falcon
  - `falcon-issue` — GitHub Issue tracker (`gh` CLI), dynamic repo chips, search, auto-refresh, send-to-Falcon
  - `falcon-kanban` — 4-column Kanban (`01 ANTRE`, `02 DIKERJAIN`, `03 PERLU DIJAWAB`, `04 SELESAI`) + `SESI WORKER` modal with inline 1-click decisions
  - `falcon-stats` — `Ringkasan` analytics (7/14/30 hari, 6 KPI sparklines, bar/dual/stacked charts, 4 rankings)
  - `falcon-spawn` — dialog to spawn `agy` or `opencode` workers in isolated git worktrees
- **Backend Scripts:** `~/falcon/scripts/` (`python3 -I`)
- **Sync / Backup / Recovery:** `~/falcon/sync.sh backup` | `~/falcon/sync.sh restore` | `~/falcon/sync.sh verify`
- **Fresh Install:** `~/falcon/install.sh`
- **Daily Launcher:** `~/falcon/start.sh`
- **Safety:** Always keep prompt-injection guard active for UI→Falcon messages, keep external actions behind explicit user approval, and **sync + commit + push every config/code change to the Git repo**.
