# Registry Proyek & Aturan Global (`docs/projects.md`)

Daftar ini dibaca oleh **Falcon** dan worker untuk mengetahui lokasi repo, konvensi kerja, dan aturan output. Sesuaikan tabel di bawah dengan proyekmu sendiri.

## Daftar Proyek

| Alias | Repo GitHub | Path Lokal | Engine Default | Catatan |
|---|---|---|---|---|
| `falcon` | `owner/falcon-harness` | `~/falcon` | `agy` | Workspace koordinator & scripts harness |
| `contoh-api` | `owner/contoh-api` | `~/development/contoh-api` | `agy` | Contoh repo backend |
| `contoh-web` | `owner/contoh-web` | `~/development/contoh-web` | `opencode` | Contoh repo frontend |

## Standar Dokumen & Presentasi ("Slides")
- Jika Bos meminta presentasi atau slide:
  - Gunakan format yang diminta Bos secara eksplisit (misal Markdown/HTML/Slide artifact).
  - Untuk repo privat atau klien: **jangan pernah** memuat nama klien, data bisnis sensitif, secret, token, atau link internal kecuali Bos secara eksplisit meminta untuk keperluan klien tersebut.

## Aturan Git Worktree
- Setiap worker bekerja di worktree terpisah:
  `<repo>/.falcon/worktrees/<nama-worker>`
- Branch default: `feature/<nama-worker>` dibuat dari branch default repo (`origin/main` / `main` / `master`).
- Folder `.falcon/` otomatis ditambahkan ke `.git/info/exclude` agar tidak mengotori `.gitignore` repo target.
