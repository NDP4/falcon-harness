#!/usr/bin/env bash
set -euo pipefail

FALCON_HOME="${FALCON_HOME:-$HOME/falcon}"
PID_FILE="$FALCON_HOME/state/web_server.pid"
LOG_FILE="$FALCON_HOME/state/web_server.log"
mkdir -p "$FALCON_HOME/state"

HOST="${FALCON_WEB_HOST:-$(tailscale ip -4 2>/dev/null | head -n1 || true)}"
HOST="${HOST:-127.0.0.1}"
PORT="${FALCON_WEB_PORT:-8765}"

is_running() {
  [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

print_url() {
  python3 -I "$FALCON_HOME/scripts/web_server.py" --host "$HOST" --port "$PORT" --print-url
  TS_DNS="$(tailscale status --json 2>/dev/null | python3 -c 'import sys,json; print((json.load(sys.stdin).get("Self") or {}).get("DNSName","").rstrip("."))' 2>/dev/null || true)"
  if [ -n "$TS_DNS" ]; then
    echo "HTTPS PWA (opsional bila HTTPS Tailscale aktif):"
    echo "  tailscale serve --bg http://$HOST:$PORT"
    echo "  -> https://$TS_DNS/"
  fi
}

case "${1:-start}" in
  start)
    if is_running; then
      echo "Falcon Web Companion sudah berjalan (PID $(cat "$PID_FILE"))."
    else
      setsid nohup python3 -I "$FALCON_HOME/scripts/web_server.py" --host "$HOST" --port "$PORT" </dev/null >"$LOG_FILE" 2>&1 &
      echo $! >"$PID_FILE"
      sleep 0.7
      if is_running; then
        echo "Falcon Web Companion aktif (PID $(cat "$PID_FILE"))."
      else
        echo "Gagal menjalankan Falcon Web Companion. Cek $LOG_FILE:"
        tail -n 20 "$LOG_FILE" || true
        exit 1
      fi
    fi
    print_url
    ;;
  stop)
    if is_running; then
      kill "$(cat "$PID_FILE")" 2>/dev/null || true
      rm -f "$PID_FILE"
      echo "Falcon Web Companion dihentikan."
    else
      echo "Falcon Web Companion tidak sedang berjalan."
    fi
    ;;
  restart)
    "$0" stop
    "$0" start
    ;;
  status)
    if is_running; then
      echo "AKTIF (PID $(cat "$PID_FILE")) — http://$HOST:$PORT/"
    else
      echo "MATI"
      exit 1
    fi
    ;;
  url)
    print_url
    ;;
  *)
    echo "Usage: ./web-start.sh <start|stop|restart|status|url>"
    exit 1
    ;;
esac
