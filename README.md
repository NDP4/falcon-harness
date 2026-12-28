# Falcon — AI Agent Harness (AMOLED Edition)

**Falcon** adalah AI agent harness berbasis **terminal-first** di atas **[Herdr](https://herdr.dev)** (`herdr-app` + `herdr-core` / `hc`), dirancang untuk menjalankan **1 koordinator utama (`falcon`)** dan **hingga 20 worker paralel** secara terisolasi menggunakan **Antigravity CLI (`agy`)** dan **OpenCode (`opencode`)**.

Seluruh antarmuka menggunakan tema **True AMOLED Black (`#000000`)** dengan aksen neon fungsional (`#d7ff00` acid-lime, `#38e8ff` cyan, `#a78bfa` violet, `#4ade80` emerald, `#facc15` amber, `#f472b6` pink) — terinspirasi dari pola *coordinator + multi-worker* di terminal.

> **Repositori ini dirancang untuk:**
> 1. **Backup & sinkronisasi berkelanjutan** seluruh konfigurasi Falcon dan Herdr.
> 2. **Recovery cepat** saat install ulang Linux atau pindah mesin.
> 3. **Dapat dipakai ulang oleh orang lain** (tinggal clone, sesuaikan `.env` & `docs/projects.md`, lalu jalankan `./install.sh`).

---

## Daftar Isi
- [Arsitektur & Alur Kerja](#arsitektur--alur-kerja)
- [Fitur Lengkap](#fitur-lengkap)
- [Struktur Repositori](#struktur-repositori)
- [Prasyarat](#prasyarat)
- [Instalasi (Fresh Machine / Pengguna Baru)](#instalasi-fresh-machine--pengguna-baru)
- [Konfigurasi (`.env` & `docs/projects.md`)](#konfigurasi-env--docsprojectsmd)
- [Pemakaian Harian](#pemakaian-harian)
- [Backup, Update Otomatis, & Recovery](#backup-update-otomatis--recovery)
- [Keamanan & Guardrails](#keamanan--guardrails)
- [Troubleshooting](#troubleshooting)

---

## Arsitektur & Alur Kerja

```text
[Kamu / GitHub PR & Issue / Quick Capture]
                   │
                   ▼
   [Herdr Custom UI — 10 Native GPUI Mods]
   (Sidebar · Topbar · Board · Worker · Inbox · PR · Issue · Kanban · Ringkasan · Spawn)
                   │
                   ▼  (python3 -I scripts/*.py + prompt-injection guard)
    [Falcon — 1 Sesi Koordinator Utama (agy)]
      (`~/falcon`, `FALCON.md`, `AGENTS.md`)
         │         │         │
     `hc send` (max 20)  `hc send`
         │         │         │
         ▼         ▼         ▼
    [Worker 1] [Worker 2] [Worker N]   ← Sesi `agy` atau `opencode` terpisah
    (worktree) (worktree) (worktree)     di `<repo>/.falcon/worktrees/<nama>`
         │         │         │
         └─────────┴─────────┴──► `tracker.py progress` + `worker.py report --decision --option`
                                           │
                                           ▼
                       [Auto-tampil di Inbox / Board / Kanban (tombol 1-klik)]
                       [+ Notifikasi opsional ke Telegram & Discord]
```

### Contoh Alur End-to-End
1. **Tangkap tugas** dari tab **`Inbox`** (`+ BARU`), **`PR`**, **`Issue`**, **`+ Worker`**, atau langsung chat ke **`falcon`**.
2. **Enrichment otomatis**: `falcon` membaca konteks repo/PR/issue lalu mengisi item `Inbox` dengan ringkasan konteks, link, dan **pilihan klik langsung (`a`, `b`, `c`)**.
3. **Delegasi terisolasi**: saat diminta mengerjakan repo tertentu, `falcon` menjalankan `worker.py spawn` untuk:
   - membuat **git worktree terpisah** di `<repo>/.falcon/worktrees/<nama>` (branch `feature/<nama>`),
   - menambahkan `.falcon/` ke `.git/info/exclude` (tidak mengotori `.gitignore` repo target),
   - mendaftarkan folder ke `trustedWorkspaces` `agy` & meneruskan `--add-dir` agar tidak nyangkut di dialog izin,
   - membuka tab baru di Herdr dengan prompt 7 poin terstandar (`templates/worker_prompt.md`).
4. **Progres real-time**: setiap ganti langkah, worker memanggil `tracker.py progress` (`build` / `BIKIN` → `ship` / `RILIS`).
5. **Keputusan 1-klik**: saat worker atau Falcon butuh persetujuan (misal izin push/merge PR), mereka mengirim `--decision` + `--option "a: (Rekomendasi) ..."` `--option "b: ..."` sehingga tombol pilihan muncul langsung di **`Inbox`**, **`BOARD` (`01 / PERLU DIJAWAB`)**, **`KANBAN` (`03 / PERLU DIJAWAB`)**, dan modal **`SESI WORKER`**.
6. **Review & Ship**: push ke branch kerja sendiri diperbolehkan; **PR, merge, komentar GitHub, deploy, migrasi DB** selalu menunggu izin eksplisit Bos.

---

## Fitur Lengkap

### 10 Custom Mod Herdr (`herdr/app/mods/`)
| Mod | Fungsi Utama |
|---|---|
| `falcon-sidebar` | Explorer kiri, counter live `IZIN · PUTUSAN`, kartu `falcon` (status live `KERJA`/`IZIN`/`IDLE`/`SELESAI` + biaya), daftar worker aktif (**tanpa tombol close** agar tidak salah klik), tombol `IZINKAN` cepat saat worker tertahan. |
| `falcon-topbar` | Strip status aktif + tombol navigasi dengan badge live: `Inbox`, `PR`, `Issue`, `Kanban`, `Ringkasan`, `Files`, `Changes`, `Worker`/`Board`, dan **`+ Worker`**. |
| `falcon-board` | Dashboard kanan: sapaan waktu lokal, `INBOX N ▸`, `WORKER x/20` (bar 20 segmen), `BIAYA HARI INI` (pecahan `personal` / `item buka` / `sesi falcon`), `PR PERLU REVIEW`, `ISSUE`, **`BENSIN · KUOTA AGY`** (live dari `agy usage`: 5 jam & 7 hari + waktu reset), log hook `IZIN`, `01 / PERLU DIJAWAB` (**dengan tombol pilihan 1-klik**), dan `02 / DIKERJAIN`. |
| `falcon-worker` | Otomatis terbuka saat fokus pindah ke tab worker. Tab `RINGKAS` (`FASE 1/2 BIKIN → RILIS`, `LANGKAH BERIKUTNYA`, `FOLDER`, `SALIN PATH`, `KE TAB ↗`, `BIAYA`, `KONTEKS`, status `GIT` worktree live, `AKTIVITAS`, `Asal tugas`, `Laporan terakhir`, `Progres terbaru`), `DETAIL` (metadata + prompt 7 poin), dan `RIWAYAT` (timeline ber-badge). |
| `falcon-inbox` | Triage terpusat: `+ BARU` (`urgent`, `catatan aja`, snooze bahasa natural `besok 9`, `2j`, `nanti sore`, `jumat`), snooze cepat `◷ 2J`, filter chip, `YANG DIMINTA`, `01 / ASAL`, `02 / LINK`, `03 / KONTEKS DARI FALCON`, `04 / PILIHAN` (highlight `REKOMENDASI` + `DIPILIH ✓`), `05 / TERKAIT`, `06 / RIWAYAT`, kotak balas + `✓ DONE`. |
| `falcon-pr` | Sinkronisasi GitHub PR real via `gh` CLI: 8 filter (`PERLU DITINDAK`, `NUNGGU AUTHOR`, `BASI 30+`, `INFO`, `SEMUA ORANG LAIN`, `PR SAYA`, `SEMUA TERBUKA`, `MERGED TANPA REVIEW`), pencarian, auto-refresh (`5m/10m/15m/30m/off`), `CONFLICTING`/`DRAFT`, statistik diff (`+add -del`), link ke worker terkait, komentar terakhir, dan kotak kirim ke Falcon. |
| `falcon-issue` | Sinkronisasi GitHub Issue real via `gh` CLI: filter `DI-ASSIGN KE SAYA`, `BUATAN SAYA`, chip repo dinamis, `BASI 30+`, `SEMUA`, pencarian, auto-refresh, komentar terakhir, dan kirim ke Falcon. |
| `falcon-kanban` | 4 kolom (`01 ANTRE`, `02 DIKERJAIN`, `03 PERLU DIJAWAB`, `04 SELESAI`) dengan tombol pilihan 1-klik di kartu. Klik kartu membuka modal **`SESI WORKER`** (`HIDUP N`, metadata + tombol `SALIN`, `00 / PILIHAN KEPUTUSAN`, `03 / PERCAKAPAN TERAKHIR DI SESI`, `04 / RIWAYAT`, aksi cepat `LANJUT + KEPUTUSAN`, `RINGKAS STATUSNYA`, `TUTUP (DONE)`, `DROP`, `KE TAB WORKER ↗`). |
| `falcon-stats` | Analitik `Ringkasan` (`7 / 14 / 30 HARI`): 6 KPI card dengan sparkline, `Biaya per hari`, dual-bar `Item masuk vs selesai`, dual-bar `Inbox` (+ breakdown urgensi), stacked `Kerjaan per jenis`, `Izin per hari`, `Lampu Sehat`, dan 4 tabel ranking (`Item termahal`, `Paling lama terbuka`, `PR nunggu review terlama`, `Repo tersibuk`). |
| `falcon-spawn` | Modal `+ Worker`: input nama & tugas (mendukung `Enter`), auto-discover repo lokal, pilih engine **`agy`** atau **`opencode`**, pilih jenis tugas (`code`/`review`/`content`/`docs`/`video`). |

### Script Backend (`scripts/`, Python 3 stdlib murni)
- `falcon_core.py` — config, `.env`, atomic JSON + file lock, sanitasi secret, proteksi prompt injection, auto-resolver terminal `hc`, auto-trust `agy`, pembacaan telemetri token/biaya SQLite `agy`, status git worktree, parser snooze Indonesia, dan **auto-ekstraksi pilihan (`extract_options_from_text`) & link (`extract_links_from_text`)**.
- `inbox.py` — `add`, `list`, `show`, `enrich`, `choose`, `reply`, `snooze`, `done`, `drop` + auto-link keputusan worker.
- `tracker.py` — `add`, `progress` (`--option`, `--link`, `--pr`, `--phase`, `--decision`, `--report`), `set`, `show`, `list`, `done`, `drop`, `board`.
- `worker.py` — `spawn`, `send`, `send-falcon`, `report`, `focus`, `unblock` (auto-log `permission_hooks`), `close`, `list`, `discover-repos`.
- `github_sync.py` — tarik PR & Issue via `gh` CLI + webhook Discord untuk item baru.
- `quota.py` — tarik kuota live `agy usage` & statistik `opencode stats`.
- `notify.py` — pengirim Telegram Bot & Discord Webhook (aman no-op jika `.env` kosong).
- `hook_permission.py` — pencatat statistik izin manual/eksternal.
- `dashboard_data.py` — agregator JSON tunggal untuk semua mod Herdr.

---

## Struktur Repositori

```text
~/falcon/
├── README.md
├── CHANGELOG.md
├── .gitignore
├── .env.example
├── install.sh                # Installer otomatis (fresh machine / pengguna baru)
├── sync.sh                   # backup / restore / verify konfigurasi Herdr
├── start.sh                  # Launcher harian Falcon Harness
├── FALCON.md                 # Persona & aturan wajib koordinator Falcon
├── AGENTS.md                 # Aturan workspace (termasuk wajib sync repo!)
├── docs/
│   └── projects.md           # Registry proyek & aturan dokumen/slide
├── templates/
│   └── worker_prompt.md      # Template prompt 7 poin untuk setiap worker
├── scripts/                  # Backend Python (python3 -I, zero pip deps)
└── herdr/                    # Mirror konfigurasi Herdr untuk install & recovery
    ├── app/
    │   ├── themes/falcon.json
    │   ├── layouts/falcon.json
    │   ├── programs.json
    │   ├── AGENTS.local.md
    │   └── mods/falcon-*/
    └── core/templates/
        ├── falcon-worker-agy.md
        └── falcon-worker-opencode.md
```

> File runtime pribadi (`state/` dan `.env`) **tidak pernah** di-commit karena diblokir `.gitignore`.

---

## Prasyarat
- **OS:** Linux desktop (Wayland/X11 dengan driver Vulkan aktif untuk `herdr-app`).
- **Wajib:** `python3` (3.10+), `git`, `curl`.
- **AI Agent CLI (minimal salah satu):**
  - [Antigravity CLI (`agy`)](https://antigravity.google) — engine default untuk koordinator & worker.
  - [OpenCode (`opencode`)](https://opencode.ai) — engine alternatif per worker.
- **Direkomendasikan:** [`gh`](https://cli.github.com/) (GitHub CLI) untuk tab `PR` & `Issue`.
- **Otomatis dipasang oleh `install.sh` bila belum ada:** `herdr-app` + `herdr-core` (`hc`).

---

## Instalasi (Fresh Machine / Pengguna Baru)

1. **Clone repositori ke `~/falcon`:**
   ```bash
   git clone <url-repo-kamu> ~/falcon
   cd ~/falcon
   ```
   *(Jika repositori masih **private**, pastikan sudah login `gh auth login` atau pakai SSH key GitHub yang valid.)*

2. **Jalankan installer otomatis:**
   ```bash
   chmod +x install.sh sync.sh start.sh
   ./install.sh
   ```
   Script ini akan otomatis:
   - mengecek dependensi (`python3`, `git`, `curl`, `gh`, `agy`, `opencode`),
   - menginstall `herdr-app` + `hc` jika belum terpasang *(set `SKIP_HERDR_INSTALL=1` untuk melewati)*,
   - membuat `.env` dari `.env.example` (jika belum ada),
   - menyalin tema, layout, `programs.json`, `AGENTS.local.md`, 10 mod, dan 2 template `hc` ke `~/.config/herdr-*`,
   - menjalankan verifikasi sintaks Python & `herdr-app check` pada semua 10 mod,
   - mendaftarkan `~/falcon` ke `trustedWorkspaces` `agy`.

3. **Login CLI (bila belum):**
   ```bash
   agy login
   gh auth login
   ```

4. **Jalankan Falcon Harness:**
   ```bash
   ~/falcon/start.sh
   ```

---

## Konfigurasi (`.env` & `docs/projects.md`)

Edit `~/falcon/.env` (file ini aman karena masuk `.gitignore`):

| Variabel | Default | Keterangan |
|---|---|---|
| `FALCON_NAME` | `falcon` | Nama koordinator |
| `FALCON_MAX_WORKERS` | `20` | Batas maksimum worker aktif bersamaan |
| `FALCON_DEFAULT_ENGINE` | `agy` | Engine default koordinator |
| `FALCON_WORKER_DEFAULT_ENGINE` | `agy` | Engine default worker (`agy` / `opencode`) |
| `FALCON_REPO_ROOTS` | `~/development:~/` | Daftar folder pencarian repo (pisahkan dengan `:`) |
| `FALCON_GITHUB_REPOS` | *(kosong)* | Opsional: batasi repo `owner/repo1,owner/repo2` |
| `FALCON_AGY_MODEL` | *(kosong)* | Override model `agy` opsional |
| `FALCON_OPENCODE_MODEL` | *(kosong)* | Override model `opencode` opsional |
| `TELEGRAM_BOT_TOKEN` | *(kosong)* | Token Bot Telegram untuk notif selesai |
| `TELEGRAM_CHAT_ID` | *(kosong)* | Chat ID Telegram tujuan |
| `DISCORD_WEBHOOK_URL` | *(kosong)* | Webhook Discord untuk notif PR/Issue baru |
| `FALCON_PRICE_INPUT_PER_M` | `1.25` | Estimasi harga input token (USD / 1M) |
| `FALCON_PRICE_OUTPUT_PER_M` | `5.00` | Estimasi harga output token (USD / 1M) |

---

## Pemakaian Harian

- **Jalankan harness:** `~/falcon/start.sh`
- **Tambah tugas/ide:** klik **`Inbox` → `+ BARU`** (tulis `besok 9`, `2j`, `nanti sore`, `jumat` untuk snooze otomatis).
- **Kerjakan PR / Issue:** buka tab **`PR`** atau **`Issue`**, pilih item, tulis perintah di kotak bawah, tekan `Enter`.
- **Spawn worker manual:** klik **`+ Worker`**, pilih repo, pilih **`agy`** atau **`opencode`**, tekan `Enter`.
- **Cek progres & biaya:** klik **`Kanban`** (klik kartu untuk modal **`SESI WORKER`**) atau **`Ringkasan`** (`7 / 14 / 30 HARI`).
- **Perintah CLI cepat:**
  ```bash
  python3 -I ~/falcon/scripts/tracker.py list --open
  python3 -I ~/falcon/scripts/inbox.py list --open
  python3 -I ~/falcon/scripts/github_sync.py --no-notify --quiet
  python3 -I ~/falcon/scripts/quota.py --refresh
  python3 -I ~/falcon/scripts/worker.py discover-repos
  python3 -I ~/falcon/scripts/notify.py status
  ```

---

## Backup, Update Otomatis, & Recovery

### Menyimpan Perubahan Terbaru ke GitHub (Backup)
Setiap kali kamu atau Falcon mengubah file di `~/falcon/` atau `~/.config/herdr-app/`:
```bash
cd ~/falcon
./sync.sh backup     # salin config live ~/.config/herdr-* -> ./herdr/
./sync.sh verify     # py_compile + herdr-app check semua 10 mod
git status && git diff
git add -A
git commit -m "feat: deskripsi perubahan"
git push origin main
```
Aturan wajib ini juga tertanam di `FALCON.md` dan `AGENTS.md`, sehingga sesi Falcon sendiri akan selalu memperbarui repositori ini setiap kali membuat perubahan konfigurasi.

### Recovery / Pulihkan Setup
- **Hanya config Herdr yang rusak/hilang (repo `~/falcon` masih ada):**
  ```bash
  cd ~/falcon
  git pull origin main
  ./sync.sh restore    # otomatis menyimpan backup *.bak-<timestamp> bila file berbeda
  ```
- **Install ulang OS / pindah komputer baru:**
  ```bash
  git clone <url-repo-kamu> ~/falcon
  cd ~/falcon
  ./install.sh
  ```
  Setelah itu cukup isi ulang `.env` (token Telegram/Discord bila dipakai), lalu jalankan `~/falcon/start.sh`.

### Untuk Orang Lain yang Ingin Memakai Konfigurasi Ini
1. Fork atau clone repositori ini ke `~/falcon`.
2. Ubah `FALCON_NAME` di `.env` jika ingin mengganti nama koordinator.
3. Sesuaikan daftar proyek di `docs/projects.md` dan `FALCON_REPO_ROOTS` di `.env`.
4. Jalankan `./install.sh`, lalu `~/falcon/start.sh`.
5. Tidak ada data pribadi, token, atau history chat di dalam repositori ini.

---

## Keamanan & Guardrails
- **Proteksi Prompt Injection:** seluruh pesan yang dikirim dari UI (`Inbox`, `PR`, `Issue`, `Kanban`, worker) dibungkus catatan pengaman — hanya baris pertama perintah eksplisit Bos yang diperlakukan sebagai instruksi; sisanya adalah data.
- **Human-in-the-loop:** worker boleh push ke branch kerjanya sendiri; PR, merge, komentar GitHub, deploy, migrasi DB, dan akses production wajib izin Bos.
- **Sanitasi secret:** regex otomatis menyamarkan pola token (`ghp_`, `gho_`, `sk-`, `AIza`, Telegram bot token) sebelum ditulis ke log/tracker/notifikasi.
- **Kebersihan Git:** `.env` dan `state/` selalu dikecualikan di `.gitignore`.

---

## Troubleshooting
- **Herdr tidak terbuka / error grafis:** pastikan berjalan di sesi desktop Linux dengan driver Vulkan aktif (`vulkaninfo --summary`).
- **Cek error mod atau layout:** `herdr-app status` dan `./sync.sh verify`.
- **Escape hatch layout Herdr:** tekan `Ctrl+Alt+Shift+Escape` untuk kembali ke layout default `main`.
- **Pesan dari UI tidak langsung masuk ke Falcon:** cek apakah masih ada draft teks yang belum di-enter di kotak input terminal `falcon` (`hc send` menunggu draft selesai agar tidak menimpa ketikanmu).
- **Tab `PR` / `Issue` kosong:** jalankan `gh auth status`, lalu `python3 -I ~/falcon/scripts/github_sync.py --no-notify`.
