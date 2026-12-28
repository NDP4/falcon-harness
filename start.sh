#!/usr/bin/env bash
set -euo pipefail

FALCON_HOME="${FALCON_HOME:-$HOME/falcon}"
export PATH="$HOME/.local/bin:$PATH"

# Refresh live quota & GitHub cache in background if stale
python3 -I "$FALCON_HOME/scripts/quota.py" --refresh >/dev/null 2>&1 &
python3 -I "$FALCON_HOME/scripts/github_sync.py" --no-notify --quiet >/dev/null 2>&1 &

# Ensure herdr-app is running
if ! herdr-app status >/dev/null 2>&1; then
  nohup herdr-app >/dev/null 2>&1 &
  for _ in $(seq 1 20); do
    sleep 0.5
    herdr-app status >/dev/null 2>&1 && break
  done
fi

# Switch to falcon layout
herdr-app do overlay.close '{"id":"frame-welcome"}' >/dev/null 2>&1 || true
herdr-app do layout.switch '{"name":"falcon"}' >/dev/null 2>&1 || true

# Create falcon coordinator space if not already open
if ! python3 -I "$FALCON_HOME/scripts/falcon_core.py" >/dev/null 2>&1; then true; fi
if ! hc ls --json 2>/dev/null | grep -q 'falcon / falcon'; then
  OUT=$(herdr-app do space.new '{
    "name": "falcon",
    "folder": "'"$FALCON_HOME"'",
    "tab": "falcon",
    "argv": ["agy", "--mode", "auto", "--prompt-interactive", "Baca FALCON.md dan AGENTS.md di ~/falcon. Kamu adalah Falcon, koordinator utama. Sapa Bos singkat dalam Bahasa Indonesia, laporkan status tracker/inbox/PR saat ini, dan tunggu instruksi."],
    "focus": true
  }' 2>/dev/null || true)
  TERM_ID=$(printf '%s' "$OUT" | python3 -c "import sys,json; print(json.load(sys.stdin).get('terminal',''))" 2>/dev/null || true)
  if [ -n "$TERM_ID" ]; then
    hc label "$TERM_ID" falcon.role=coordinator >/dev/null 2>&1 || true
  fi
fi

echo "Falcon Harness aktif di Herdr."
