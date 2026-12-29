"""Parallel — same-origin calendar API and static web app."""

from __future__ import annotations

import collections
import contextlib
import json
import mimetypes
import os
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import calendar_store as store
import admin

HOST = os.environ.get("PARALLEL_BIND", "127.0.0.1")
PORT = int(os.environ.get("PARALLEL_PORT", "8127"))
DATA_ROOT = Path(os.environ.get("PARALLEL_DATA", Path.home() / ".parallel" / "data")).expanduser()
STATIC_ROOT = Path(os.environ.get("PARALLEL_WEB", Path(__file__).resolve().parent.parent / "dist"))
VERSION = "1.3.3"
RATE_LOCK = threading.Lock()
ATTEMPTS = collections.defaultdict(collections.deque)


def throttle(ip, route):
    if route[:1] not in (["auth"], ["invites"]):
        return
    with RATE_LOCK:
        calls = ATTEMPTS[ip]
        t = time.monotonic()
        while calls and calls[0] < t - 60:
            calls.popleft()
        store.check(len(calls) < 45, "slow", 429)
        calls.append(t)


class SyncHandler(BaseHTTPRequestHandler):
    server_version = "Parallel"

    def _wake(self):
        with self.server.updated:
            self.server.epoch += 1
            self.server.updated.notify_all()

    def log_request(self, code="-", size="-"):
        if str(code).startswith("5"):
            print("Parallel request failed", code, flush=True)

    def _send(self, code, data, content="application/json; charset=utf-8", static=False):
        if not isinstance(data, bytes):
            data = json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()
        self.send_response(code)
        if getattr(self, "admin_cookie", None):
            self.send_header("Set-Cookie", self.admin_cookie)
        self.send_header("Content-Type", content)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "public,max-age=31536000,immutable" if static else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; object-src 'none'; frame-ancestors 'none'; "
            "base-uri 'none'; form-action 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'",
        )
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _files(self, path):
        relative = "index.html" if path == "/" else path.lstrip("/")
        root = self.server.web.resolve()
        candidate = (root / relative).resolve()
        if (
            not candidate.is_relative_to(root)
            or not candidate.is_file()
            or not (
                relative.startswith("assets/")
                or relative
                in {
                    "index.html",
                    "sw.js",
                    "favicon.svg",
                    "apple-touch-icon.png",
                    "app.webmanifest",
                    "icon-512.png",
                }
            )
        ):
            raise store.Problem(404, "not_found")
        mime = {
            ".js": "text/javascript; charset=utf-8",
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".webmanifest": "application/manifest+json",
            ".svg": "image/svg+xml",
        }.get(candidate.suffix, mimetypes.guess_type(relative)[0])
        self._send(
            200,
            candidate.read_bytes(),
            mime or "application/octet-stream",
            relative.startswith("assets/"),
        )

    def read_json(self, limit):
        length = int(self.headers.get("Content-Length", "0"))
        if limit < length <= 128 * 1024:
            self.rfile.read(length)
        store.check(0 <= length <= limit, "too_large", 413)
        body = json.loads(self.rfile.read(length) or b"{}")
        store.check(isinstance(body, dict))
        return body

    def _route(self):
        self.connection.settimeout(15)
        method = "GET" if self.command == "HEAD" else self.command
        path = urlsplit(self.path).path
        path_db = self.server.data / "calendar.sqlite3"
        if path in ("/admin", "/admin/") and method == "GET":
            page = self.server.web / "admin.html"
            store.check(self.server.admin.secret and page.is_file(), "not_found", 404)
            return self._send(200, page.read_bytes(), "text/html; charset=utf-8")
        if path == "/api/admin" or path.startswith("/api/admin/"):
            result = self.server.admin.handle(self, path[11:], method, path_db, VERSION)
            return self._send(200, result)
        if not path.startswith("/api/"):
            store.check(method == "GET", "not_found", 404)
            return self._files(path)
        route = path[5:].split("/")
        if method == "GET" and route == ["health"]:
            return self._send(200, {"ok": True, "version": VERSION, "time": store.now()})
        auth = self.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.startswith("Bearer ") else ""
        body = {}
        if method == "POST":
            limit = 66 * 1024 if route == ["auth", "avatar"] else 4 * 1024 * 1024
            body = self.read_json(limit)
            throttle(self.client_address[0], route)
        changes = route[:1] == ["pairs"] and route[2:] == ["changes"] and method == "POST"
        waited = 0
        writing = changes and (body.get("ops") or body.get("reactionOps"))
        if changes:
            self.event = "push" if writing else "pull"
        polling = changes and body.get("wait") is True and not writing and not body.get("ack")
        if polling or (changes and body.get("active") is True):
            # Record foreground presence on arrival. A cancelled or abandoned
            # long poll must not renew it when the response is sent later.
            condition = self.server.updated
            with condition:
                epoch = self.server.epoch
            delay = 0
            with store.transaction(path_db) as db:
                actor = store.session(db, token)
                self.actor = actor["id"]
                store.check(actor["room"] == route[1], "room", 403)
                other = store.partner_for(db, actor)
                arrived = body.get("active") is True and store.mark_active(db, actor)
                if polling:
                    head = store.one(db, "SELECT coalesce(max(rev),0) n FROM history")["n"]
                    left = store.presence_left(other)
                    partner = other["id"] if other else ""
                    # Profile changes do not advance the calendar cursor. Older
                    # clients send just the set of cached photo IDs (or neither).
                    if (body.get("cursor") == head
                            and body.get("partner") == partner
                            and body.get("partnerOnline", bool(left)) == bool(left)
                            and body.get("profileRev", actor["profile_rev"]) == actor["profile_rev"]
                            and ("reactionCursor" not in body or
                                 body["reactionCursor"] == store.reaction_version(db, actor["room"])[0])
                            and store.avatars_current(db, actor["id"], partner, body)):
                        delay = min(17, left / 1000) if left else 17
            if arrived and other:
                self._wake()
            # Wait without a transaction. Dispatch rechecks membership on wake.
            if delay:
                start = time.monotonic()
                with condition:
                    condition.wait_for(lambda: self.server.epoch != epoch, timeout=delay)
                waited = int(1000 * (time.monotonic() - start))
        with store.transaction(path_db) as db:
            if changes:
                self.actor = store.session(db, token)["id"]
            result = store.dispatch(db, method, route, body, token)
            if changes:
                admin.record(db, self.actor, self.event, 200, self.started)
        if changes:
            result["waitMs"] = waited
        if writing or route[-1] in {"accept", "leave", "poke", "name", "avatar"}:
            self._wake()
        self._send(200, result)

    def do_GET(self):
        self.started = time.monotonic()
        self.actor = self.event = self.admin_cookie = None
        try:
            self._route()
        except store.Problem as exc:
            if self.event and self.actor:
                self._failure(exc.status)
            # Unpairing can invalidate a poll just as its client aborts it.
            with contextlib.suppress(ConnectionError, TimeoutError):
                self._send(exc.status, {"error": exc.code})
        except (ValueError, OverflowError, UnicodeError, RecursionError):
            self._send(400, {"error": "invalid"})
        except (ConnectionError, TimeoutError):
            pass
        except (OSError, sqlite3.Error) as exc:
            print("Storage error", type(exc).__name__, flush=True)
            self._failure(503, "storage")
            self._send(503, {"error": "storage"})
        except Exception:
            self._failure(500, "exception")
            self._send(500, {"error": "internal"})

    def _failure(self, status, event=None):
        admin.failure(self.server.data / "calendar.sqlite3", self.actor,
                      event or self.event, status, self.started)

    do_HEAD = do_POST = do_DELETE = do_GET

    def unsupported(self):
        if urlsplit(self.path).path.startswith("/api/admin/"):
            return self.do_GET()
        self.send_error(501)

    do_OPTIONS = do_PUT = do_PATCH = do_TRACE = unsupported


def make_server(host=HOST, port=PORT, data=DATA_ROOT, web=STATIC_ROOT):
    if data.resolve().is_relative_to(web.resolve()):
        raise ValueError("Calendar data must be outside the web directory")
    store.initialize(data / "calendar.sqlite3")
    server = ThreadingHTTPServer((host, port), SyncHandler)
    server.data, server.web = data, web
    server.updated = threading.Condition()
    server.epoch = 0
    server.admin = admin.Access()
    return server


if __name__ == "__main__":
    os.umask(0o077)
    with make_server() as service:
        print(f"Parallel {VERSION} listening on {HOST}:{service.server_port}", flush=True)
        service.serve_forever()
