"""Optional single-process administration for Parallel's same-origin HTTP server."""

import collections
import contextlib
import hmac
import os
import secrets
import shutil
import sqlite3
import ssl
import threading
import time
from http.cookies import SimpleCookie, CookieError

import calendar_store as store
from calendar_store import check, now, one

TTL = 8 * 3600
LIMIT = 2000


class Access:
    def __init__(self):
        self.secret = os.environ.get("PARALLEL_ADMIN_TOKEN", "").strip().encode()
        mode = os.environ.get("PARALLEL_TRUST_PROXY")
        self.proxy = mode in ("1", "cloudflare")
        self.ip_header = "CF-Connecting-IP" if mode == "cloudflare" else "X-Real-IP"
        self.lock = threading.Lock()
        self.sessions = {}
        self.attempts = collections.deque()
        self.started = time.monotonic()
        self.key = secrets.token_bytes(32)

    def handle(self, handler, action, method, path, version):
        # A browser HTTPS origin can only strengthen the cookie flag. Forwarded
        # addresses for rate limiting require an explicitly trusted proxy.
        secure = (
            isinstance(handler.connection, ssl.SSLSocket)
            or handler.headers.get("Origin", "").startswith("https://")
            or (self.proxy and handler.headers.get("X-Forwarded-Proto") == "https")
        )
        cookie = SimpleCookie()
        with contextlib.suppress(CookieError):
            cookie.load(handler.headers.get("Cookie", ""))
        name = "parallel_admin"
        token = store.digest(cookie[name].value if name in cookie else "")
        login = method == "POST" and action == "login"
        with self.lock:
            t = time.monotonic()
            self.sessions = {k: v for k, v in self.sessions.items() if v > t}
            remaining = self.sessions.get(token, 0) - t
            check(self.secret and (login or remaining > 0), "unauthorized", 401)
            if login:
                while self.attempts and self.attempts[0][0] <= t - 60:
                    self.attempts.popleft()
                ip = handler.client_address[0]
                if self.proxy:
                    ip = handler.headers.get(self.ip_header) or ip
                check(len(self.attempts) < 100 and
                      sum(addr == ip for _, addr in self.attempts) < 10, "slow", 429)
                self.attempts.append((t, ip))
        body = {}
        if method == "POST":
            check(handler.headers.get_content_type() == "application/json" and
                  handler.headers.get("Sec-Fetch-Site", "same-origin") == "same-origin", "origin", 403)
            body = handler.read_json(4096)
        if login or (method == "POST" and action == "logout"):
            value = ""
            with self.lock:
                if login:
                    candidate = body.get("token")
                    check(isinstance(candidate, str) and
                          hmac.compare_digest(candidate.encode(), self.secret), "unauthorized", 401)
                    value = secrets.token_urlsafe(32)
                    self.sessions[store.digest(value)] = time.monotonic() + TTL
                self.sessions.pop(token, None)
            handler.admin_cookie = (
                f"{name}={value}; Max-Age={TTL if login else 0}; Path=/api/admin; HttpOnly; SameSite=Strict"
                + ("; Secure" if secure else "")
            )
            return {"ok": True}
        with store.transaction(path) as db:
            if method == "GET" and action == "overview":
                users, pairs = one(db, """
                    SELECT coalesce(sum(n),0), count(CASE WHEN n=2 THEN 1 END)
                    FROM (SELECT count(*) n FROM users GROUP BY room)
                """)
                plans = one(db, """SELECT count(*) FROM items WHERE value IS NOT NULL
                                AND json_extract(value,'$.kind')='plan'""")[0]
                return dict(ok=True, users=users, pairs=pairs, plans=plans,
                            policy=store.registration_policy(db), writable=os.access(path.parent, os.W_OK))
            if method == "GET" and action == "state":
                return dict(self.state(db, path, version), remaining=int(remaining*1000))
            check(method == "POST", "not_found", 404)
            self.change(db, action, body)
        handler._wake()
        return {"ok": True}

    def reference(self, digest):
        return hmac.digest(self.key, digest.encode(), "sha256").hex()[:24]

    def state(self, db, path, version):
        stamp = now()
        users = [dict(row, sessions=[]) for row in db.execute("""
            SELECT u.id,u.name,u.email,u.seen,u.created,u.synced,p.email partner,p.id partnerId
            FROM users u LEFT JOIN users p ON p.room=u.room AND p.id!=u.id ORDER BY u.rowid DESC
        """)]
        by_id = {u["id"]: u for u in users}
        for digest, user, expires in db.execute(
            "SELECT digest,user,expires FROM sessions WHERE expires>? ORDER BY expires DESC", (stamp,)
        ):
            by_id[user]["sessions"].append(dict(id=self.reference(digest), expires=expires))
        codes = [dict(r, uses=[]) for r in db.execute("SELECT * FROM signup_codes ORDER BY rowid DESC")]
        by_code = {r["code"]: r for r in codes}
        for code, email, at in db.execute("""
            SELECT code,email,at FROM signup_uses JOIN users ON users.id=signup_uses.user ORDER BY at DESC
        """):
            by_code[code]["uses"].append(dict(email=email, at=at))
        records = one(db, """SELECT count(*) total,
            count(CASE WHEN json_extract(value,'$.kind')='plan' THEN 1 END) plans
            FROM items WHERE value IS NOT NULL AND json_extract(value,'$.kind')!='label'""")
        logs = [dict(r) for r in db.execute("""
            SELECT at,level,event,status,ms,u.email FROM service_log l
            LEFT JOIN users u ON u.id=l.actor ORDER BY l.rowid DESC
        """)]
        disk = shutil.disk_usage(path.parent)
        size = one(db, "PRAGMA page_count")[0] * one(db, "PRAGMA page_size")[0]
        return dict(version=version, uptime=int(time.monotonic()-self.started), time=stamp,
                    size=size, free=disk.free, writable=os.access(path.parent, os.W_OK),
                    users=users, records=dict(records), policy=store.registration_policy(db),
                    codes=codes, logs=logs)

    def change(self, db, action, body):
        if action == "policy":
            mode = body.get("policy")
            check(mode in ("open", "invite", "closed"))
            db.execute("INSERT OR REPLACE INTO signup_policy VALUES(1,?)", (mode,))
        elif action == "create":
            note, count, days = (body.get(key) for key in ("note", "count", "days"))
            check(isinstance(note, str) and len(note) <= 80)
            check(type(count) is int and 1 <= count <= 10000)
            check(type(days) is int and 1 <= days <= 3650)
            db.execute("INSERT INTO signup_codes VALUES(?,?,?,?,0)",
                       (secrets.token_hex(10), note.strip(), count, now()+days*store.DAY))
        elif action == "revoke":
            code = body.get("code")
            check(isinstance(code, str))
            check(db.execute("UPDATE signup_codes SET revoked=1 WHERE code=?", (code,)).rowcount)
        else:
            check(action in ("reset", "unpair", "kick", "all"), "not_found", 404)
            uid = body.get("id")
            check(isinstance(uid, str))
            user = one(db, "SELECT * FROM users WHERE id=?", uid)
            check(user, "missing", 404)
            if action == "unpair":
                other = store.partner_for(db, user)
                check(other and other["id"] == body.get("partnerId"), "unpaired", 409)
                store.leave(db, user)
            elif action == "kick":
                for row in db.execute("SELECT digest FROM sessions WHERE user=?", (uid,)):
                    if self.reference(row[0]) == body.get("session"):
                        db.execute("DELETE FROM sessions WHERE digest=?", (row[0],))
                        return
                raise store.Problem(409, "missing")
            else:
                if action == "reset":
                    password = store.password_hash(body.get("password"))
                    db.execute("UPDATE users SET password=? WHERE id=?", (password, uid))
                db.execute("DELETE FROM sessions WHERE user=?", (uid,))
                db.execute("UPDATE users SET seen=0 WHERE id=?", (uid,))


def record(db, actor, event, status, started):
    level = "error" if status >= 500 else "warn" if status >= 400 else "info"
    stamp = now()
    if actor and status == 200:
        db.execute("UPDATE users SET synced=? WHERE id=?", (stamp, actor))
    db.execute("INSERT INTO service_log VALUES(?,?,?,?,?,?)",
               (stamp, level, actor, event, status, int((time.monotonic()-started)*1000)))
    db.execute("DELETE FROM service_log WHERE rowid<=last_insert_rowid()-?", (LIMIT,))


def failure(path, actor, event, status, started):
    # Diagnostics must not hide the original response or persist request/exception text.
    with contextlib.suppress(OSError, sqlite3.Error):
        with store.transaction(path) as db:
            record(db, actor, event, status, started)
