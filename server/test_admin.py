"""Isolated HTTP and SQLite checks for the optional control panel."""
import concurrent.futures
import json
import os
import secrets
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import admin
import calendar_store as store
import duallog_sync_server as api
from test_calendar import plan


class AdminTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.key = secrets.token_urlsafe()
        self.enterContext(patch.dict(os.environ, PARALLEL_ADMIN_TOKEN=self.key,
                                     PARALLEL_REGISTRATION="open", PARALLEL_TRUST_PROXY="1"))
        self.enterContext(patch.dict(api.ATTEMPTS, clear=True))
        self.http = api.make_server("127.0.0.1", 0, Path(tmp.name), Path(tmp.name) / "web")
        self.path = Path(tmp.name) / "calendar.sqlite3"
        threading.Thread(target=self.http.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)
        self.cookie = ""
        self.auth = dict(email="alpha@example.test", password="test-password")

    def call(self, path="state", data=None, status=200, token="", headers=None, method=None):
        url = path if path.startswith("/") else "/api/admin/" + path
        with closing(HTTPConnection("127.0.0.1", self.http.server_port, timeout=8)) as conn:
            conn.request(method or ("GET" if data is None else "POST"), url,
                         json.dumps(data) if data is not None else None,
                         {"Content-Type":"application/json", "Cookie":self.cookie,
                          "Authorization":"Bearer "+token, **(headers or {})})
            resp = conn.getresponse()
            result = json.loads(resp.read())
            self.assertEqual(resp.status, status, (path, result.get("error")))
            if resp.getheader("Set-Cookie"):
                self.header = resp.getheader("Set-Cookie")
                self.cookie = self.header.split(";")[0]
            return result

    def login(self):
        self.call("login", dict(token=self.key), headers={"X-Forwarded-Proto":"https"})

    def test_upgrade_preserves_accounts_sessions_and_items(self):
        legacy = self.path.with_name("legacy.sqlite3")
        with store.transaction(legacy) as db:
            db.executescript("""
                CREATE TABLE users(id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL,
                    name TEXT NOT NULL, password TEXT NOT NULL, room TEXT NOT NULL,
                    seen INTEGER DEFAULT 0, profile_rev INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE sessions(digest TEXT PRIMARY KEY, user TEXT NOT NULL
                    REFERENCES users(id), expires INTEGER NOT NULL);
                CREATE TABLE items(id TEXT PRIMARY KEY, owner TEXT NOT NULL,
                    rev INTEGER NOT NULL, value TEXT);
                INSERT INTO users VALUES('u','alpha@example.test','Alpha','fixture','room',1,3);
                INSERT INTO sessions VALUES('digest','u',4102444800000);
            """)
            db.execute("INSERT INTO items VALUES('a','u',1,?)", (json.dumps(plan),))
        for _ in range(2):
            store.initialize(legacy)
            with store.transaction(legacy) as db:
                user = dict(db.execute("SELECT * FROM users").fetchone())
                self.assertEqual(user, dict(id="u", email="alpha@example.test", name="Alpha",
                    password="fixture", room="room", seen=1, profile_rev=3, created=None, synced=None))
                self.assertEqual(tuple(db.execute("SELECT * FROM sessions").fetchone()),
                                 ("digest", "u", 4102444800000))
                self.assertEqual(tuple(db.execute("SELECT * FROM items").fetchone()),
                                 ("a", "u", 1, json.dumps(plan)))
                self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")

    def test_closed_default_and_auth(self):
        with patch.dict(os.environ, PARALLEL_ADMIN_TOKEN=""):
            self.http.admin = admin.Access()
            self.call("/admin", status=404)
            self.call("login", dict(token=self.key), 401)
        self.http.admin = admin.Access()
        for route in ("state","overview","login","logout","unpair","kick","all","reset","policy","create","revoke","unknown"):
            for method in ("GET","POST","DELETE","PUT","PATCH","OPTIONS"):
                self.assertEqual(self.call(route, {}, 401, self.key, method=method), {"error":"unauthorized"})
        self.login()
        for flag in ("HttpOnly","Secure","SameSite=Strict","Path=/api/admin"):
            self.assertIn(flag,self.header)
        self.call("policy",dict(policy="closed"),403,headers={"Sec-Fetch-Site":"cross-site"})
        self.call("policy",dict(policy="closed"),403,headers={"Content-Type":"text/plain"})
        old = self.cookie
        self.call("logout",{})
        self.assertIn("Max-Age=0",self.header)
        self.cookie = old
        self.call(status=401)
        self.login()
        self.http.admin.sessions = dict.fromkeys(self.http.admin.sessions,0)
        self.call(status=401)
        self.assertFalse(self.http.admin.sessions)

    def test_limit(self):
        for i in range(10):
            self.call("login",dict(token="bad"),401,headers={"CF-Connecting-IP":str(i)})
        self.call("login",dict(token=self.key),429)

    def test_tunnel(self):
        with patch.dict(os.environ, PARALLEL_TRUST_PROXY="cloudflare"):
            self.http.admin = admin.Access()
        for i in range(10):
            self.call("login",dict(token="bad"),401,headers={"X-Real-IP":str(i),"CF-Connecting-IP":"192.0.2.1"})
        self.call("login",dict(token=self.key),429,headers={"CF-Connecting-IP":"192.0.2.1"})
        self.call("login",dict(token=self.key),headers={"CF-Connecting-IP":"192.0.2.2","X-Forwarded-Proto":"https"})
        self.assertIn("Secure",self.header)
        self.assertEqual(self.call("overview"),dict(ok=True,users=0,pairs=0,plans=0,policy="open",writable=True))

    def test_browser_https(self):
        self.http.admin.proxy = False
        self.call("login", dict(token=self.key), headers={"Origin": "https://example.test"})
        self.assertIn("Secure", self.header)
        self.call("login", dict(token=self.key), headers={"X-Forwarded-Proto": "https"})
        self.assertNotIn("Secure", self.header)

    def test_signup(self):
        self.login()
        with patch.dict(os.environ, PARALLEL_REGISTRATION="closed"):
            self.assertEqual(self.call()["policy"],"closed")
        self.call("policy",dict(policy="closed"))
        store.initialize(self.path)
        self.call("/api/auth/register",self.auth,403)
        self.call("policy",dict(policy="invite"))
        self.call("/api/auth/register",self.auth,403)
        self.call("create",dict(note="invalid",count=0,days=2),400)
        for mode in ("expired","revoked","valid"):
            self.call("create",dict(note=mode,count=1,days=1))
            code = self.call()["codes"][0]["code"]
            body = dict(self.auth,registrationCode=code)
            if mode=="expired":
                with store.transaction(self.path) as db:
                    db.execute("UPDATE signup_codes SET expires=0")
            elif mode=="revoked":
                self.call("revoke",dict(code=code))
            else:
                break
            self.call("/api/auth/register",body,403)
        def attempt(i):
            try:
                self.call("/api/auth/register",dict(body,email=f"person{i}@example.test"))
                return 200
            except AssertionError as e:
                self.assertIn("registration_code",str(e))
                return 403
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            self.assertEqual(sorted(pool.map(attempt,range(2))),[200,403])
        self.assertEqual(len(self.call()["codes"][0]["uses"]),1)
        self.call("policy",dict(policy="open"))
        self.call("/api/auth/register",self.auth)

    def test_account_actions_and_logs(self):
        self.login()
        a = self.call("/api/auth/register",self.auth)
        uid, token = a["account"]["id"], a["sessionToken"]
        other = self.call("/api/auth/register",dict(self.auth,email="beta@example.test"))
        base = "/api/pairs/"+a["pairId"]+"/"
        code = self.call(base+"invites",{},token=token)["code"]
        self.call("/api/invites/accept",dict(code=code),token=other["sessionToken"])
        self.call(base+"changes",dict(ops=[dict(opId=store.uid("op"),value=plan,id="test-plan",base=0)]),token=token)
        self.call(base+"changes",dict(cursor=-1),400,token)
        with patch.object(store,"dispatch",side_effect=RuntimeError("secret-detail")):
            self.call(base+"changes",{},500,token)
        state = self.call()
        self.assertEqual([r["status"] for r in state["logs"]],[500,400,200])
        self.assertEqual(state["records"],dict(plans=1,total=1))
        self.assertGreater(state["size"],0)
        for secret in (token,store.digest(token),"password",plan["note"],plan["title"],"secret-detail"):
            self.assertNotIn(secret,json.dumps(state,ensure_ascii=False))
        user = next(u for u in state["users"] if u["id"]==uid)
        self.assertEqual(user["partnerId"],other["account"]["id"])
        self.assertTrue(user["synced"])
        self.call("unpair",dict(id=uid,partnerId="wrong"),409)
        self.call("unpair",dict(id=uid,partnerId=user["partnerId"]))
        self.assertFalse(any(u["partner"] for u in self.call()["users"]))
        self.assertEqual(self.call()["records"]["plans"],1)
        second = self.call("/api/auth/login",self.auth)["sessionToken"]
        self.call("kick",dict(id=uid,session=user["sessions"][0]["id"]))
        self.call("/api/auth/me",status=401,token=token)
        self.call("/api/auth/me",token=second)
        self.call("all",dict(id=uid))
        self.call("/api/auth/me",status=401,token=second)
        third = self.call("/api/auth/login",self.auth)["sessionToken"]
        self.call("reset",dict(id=uid,password="new-password"))
        self.call("/api/auth/me",status=401,token=third)
        self.call("/api/auth/login",self.auth,401)
        self.call("/api/auth/login",dict(self.auth,password="new-password"))

    def test_limit_logs(self):
        with store.transaction(self.path) as db:
            for _ in range(admin.LIMIT+3):
                admin.record(db,None,"storage",503,admin.time.monotonic())
            self.assertEqual(store.one(db,"SELECT count(*) FROM service_log")[0],admin.LIMIT)


if __name__=="__main__":
    unittest.main()
