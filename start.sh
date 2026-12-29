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
  for _ in $(seq 1 30); do
    sleep 0.5
    herdr-app status >/dev/null 2>&1 && break
  done
fi

# Switch to falcon layout
herdr-app do overlay.close '{"id":"frame-welcome"}' >/dev/null 2>&1 || true
herdr-app do layout.switch '{"name":"falcon"}' >/dev/null 2>&1 || true

# Ensure live Falcon coordinator agent is running (handles missing tab or exited bash shell) & focus it
python3 -I "$FALCON_HOME/scripts/ensure_coordinator.py" --focus

echo "Falcon Harness aktif & standby di Herdr."
