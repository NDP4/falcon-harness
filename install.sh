#!/usr/bin/env bash
set -euo pipefail

# Falcon Harness Installer — reproducible setup for fresh machines, recovery, or sharing.
FALCON_HOME="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PATH="$HOME/.local/bin:$PATH"

echo "========================================"
echo "  Falcon AI Agent Harness — Installer   "
echo "========================================"
echo "Workspace: $FALCON_HOME"
echo

check_bin() {
  local name="$1" hint="$2"
  if command -v "$name" >/dev/null 2>&1; then
    printf "  [OK] %-10s -> %s\n" "$name" "$(command -v "$name")"
    return 0
  else
    printf "  [--] %-10s not found (%s)\n" "$name" "$hint"
    return 1
  fi
}

echo "==> 1. Checking dependencies..."
check_bin python3 "required: Python 3.10+" || { echo "Install python3 first."; exit 1; }
check_bin git     "required: Git"          || { echo "Install git first."; exit 1; }
check_bin curl    "required for Herdr installer" || { echo "Install curl first."; exit 1; }
check_bin gh      "optional/recommended: GitHub CLI (PR & Issue tabs)" || true
check_bin agy     "recommended: Antigravity CLI (default coordinator & worker)" || true
check_bin opencode "optional: OpenCode CLI (alternate worker engine)" || true

echo
echo "==> 2. Checking Herdr (herdr-app + herdr-core / hc)..."
if ! command -v herdr-app >/dev/null 2>&1 || ! command -v hc >/dev/null 2>&1; then
  if [ "${SKIP_HERDR_INSTALL:-0}" = "1" ]; then
    echo "    SKIP_HERDR_INSTALL=1 set — skipping Herdr installation."
  else
    echo "    Installing official Herdr app & herdr-core..."
    curl -fsSL https://releases.herdr.dev/app/install.sh | sh
  fi
else
  echo "  [OK] herdr-app  -> $(herdr-app --version 2>/dev/null || command -v herdr-app)"
  echo "  [OK] hc         -> $(hc --version 2>/dev/null || command -v hc)"
fi

echo
echo "==> 3. Initializing environment & state directories..."
mkdir -p "$FALCON_HOME/state"
if [ ! -f "$FALCON_HOME/.env" ] && [ -f "$FALCON_HOME/.env.example" ]; then
  cp "$FALCON_HOME/.env.example" "$FALCON_HOME/.env"
  echo "    Created .env from .env.example (edit it later for Telegram/Discord tokens)."
else
  echo "    .env already exists (kept untouched)."
fi

echo
echo "==> 4. Installing Herdr theme, layout, 10 mods, programs, and hc templates..."
chmod +x "$FALCON_HOME/sync.sh" "$FALCON_HOME/start.sh" "$FALCON_HOME/install.sh" "$FALCON_HOME"/scripts/*.py
"$FALCON_HOME/sync.sh" restore

echo
echo "==> 5. Pre-trusting $FALCON_HOME in Antigravity CLI (if present)..."
if [ -d "$HOME/.gemini/antigravity-cli" ]; then
  python3 -I -c "
import sys
sys.path.insert(0, '$FALCON_HOME/scripts')
import falcon_core as fc
added = fc.ensure_agy_trusted(['$FALCON_HOME'])
print('    trusted:', added if added else 'already trusted')
" || true
fi

echo
echo "==> 6. Installing desktop launcher (Falcon Harness)..."
mkdir -p "$HOME/.local/share/applications"
cat > "$HOME/.local/share/applications/falcon-harness.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Falcon Harness
Comment=Terminal-First AI Agent Orchestrator on Herdr
Exec=$FALCON_HOME/start.sh
Icon=herdr-app
Terminal=false
Categories=Development;
StartupWMClass=herdr-app
EOF
echo "    Created ~/.local/share/applications/falcon-harness.desktop"

echo
echo "==> 7. Refreshing initial quota & GitHub cache (best effort)..."
if command -v agy >/dev/null 2>&1; then
  python3 -I "$FALCON_HOME/scripts/quota.py" --refresh >/dev/null 2>&1 || true
fi
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  python3 -I "$FALCON_HOME/scripts/github_sync.py" --no-notify --quiet >/dev/null 2>&1 || true
fi

echo
echo "========================================"
echo "  Installation complete!"
echo "========================================"
echo "Next steps:"
echo "  1. (Optional) Edit $FALCON_HOME/.env for Telegram / Discord / model overrides"
echo "  2. (Optional) Sign in to gh:       gh auth login"
echo "  3. (Optional) Sign in to agy:      agy login"
echo "  4. Start Falcon Harness anytime:   $FALCON_HOME/start.sh"
echo
