#!/usr/bin/env bash
set -euo pipefail

# Falcon Harness Sync — backup live Herdr configs into repo, or restore (recovery) repo -> live Herdr.
FALCON_HOME="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_APP_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
HERDR_CORE_DIR="${HERDR_CORE_HOME:-$HOME/.config/herdr-core}"
MODS=(
  falcon-sidebar
  falcon-topbar
  falcon-board
  falcon-worker
  falcon-inbox
  falcon-pr
  falcon-issue
  falcon-kanban
  falcon-stats
  falcon-spawn
)

usage() {
  echo "Usage: ./sync.sh <backup|restore|verify>"
  echo "  backup   Copy live ~/.config/herdr-* configs into ./herdr/"
  echo "  restore  Restore ./herdr/ back to ~/.config/herdr-* and verify mods"
  echo "  verify   Check Python syntax and all 10 Herdr mods"
}

verify_all() {
  echo "==> Checking Python scripts..."
  python3 -I -m py_compile "$FALCON_HOME"/scripts/*.py
  echo "    Python OK"

  if command -v herdr-app >/dev/null 2>&1; then
    echo "==> Checking Herdr mods..."
    for m in "${MODS[@]}"; do
      herdr-app check "$HERDR_APP_DIR/mods/$m" >/dev/null
      echo "    $m: OK"
    done
  else
    echo "    (herdr-app not found; skipping mod check)"
  fi
}

backup() {
  echo "==> Backing up live Herdr config -> $FALCON_HOME/herdr/"
  mkdir -p "$FALCON_HOME/herdr/app/themes" \
           "$FALCON_HOME/herdr/app/layouts" \
           "$FALCON_HOME/herdr/app/mods" \
           "$FALCON_HOME/herdr/core/templates"

  cp -f "$HERDR_APP_DIR/themes/falcon.json" "$FALCON_HOME/herdr/app/themes/falcon.json"
  cp -f "$HERDR_APP_DIR/layouts/falcon.json" "$FALCON_HOME/herdr/app/layouts/falcon.json"
  [ -f "$HERDR_APP_DIR/programs.json" ] && cp -f "$HERDR_APP_DIR/programs.json" "$FALCON_HOME/herdr/app/programs.json"
  [ -f "$HERDR_APP_DIR/AGENTS.local.md" ] && cp -f "$HERDR_APP_DIR/AGENTS.local.md" "$FALCON_HOME/herdr/app/AGENTS.local.md"

  for m in "${MODS[@]}"; do
    rm -rf "$FALCON_HOME/herdr/app/mods/$m"
    cp -a "$HERDR_APP_DIR/mods/$m" "$FALCON_HOME/herdr/app/mods/$m"
  done

  for tpl in falcon-worker-agy.md falcon-worker-opencode.md; do
    [ -f "$HERDR_CORE_DIR/templates/$tpl" ] && cp -f "$HERDR_CORE_DIR/templates/$tpl" "$FALCON_HOME/herdr/core/templates/$tpl"
  done

  # Ensure no stray generated files sneak in
  find "$FALCON_HOME/herdr" -name '*.error' -delete 2>/dev/null || true
  echo "==> Backup complete. Review with: git status && git diff"
}

restore() {
  echo "==> Restoring $FALCON_HOME/herdr/ -> live Herdr config"
  mkdir -p "$HERDR_APP_DIR/themes" \
           "$HERDR_APP_DIR/layouts" \
           "$HERDR_APP_DIR/mods" \
           "$HERDR_CORE_DIR/templates" \
           "$FALCON_HOME/state"

  # Keep safety backups if existing files differ
  TS="$(date +%Y%m%d-%H%M%S)"
  for f in themes/falcon.json layouts/falcon.json programs.json AGENTS.local.md; do
    if [ -f "$FALCON_HOME/herdr/app/$f" ]; then
      if [ -f "$HERDR_APP_DIR/$f" ] && ! cmp -s "$FALCON_HOME/herdr/app/$f" "$HERDR_APP_DIR/$f"; then
        cp -f "$HERDR_APP_DIR/$f" "$HERDR_APP_DIR/$f.bak-$TS"
      fi
      cp -f "$FALCON_HOME/herdr/app/$f" "$HERDR_APP_DIR/$f"
    fi
  done

  for m in "${MODS[@]}"; do
    if [ -d "$FALCON_HOME/herdr/app/mods/$m" ]; then
      rm -rf "$HERDR_APP_DIR/mods/$m"
      cp -a "$FALCON_HOME/herdr/app/mods/$m" "$HERDR_APP_DIR/mods/$m"
    fi
  done

  for tpl in falcon-worker-agy.md falcon-worker-opencode.md; do
    if [ -f "$FALCON_HOME/herdr/core/templates/$tpl" ]; then
      cp -f "$FALCON_HOME/herdr/core/templates/$tpl" "$HERDR_CORE_DIR/templates/$tpl"
    fi
  done

  chmod +x "$FALCON_HOME"/scripts/*.py "$FALCON_HOME/start.sh" "$FALCON_HOME/web-start.sh" "$FALCON_HOME/sync.sh" "$FALCON_HOME/install.sh" 2>/dev/null || true
  verify_all

  if command -v herdr-app >/dev/null 2>&1 && herdr-app status >/dev/null 2>&1; then
    echo "==> Reloading falcon layout in running Herdr window..."
    herdr-app do layout.switch '{"name":"falcon"}' >/dev/null 2>&1 || true
  fi
  echo "==> Restore complete."
}

case "${1:-}" in
  backup) backup ;;
  restore) restore ;;
  verify) verify_all ;;
  *) usage; exit 1 ;;
esac
