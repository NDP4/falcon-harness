#!/usr/bin/env python3
"""Falcon Web Companion — zero-dependency stdlib HTTP/PWA server bound to Tailscale or localhost."""
from __future__ import annotations

import argparse
import hmac
import http.cookies
import json
import mimetypes
import os
import secrets
import subprocess
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dashboard_data  # noqa: E402
import falcon_core as fc  # noqa: E402

WEB_DIR = fc.FALCON_HOME / "web"
TOKEN_FILE = fc.STATE_DIR / "web_token"
COOKIE_NAME = "falcon_web_auth"
MAX_BODY_BYTES = 128 * 1024

STATIC_ALLOWLIST = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json; charset=utf-8"),
    "/sw.js": ("sw.js", "application/javascript; charset=utf-8"),
    "/icons/falcon-icon.svg": ("icons/falcon-icon.svg", "image/svg+xml"),
    "/icons/falcon-192.png": ("icons/falcon-192.png", "image/png"),
    "/icons/falcon-512.png": ("icons/falcon-512.png", "image/png"),
}


def detect_tailscale_ip() -> str:
    res = fc.run_cmd(["tailscale", "ip", "-4"], timeout=4)
    if res.returncode == 0:
        for line in res.stdout.splitlines():
            ip = line.strip()
            if ip.startswith("100."):
                return ip
    return ""


def get_or_create_token() -> str:
    env_tok = fc.get_conf("FALCON_WEB_TOKEN", "").strip()
    if env_tok:
        return env_tok
    fc.ensure_dirs()
    if TOKEN_FILE.exists():
        tok = TOKEN_FILE.read_text(encoding="utf-8").strip()
        if len(tok) >= 24:
            return tok
    tok = secrets.token_urlsafe(32)
    fd = os.open(str(TOKEN_FILE), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(tok + "\n")
    try:
        os.chmod(TOKEN_FILE, 0o600)
    except OSError:
        pass
    return tok


def _run_py(script: str, args: list[str], timeout: int = 45) -> tuple[int, dict[str, Any]]:
    cmd = ["python3", "-I", str(fc.FALCON_HOME / "scripts" / script), *args]
    res = fc.run_cmd(cmd, timeout=timeout)
    raw = (res.stdout or "").strip()
    err = (res.stderr or "").strip()
    parsed: Any = {}
    if raw:
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = {"raw": raw[:1000]}
    if isinstance(parsed, list):
        return res.returncode, {"ok": res.returncode == 0, "items": parsed}
    if not isinstance(parsed, dict):
        parsed = {"ok": res.returncode == 0, "value": parsed}
    if res.returncode != 0 and "error" not in parsed:
        parsed["error"] = err[:400] or raw[:400] or f"Exit {res.returncode}"
    parsed.setdefault("ok", res.returncode == 0)
    return res.returncode, parsed


def _check_secret_equal(candidate: str, expected: str) -> bool:
    if not candidate or not expected:
        return False
    return hmac.compare_digest(candidate.encode("utf-8"), expected.encode("utf-8"))


class FalconWebHandler(BaseHTTPRequestHandler):
    server_version = "FalconWeb/1.0"
    auth_token: str = ""

    def log_message(self, fmt: str, *args: object) -> None:
        # Suppress verbose request logs and never log query tokens.
        if os.environ.get("FALCON_WEB_VERBOSE") == "1":
            safe = fmt % args
            if "token=" in safe:
                safe = safe.split("token=")[0] + "token=[REDACTED]"
            sys.stderr.write(f"[falcon-web] {safe}\n")

    def _security_headers(self, *, is_sw: bool = False) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; "
            "connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'",
        )
        if is_sw:
            self.send_header("Service-Worker-Allowed", "/")

    def _send_json(self, code: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._security_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_html(self, code: int, html: str, set_cookie: str = "") -> None:
        body = html.encode("utf-8")
        self.send_response(code)
        self._security_headers()
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        if set_cookie:
            self.send_header("Set-Cookie", set_cookie)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _is_authenticated(self) -> bool:
        hdr = (self.headers.get("X-Falcon-Token") or "").strip()
        if _check_secret_equal(hdr, self.auth_token):
            return True
        auth = (self.headers.get("Authorization") or "").strip()
        if auth.lower().startswith("bearer ") and _check_secret_equal(auth[7:].strip(), self.auth_token):
            return True
        raw_cookie = self.headers.get("Cookie") or ""
        if raw_cookie:
            jar = http.cookies.SimpleCookie()
            try:
                jar.load(raw_cookie)
                morsel = jar.get(COOKIE_NAME)
                if morsel and _check_secret_equal(morsel.value, self.auth_token):
                    return True
            except http.cookies.CookieError:
                pass
        return False

    def _read_json_body(self) -> dict[str, Any] | None:
        ctype = (self.headers.get("Content-Type") or "").lower()
        if "application/json" not in ctype:
            self._send_json(415, {"ok": False, "error": "Content-Type harus application/json."})
            return None
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            self._send_json(400, {"ok": False, "error": "Content-Length tidak valid."})
            return None
        if length < 0 or length > MAX_BODY_BYTES:
            self._send_json(413, {"ok": False, "error": "Payload terlalu besar."})
            return None
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "JSON tidak valid."})
            return None
        if not isinstance(data, dict):
            self._send_json(400, {"ok": False, "error": "Payload harus objek JSON."})
            return None
        return data

    def _serve_static(self, path: str, *, set_cookie: str = "") -> None:
        entry = STATIC_ALLOWLIST.get(path)
        if not entry:
            self._send_json(404, {"ok": False, "error": "Tidak ditemukan."})
            return
        rel, ctype = entry
        full = (WEB_DIR / rel).resolve()
        if not str(full).startswith(str(WEB_DIR.resolve())) or not full.is_file():
            self._send_json(404, {"ok": False, "error": "Asset tidak ditemukan."})
            return
        data = full.read_bytes()
        self.send_response(200)
        self._security_headers(is_sw=(path == "/sw.js"))
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-cache" if path in ("/", "/index.html", "/sw.js", "/app.js", "/styles.css") else "public, max-age=3600")
        if set_cookie:
            self.send_header("Set-Cookie", set_cookie)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _is_https_request(self) -> bool:
        proto = (self.headers.get("X-Forwarded-Proto") or "").lower()
        return proto == "https"

    def do_GET(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        # Health endpoint exposes no data or secrets.
        if path == "/healthz":
            self._send_json(200, {"ok": True, "service": "falcon-web"})
            return

        # Allow public PWA shell assets (manifest, icons, CSS, JS, SW) without auth so installability works cleanly.
        # All data/actions live behind /api/* which strictly require auth token/cookie.
        if path in STATIC_ALLOWLIST and path not in ("/", "/index.html"):
            self._serve_static(path)
            return

        # Handle ?token=... one-time browser login on "/"
        if path in ("/", "/index.html"):
            tok_param = (qs.get("token") or [""])[0].strip()
            if tok_param and _check_secret_equal(tok_param, self.auth_token):
                secure_flag = "; Secure" if self._is_https_request() else ""
                cookie = f"{COOKIE_NAME}={self.auth_token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000{secure_flag}"
                self.send_response(302)
                self._security_headers()
                self.send_header("Set-Cookie", cookie)
                self.send_header("Location", "/")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return
            self._serve_static(path)
            return

        # All /api/* endpoints require valid authentication.
        if not self._is_authenticated():
            self._send_json(401, {"ok": False, "error": "Token akses tidak valid atau belum login."})
            return

        if path == "/api/session":
            self._send_json(200, {"ok": True, "authenticated": True})
            return

        if path == "/api/snapshot":
            raw_days = (qs.get("days") or ["7"])[0]
            try:
                days = int(raw_days)
            except ValueError:
                days = 7
            if days not in (7, 14, 30):
                days = 7
            snap = dashboard_data.build_snapshot(days=days)
            self._send_json(200, snap)
            return

        if path == "/api/repos":
            code, out = _run_py("worker.py", ["discover-repos"], timeout=15)
            self._send_json(200 if code == 0 else 500, out)
            return

        self._send_json(404, {"ok": False, "error": "Endpoint tidak ditemukan."})

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path

        if path == "/api/auth":
            body = self._read_json_body()
            if body is None:
                return
            tok = str(body.get("token") or "").strip()
            if not _check_secret_equal(tok, self.auth_token):
                self._send_json(401, {"ok": False, "error": "Token tidak cocok. Cek ~/falcon/web-start.sh url."})
                return
            secure_flag = "; Secure" if self._is_https_request() else ""
            cookie = f"{COOKIE_NAME}={self.auth_token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000{secure_flag}"
            self.send_response(200)
            self._security_headers()
            self.send_header("Set-Cookie", cookie)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            resp = json.dumps({"ok": True}).encode("utf-8")
            self.send_header("Content-Length", str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)
            return

        if not self._is_authenticated():
            self._send_json(401, {"ok": False, "error": "Sesi tidak valid. Masukkan token kembali."})
            return

        if self.headers.get("X-Requested-With") != "falcon-web":
            self._send_json(403, {"ok": False, "error": "Header proteksi CSRF tidak valid."})
            return

        body = self._read_json_body()
        if body is None:
            return

        if path == "/api/logout":
            self.send_response(200)
            self._security_headers()
            self.send_header("Set-Cookie", f"{COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            resp = json.dumps({"ok": True}).encode("utf-8")
            self.send_header("Content-Length", str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)
            return

        if path == "/api/sync":
            if body.get("quota"):
                _run_py("quota.py", ["--refresh"], timeout=25)
            code, out = _run_py("github_sync.py", ["--no-notify", "--quiet"], timeout=60)
            self._send_json(200 if code == 0 else 500, out)
            return

        if path == "/api/falcon/send":
            msg = str(body.get("message") or "").strip()
            if not msg:
                self._send_json(400, {"ok": False, "error": "Pesan kosong."})
                return
            args = ["send-falcon", msg]
            if body.get("key"):
                args += ["--key", str(body["key"])[:120]]
            for ctx in (body.get("context") or [])[:8]:
                if ctx:
                    args += ["--context", str(ctx)[:500]]
            code, out = _run_py("worker.py", args, timeout=30)
            self._send_json(200 if code == 0 else 500, out)
            return

        if path == "/api/inbox/add":
            title = str(body.get("title") or "").strip()
            if not title:
                self._send_json(400, {"ok": False, "error": "Judul wajib diisi."})
                return
            args = ["add", title, "--no-notify"]
            kind = str(body.get("kind") or "note")
            if kind in ("note", "task", "decision", "idea", "pr", "issue"):
                args += ["--kind", kind]
            if body.get("urgent"):
                args += ["--urgency", "urgent"]
            if body.get("snooze"):
                args += ["--snooze", str(body["snooze"])[:60]]
            if body.get("ask"):
                args += ["--ask", str(body["ask"])[:400]]
            code, out = _run_py("inbox.py", args, timeout=20)
            self._send_json(200 if code == 0 else 500, out)
            return

        if path == "/api/inbox/choose":
            item_id = str(body.get("id") or "").strip()
            choice = str(body.get("choice") or "").strip()
            if not item_id or not choice:
                self._send_json(400, {"ok": False, "error": "id dan choice wajib."})
                return
            code, out = _run_py("inbox.py", ["choose", item_id, choice], timeout=30)
            self._send_json(200 if code == 0 else 500, out)
            return

        if path == "/api/inbox/reply":
            item_id = str(body.get("id") or "").strip()
            text = str(body.get("text") or "").strip()
            if not item_id or not text:
                self._send_json(400, {"ok": False, "error": "id dan text wajib."})
                return
            code, out = _run_py("inbox.py", ["reply", item_id, text], timeout=30)
            self._send_json(200 if code == 0 else 500, out)
            return

        if path == "/api/inbox/snooze":
            item_id = str(body.get("id") or "").strip()
            when = str(body.get("when") or "2j").strip()
            if not item_id:
                self._send_json(400, {"ok": False, "error": "id wajib."})
                return
            code, out = _run_py("inbox.py", ["snooze", item_id, when], timeout=15)
            self._send_json(200 if code == 0 else 500, out)
            return

        if path == "/api/inbox/done":
            item_id = str(body.get("id") or "").strip()
            if not item_id:
                self._send_json(400, {"ok": False, "error": "id wajib."})
                return
            note = str(body.get("note") or "Ditutup dari Falcon Web").strip()
            code, out = _run_py("inbox.py", ["done", item_id, "--note", note], timeout=15)
            self._send_json(200 if code == 0 else 500, out)
            return

        if path == "/api/worker/unblock":
            name = str(body.get("name") or "").strip()
            if not name:
                self._send_json(400, {"ok": False, "error": "name wajib."})
                return
            args = ["unblock", name]
            choice = int(body.get("choice") or 0)
            expect = str(body.get("expect") or "").strip()
            if choice > 0:
                args += ["--choice", str(choice), "--expect", expect]
            code, out = _run_py("worker.py", args, timeout=25)
            self._send_json(200 if code == 0 else 409 if out.get("stale") else 500, out)
            return

        if path == "/api/worker/spawn":
            name = str(body.get("name") or "").strip()
            repo = str(body.get("repo") or "").strip()
            if not name or not repo:
                self._send_json(400, {"ok": False, "error": "name dan repo wajib."})
                return
            engine = str(body.get("engine") or "agy").lower()
            kind = str(body.get("kind") or "code").lower()
            args = ["spawn", name, "--repo", repo, "--engine", engine if engine in ("agy", "opencode") else "agy"]
            if kind in ("code", "review", "content", "docs", "video", "other"):
                args += ["--kind", kind]
            if body.get("task"):
                args += ["--task", str(body["task"])[:2000]]
            if body.get("allow_non_git"):
                args += ["--allow-non-git"]
            code, out = _run_py("worker.py", args, timeout=45)
            self._send_json(200 if code == 0 else 500, out)
            return

        if path == "/api/worker/action":
            name = str(body.get("name") or "").strip()
            action = str(body.get("action") or "").strip()
            if not name or action not in ("done", "drop"):
                self._send_json(400, {"ok": False, "error": "name dan action (done/drop) wajib."})
                return
            note = str(body.get("note") or f"{action} via Falcon Web").strip()
            code, out = _run_py("tracker.py", [action, name, "--note", note], timeout=15)
            self._send_json(200 if code == 0 else 500, out)
            return

        self._send_json(404, {"ok": False, "error": "Endpoint tidak ditemukan."})


def main() -> None:
    p = argparse.ArgumentParser(description="Falcon Web Companion (PWA)")
    default_host = fc.get_conf("FALCON_WEB_HOST", "").strip() or detect_tailscale_ip() or "127.0.0.1"
    default_port = int(fc.get_conf("FALCON_WEB_PORT", "8765") or "8765")
    p.add_argument("--host", default=default_host, help="Bind address (default: Tailscale IP or 127.0.0.1)")
    p.add_argument("--port", type=int, default=default_port, help="Port (default: 8765)")
    p.add_argument("--print-url", action="store_true", help="Print access URL with token and exit")
    args = p.parse_args()

    token = get_or_create_token()
    if args.print_url:
        print(f"http://{args.host}:{args.port}/?token={token}")
        return

    FalconWebHandler.auth_token = token
    server = ThreadingHTTPServer((args.host, args.port), FalconWebHandler)
    print(f"Falcon Web Companion listening on http://{args.host}:{args.port}/", flush=True)
    print("Run '~/falcon/web-start.sh url' to display the one-time login URL.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
