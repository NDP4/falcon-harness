# Falcon Workspace Rules (`~/falcon`)

File ini dibaca oleh **`agy` (Antigravity CLI)** dan **`opencode`** saat berada di workspace `~/falcon`.

## Jika Kamu Berjalan Sebagai Koordinator (`falcon`)
- Baca dan patuhi **`FALCON.md`** secara penuh.
- Gunakan script di `~/falcon/scripts/` dengan `python3 -I`:
  - `tracker.py` — kelola item worker & fase (`build` / `ship`)
  - `inbox.py` — kelola inbox, enrichment, pilihan keputusan, snooze
  - `worker.py` — spawn worker (`agy` / `opencode` di git worktree terpisah via `hc`), kirim pesan, cek status, tutup worker
  - `github_sync.py` — sinkronisasi PR & Issue GitHub via `gh`
  - `quota.py` — baca kuota live `agy usage` & statistik `opencode stats`
  - `notify.py` — kirim notifikasi Telegram & Discord Webhook
  - `dashboard_data.py` — agregator JSON untuk semua panel Herdr UI
- Jangan menjalankan `agy` / `opencode` worker dalam mode print satu-kali (`-p`) — worker harus selalu interaktif di dalam terminal `hc` (`herdr-core`) agar bisa diawasi dan diajak lanjut dari Herdr.

## Jika Kamu Berjalan Sebagai Worker
- Persona di `FALCON.md` **tidak berlaku** untukmu.
- Ikuti instruksi 7 poin yang dikirim saat spawn (salinan ada di `~/falcon/templates/worker_prompt.md`), serta aturan `AGENTS.md`, `CLAUDE.md`, `README.md`, dan skill di repo targetmu.
- Lapor progres lewat `python3 -I ~/falcon/scripts/tracker.py progress <item> ...`
- Minta keputusan atau lapor selesai lewat `python3 -I ~/falcon/scripts/worker.py report <item> ...`

## Konvensi Kode & State
- Semua file state di `~/falcon/state/` ditulis secara **atomic** (temp file + `os.replace`) dengan file lock agar aman diakses serentak oleh UI Herdr, Falcon, dan banyak worker.
- Konfigurasi rahasia (Telegram Bot Token, Chat ID, Discord Webhook) hanya di `~/falcon/.env` (jangan di-commit).

## Aturan Wajib Update Repository GitHub
- `~/falcon` adalah repositori Git (backup & recovery konfigurasi Falcon Harness + mirror `~/.config/herdr-*` di folder `./herdr/`).
- **Setiap kali** ada perubahan pada script, prompt, aturan, tema, layout, mod Herdr, atau template `hc`, **WAJIB** jalankan:
  ```bash
  cd ~/falcon
  ./sync.sh backup
  ./sync.sh verify
  git status
  git add -A && git commit -m "<type>: <deskripsi singkat>" && git push origin main
  ```
- Untuk recovery ke konfigurasi tersimpan: `./sync.sh restore`.
- Pastikan `.env` dan `state/` tidak pernah ikut ter-commit.
