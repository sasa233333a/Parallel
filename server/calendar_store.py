"""Account-owned calendars with a shared label catalogue for each pair."""

from __future__ import annotations

import base64
import contextlib
import io
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from datetime import date
from pathlib import Path

DAY = 86_400_000
PRESENCE_MS = 29_000
AVATAR_LIMIT = 48 * 1024
KEY = re.compile(r"[a-zA-Z0-9_-]{3,128}")
DEFAULT_NAMES = dict(study="学习", work="工作", life="生活", health="运动", rest="休息", social="社交")
CATEGORIES = set(DEFAULT_NAMES)
PRIVATE = {"task", "journal", "label"}
REACTIONS = frozenset("🩷 👍 👎 ‼️ 😂 ✔️ 😍 🥰 🤗 😘 😎 🤔 😮 🥳 🤭 🥹 😭 😢 😴 😅 🙌 👏 💪 🤝 🙏 🫶 👀 🎉 🔥 ✨ 💯 ☕ 🌹 💡".split())
TAG = re.compile(r"tag-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")


def valid_category(cat):
    return isinstance(cat, str) and (cat in CATEGORIES or bool(TAG.fullmatch(cat)))


SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(
 id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
 password TEXT NOT NULL, room TEXT NOT NULL, seen INTEGER DEFAULT 0,
 profile_rev INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS user_room ON users(room);
CREATE TABLE IF NOT EXISTS signup_policy(id INTEGER PRIMARY KEY, mode TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS signup_codes(
 code TEXT PRIMARY KEY,note TEXT NOT NULL,quota INTEGER,expires INTEGER,revoked INTEGER);
CREATE TABLE IF NOT EXISTS signup_uses(
 code TEXT REFERENCES signup_codes(code),user TEXT PRIMARY KEY REFERENCES users(id),at INTEGER);
CREATE INDEX IF NOT EXISTS uses_by_code ON signup_uses(code);
CREATE TABLE IF NOT EXISTS service_log(
 at INTEGER,level TEXT,actor TEXT,event TEXT,status INTEGER,ms INTEGER);
CREATE TABLE IF NOT EXISTS avatars(
 owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 version TEXT NOT NULL, image BLOB NOT NULL CHECK(length(image) <= 49152));
CREATE TABLE IF NOT EXISTS sessions(
 digest TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites(
 id TEXT PRIMARY KEY, digest TEXT UNIQUE, issuer TEXT NOT NULL, room TEXT NOT NULL,
 target TEXT NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS history(
 rev INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, owner TEXT NOT NULL,
 value TEXT, changed INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS history_item ON history(id,rev);
CREATE TABLE IF NOT EXISTS items(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, rev INTEGER NOT NULL, value TEXT);
CREATE INDEX IF NOT EXISTS item_owner ON items(owner,rev);
CREATE TABLE IF NOT EXISTS receipts(
 actor TEXT NOT NULL, op TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
 PRIMARY KEY(actor,op));
CREATE TABLE IF NOT EXISTS nudges(
 id TEXT PRIMARY KEY, room TEXT NOT NULL, sender TEXT NOT NULL,
 recipient TEXT NOT NULL, sent INTEGER NOT NULL, read INTEGER);
CREATE TABLE IF NOT EXISTS reaction_versions(
 room TEXT PRIMARY KEY, rev INTEGER NOT NULL, cleared INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reactions(
 id TEXT PRIMARY KEY, room TEXT NOT NULL, actor TEXT NOT NULL, emoji TEXT, rev INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS reaction_room ON reactions(room,rev);
"""


class Problem(Exception):
    def __init__(self, status, code):
        self.status, self.code = status, code
        super().__init__(code)


def check(condition, code="invalid", status=400):
    if not condition:
        raise Problem(status, code)


def now():
    return int(time.time() * 1000)


def uid(prefix):
    return prefix + "-" + secrets.token_urlsafe(15)


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


def address(value):
    value = str(value or "").strip().lower()
    check(len(value) <= 254 and re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value), "email")
    return value


def password_hash(password, salt=None):
    check(isinstance(password, str) and 8 <= len(password) <= 256, "password")
    salt = salt or secrets.token_hex(16)
    return (
        salt
        + "."
        + hashlib.scrypt(
            password.encode(), salt=bytes.fromhex(salt), n=2**15, r=8, p=3, maxmem=64 * 1024**2
        ).hex()
    )


def initialize(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with contextlib.closing(sqlite3.connect(path)) as db:
        db.executescript(SCHEMA)
    # Existing pairs predate shared labels. Reconciliation writes only missing
    # or different definitions and leaves event IDs, timings and references alone.
    with transaction(path) as db:
        columns = {row["name"] for row in db.execute("PRAGMA table_info(users)")}
        for field in ("created", "synced"):
            if field not in columns:
                db.execute(f"ALTER TABLE users ADD COLUMN {field} INTEGER")
        if not any(row["name"] == "profile_rev" for row in db.execute("PRAGMA table_info(users)")):
            db.execute("ALTER TABLE users ADD COLUMN profile_rev INTEGER NOT NULL DEFAULT 0")
        pairs = db.execute(
            "SELECT a.id,b.id FROM users a JOIN users b ON a.room=b.room AND a.id<b.id"
        ).fetchall()
        for first, second in pairs:
            merge_labels(db, first, second)


@contextlib.contextmanager
def transaction(path):
    with contextlib.closing(sqlite3.connect(path, timeout=12)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        with db:
            db.execute("BEGIN IMMEDIATE")
            yield db


def one(db, sql, *params):
    return db.execute(sql, params).fetchone()


def session(db, token):
    result = one(
        db,
        """SELECT u.* FROM sessions s JOIN users u ON u.id=s.user
                        WHERE s.digest=? AND s.expires>?""",
        digest(token),
        now(),
    )
    check(result, "login", 401)
    return result


def partner_for(db, user):
    return one(db, "SELECT * FROM users WHERE room=? AND id!=?", user["room"], user["id"])


def presence_left(user):
    if not user or not user["seen"]:
        return 0
    age = now() - user["seen"]
    return PRESENCE_MS - age if 0 <= age < PRESENCE_MS else 0


def mark_active(db, user):
    was_online = bool(presence_left(user))
    db.execute("UPDATE users SET seen=? WHERE id=?", (now(), user["id"]))
    return not was_online


def change_avatar(db, user, body):
    check(set(body) == {"base", "image"})
    owner = user["id"]
    current = one(db, "SELECT version FROM avatars WHERE owner=?", owner)
    check(body["base"] == (current["version"] if current else ""), "avatar_changed", 409)
    if body["image"] is None:
        db.execute("DELETE FROM avatars WHERE owner=?", (owner,))
        return
    payload = body["image"]
    check(isinstance(payload, str) and 0 < len(payload) <= AVATAR_LIMIT * 4 // 3, "avatar")
    try:
        from PIL import Image
    except ImportError:
        raise Problem(503, "avatar_support")
    try:
        raw = base64.b64decode(payload, validate=True)
        with Image.open(io.BytesIO(raw), formats=["JPEG"]) as source:
            check(source.size == (256, 256), "avatar")
            # Only pixels cross this boundary. No metadata or trailing data survives.
            clean = Image.new("RGB", source.size)
            clean.paste(source)
        out = io.BytesIO()
        clean.save(out, "WEBP", quality=84, method=4)
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
        raise Problem(400, "avatar")
    check(0 < out.tell() <= AVATAR_LIMIT, "avatar")
    db.execute(
        """INSERT INTO avatars(owner,version,image) VALUES(?,?,?)
           ON CONFLICT(owner) DO UPDATE SET version=excluded.version,image=excluded.image""",
        (owner, uid("photo"), out.getvalue()),
    )


def profile(db, user, known=()):
    other = partner_for(db, user)

    def avatar(owner):
        if known is None:  # Older sync clients did not request photos.
            return {}
        row = one(db, "SELECT version FROM avatars WHERE owner=?", owner)
        if not row:
            return {}
        data = {"avatarId": row["version"]}
        if row["version"] not in known:
            image = one(db, "SELECT image FROM avatars WHERE owner=?", owner)["image"]
            data["avatar"] = "data:image/webp;base64," + base64.b64encode(image).decode("ascii")
        return data

    return {
        "profileRev": user["profile_rev"],
        "account": {"id": user["id"], "displayName": user["name"], "email": user["email"], **avatar(user["id"])},
        "pairId": user["room"],
        "partner": {
            "id": other["id"],
            "displayName": other["name"],
            "online": bool(presence_left(other)),
            **avatar(other["id"]),
        }
        if other
        else None,
    }


def updated_profile(db, owner, room):
    # Each member's full snapshot includes the other member. Keep the counter
    # on the account so it survives photo deletion and switching rooms.
    db.execute("UPDATE users SET profile_rev=profile_rev+1 WHERE room=?", (room,))
    return profile(db, one(db, "SELECT * FROM users WHERE id=?", owner))


def registration_policy(db):
    row = one(db, "SELECT mode FROM signup_policy WHERE id=1")
    mode = row[0] if row else os.environ.get("PARALLEL_REGISTRATION", "open")
    return mode if mode in ("open", "invite") else "closed"


def authenticate(db, body, register):
    email = address(body.get("email"))
    password = body.get("password")
    user = one(db, "SELECT * FROM users WHERE email=?", email)
    if register:
        mode = registration_policy(db)
        check(mode != "closed", "registration_closed", 403)
        code = body.get("registrationCode") or ""
        check(isinstance(code, str))
        code = code.strip().lower()
        if mode == "invite" or code:
            check(one(db, """SELECT 1 FROM signup_codes c WHERE code=? AND revoked=0
                  AND expires>? AND quota>(SELECT count(*) FROM signup_uses WHERE code=c.code)""",
                      code, now()), "registration_code", 403)
        check(not user, "registered", 409)
        name = str(body.get("displayName") or "").strip() or email.split("@")[0][:24]
        check(1 <= len(name) <= 24, "name")
        db.execute(
            "INSERT INTO users(id,email,name,password,room,created) VALUES(?,?,?,?,?,?)",
            (uid("u"), email, name, password_hash(password), uid("r"), now()),
        )
        user = one(db, "SELECT * FROM users WHERE email=?", email)
        if code:
            db.execute("INSERT INTO signup_uses VALUES(?,?,?)", (code, user["id"], now()))
    else:
        encoded = user["password"] if user else "0" * 32 + "." + "0" * 128
        candidate = password_hash(password, encoded.split(".")[0])
        check(hmac.compare_digest(encoded, candidate) and user, "credentials", 401)
    token = secrets.token_urlsafe(36)
    db.execute("DELETE FROM sessions WHERE expires<=?", (now(),))
    db.execute("INSERT INTO sessions VALUES(?,?,?)", (digest(token), user["id"], now() + 30 * DAY))
    return {**profile(db, user), "sessionToken": token}


def make_invite(db, user, body):
    check(not partner_for(db, user), "full", 409)
    target = address(body.get("email")) if body.get("email") else ""
    check(target != user["email"], "self")
    key, code, expires = uid("i"), secrets.token_urlsafe(16), now() + 7 * DAY
    db.execute("UPDATE invites SET state='revoked' WHERE issuer=? AND state='pending'", (user["id"],))
    db.execute(
        "INSERT INTO invites VALUES(?,?,?,?,?,?,?)",
        (key, digest(code), user["id"], user["room"], target, expires, "pending"),
    )
    return {"inviteId": key, "code": code, "expiresAt": expires}


def find_invite(db, code):
    check(isinstance(code, str) and 1 <= len(code) <= 128, "expired", 404)
    item = one(
        db,
        """SELECT i.*, u.name FROM invites i JOIN users u ON u.id=i.issuer
                      WHERE i.digest=? AND i.state='pending' AND i.expires>? AND u.room=i.room""",
        digest(code.strip()),
        now(),
    )
    check(item, "expired", 404)
    return item


def join(db, user, code):
    item = find_invite(db, code)
    check(not item["target"] or item["target"] == user["email"], "recipient", 403)
    check(user["id"] != item["issuer"], "self")
    check(not partner_for(db, user), "paired", 409)
    check(one(db, "SELECT count(*) n FROM users WHERE room=?", item["room"])["n"] == 1, "full", 409)
    db.execute(
        "UPDATE invites SET state='revoked' WHERE issuer IN (?,?) AND state='pending'",
        (user["id"], item["issuer"]),
    )
    db.execute("UPDATE invites SET state='accepted' WHERE id=?", (item["id"],))
    db.execute("UPDATE users SET room=? WHERE id=?", (item["room"], user["id"]))
    merge_labels(db, item["issuer"], user["id"])
    return updated_profile(db, user["id"], item["room"])


def record(row):
    return {
        "id": row["id"],
        "owner": row["owner"],
        "rev": row["rev"],
        "value": json.loads(row["value"]) if row["value"] else None,
    }


def visible(row, actor):
    entry = record(row)
    data = entry["value"]
    if entry["owner"] != actor:
        if not data or data["kind"] in PRIVATE or data.get("hidden"):
            return None
        data.pop("note", None)
        if data.get("guest") and data["guest"] != actor:
            return None
    return entry


def stamp(t):
    return type(t) is int and 0 < t < 4_102_444_800_000


def valid_span(start, end):
    return stamp(start) and stamp(end) and start < end <= start + 7 * DAY


def validate(data, key, actor):
    check(isinstance(data, dict))
    kind = data.get("kind")
    check(isinstance(kind, str) and kind in {"task", "plan", "log", "timer", "journal", "label"})
    if kind == "label":
        cat = data.get("cat")
        check(valid_category(cat) and key == "label-" + actor + "-" + cat)
        check(set(data) == {"kind", "cat", "title", "color", "archived"})
        check(isinstance(data["title"], str) and 0 < len(data["title"].strip()) <= 24)
        check(type(data["archived"]) is bool)
        check(isinstance(data["color"], str) and re.fullmatch("#[a-fA-F0-9]{6}", data["color"]))
    elif kind == "journal":
        day = data.get("day")
        try:
            check(isinstance(day, str) and date.fromisoformat(day).isoformat() == day)
        except ValueError:
            raise Problem(400, "invalid") from None
        check(key == "journal-" + actor + "-" + day)
        check(set(data) == {"kind", "day", "note"})
    else:
        check(not key.startswith(("journal-", "label-")))
        check(isinstance(data.get("title"), str) and 0 < len(data["title"].strip()) <= 160)
        check(valid_category(data.get("cat")))
        allowed = {"title", "cat", "kind", "note"}
        if kind == "task":
            allowed.add("duration")
            check(type(data.get("duration")) is int and 1 <= data["duration"] <= 1440)
        if kind == "plan":
            allowed |= {"start", "end", "guest", "answer", "skipped"}
            check(valid_span(data.get("start"), data.get("end")))
            check(type(data.get("skipped", False)) is bool)
            if data.get("guest"):
                check(
                    isinstance(data["guest"], str)
                    and data.get("answer") in ("pending", "accepted", "declined")
                )
            else:
                check("answer" not in data and "guest" not in data)
        if kind in ("log", "timer"):
            allowed |= {"ranges", "planId"}
            if kind == "timer":
                allowed.add("since")
                check(data.get("since") is None or stamp(data["since"]))
            else:
                allowed.add("hidden")
                check(type(data.get("hidden", False)) is bool)
            if "planId" in data:
                check(isinstance(data["planId"], str) and KEY.fullmatch(data["planId"]))
            parts = data.get("ranges")
            check(isinstance(parts, list) and int(kind == "log") <= len(parts) <= 1024)
            last = 0
            for part in parts:
                check(
                    isinstance(part, list) and len(part) == 2 and valid_span(*part) and last <= part[0]
                )
                last = part[1]
            check(not data.get("since") or data["since"] >= last)
        check(set(data) <= allowed)
    check(isinstance(data.get("note", ""), str) and len(data.get("note", "")) <= 4000)


def save(db, key, owner, data):
    value = json.dumps(data, ensure_ascii=False, separators=(",", ":")) if data else None
    revision = db.execute(
        "INSERT INTO history(id,owner,value,changed) VALUES(?,?,?,?)", (key, owner, value, now())
    ).lastrowid
    db.execute(
        """INSERT INTO items VALUES(?,?,?,?) ON CONFLICT(id)
                  DO UPDATE SET rev=excluded.rev, value=excluded.value""",
        (key, owner, revision, value),
    )
    # All writers, including old clients, pass here. A later undo or re-share
    # must not resurrect reactions from before a privacy transition.
    if not data or data["kind"] not in ("plan", "log") or data.get("hidden"):
        db.execute(
            """UPDATE reaction_versions SET rev=rev+1, cleared=rev+1
               WHERE room=(SELECT room FROM reactions WHERE id=?)""", (key,)
        )
        db.execute("DELETE FROM reactions WHERE id=?", (key,))
    return revision


def definitions(db, owner):
    rows = db.execute(
        """SELECT * FROM items WHERE owner=? AND id GLOB 'label-*'
           AND value IS NOT NULL ORDER BY rev""", (owner,)
    )
    return {entry["value"]["cat"]: entry for entry in map(record, rows)}


def distinct_label(label, names):
    # Different IDs may carry the same name after pairing or concurrent offline
    # creation. Keep both IDs so old plans and private records retain their tags.
    title = label["title"].strip()
    candidate = title
    n = 2
    while candidate.casefold() in names:
        suffix = f" ({n})"
        candidate = title[: 24 - len(suffix)].rstrip() + suffix
        n += 1
    return {**label, "title": candidate}


def merge_labels(db, first, second):
    members = {owner: definitions(db, owner) for owner in (first, second)}
    latest = {}
    for rows in members.values():
        for cat, entry in rows.items():
            if cat not in latest or latest[cat]["rev"] < entry["rev"]:
                latest[cat] = entry
    names = {name for cat, name in DEFAULT_NAMES.items() if cat not in latest}
    ordered = sorted(latest, key=lambda cat: (cat not in CATEGORIES, latest[cat]["rev"]))
    # The two personal lists may have had different last active labels.
    all_archived = not names and all(row["value"]["archived"] for row in latest.values())
    for cat in ordered:
        value = distinct_label(latest[cat]["value"], names)
        if all_archived and cat == "study":
            value["archived"] = False
        names.add(value["title"].casefold())
        for owner, rows in members.items():
            if cat not in rows or rows[cat]["value"] != value:
                save(db, f"label-{owner}-{cat}", owner, value)


def shared_label(db, actor, value):
    rows = definitions(db, actor)
    cat = value["cat"]
    names = {k: v for k, v in DEFAULT_NAMES.items() if k not in rows}
    active = bool(set(names) - {cat})
    for k, row in rows.items():
        names[k] = row["value"]["title"]
        active |= k != cat and not row["value"]["archived"]
    check(active or not value["archived"], "last_label", 409)
    return distinct_label(value, {v.strip().casefold() for k, v in names.items() if k != cat})


def leave(db, user):
    other = partner_for(db, user)
    check(other, "unpaired", 409)
    db.execute("DELETE FROM reactions WHERE room=?", (user["room"],))
    db.execute("DELETE FROM reaction_versions WHERE room=?", (user["room"],))
    for member in (user["id"], other["id"]):
        rows = db.execute(
            "SELECT * FROM items WHERE owner=? AND value IS NOT NULL", (member,)
        ).fetchall()
        for row in rows:
            item = record(row)["value"]
            if item.get("guest"):
                item.pop("guest")
                item.pop("answer")
                save(db, row["id"], member, item)
        db.execute("UPDATE users SET room=?, seen=0, profile_rev=profile_rev+1 WHERE id=?", (uid("r"), member))
    return profile(db, one(db, "SELECT * FROM users WHERE id=?", user["id"]))


# A move updates start and end together. Time changes invalidate an earlier RSVP.
def combine(base, current, proposed):
    if current == proposed or base == current:
        return proposed, True
    if base == proposed:
        return current, True
    if not base or not current or not proposed:
        return None, False
    if (
        not (base.get("kind") == current.get("kind") == proposed.get("kind"))
        or base.get("kind") == "timer"
    ):
        return None, False
    fields = set(base) | set(proposed) | set(current)

    def changed(data):
        keys = {field for field in fields if base.get(field) != data.get(field)}
        if keys & {"start", "end", "guest", "answer", "skipped"}:
            keys |= {"start", "end", "guest", "answer", "skipped"}
        if keys & {"ranges", "planId"}:
            keys |= {"ranges", "planId"}
        return keys

    local = changed(proposed)
    if any(current.get(k) != proposed.get(k) for k in changed(current) & local):
        return None, False
    result = dict(current)
    for field in local:
        if field in proposed:
            result[field] = proposed[field]
        else:
            result.pop(field, None)
    return result, True


def clock_transition(current, value, command):
    """A live button press advances the saved clock once, inside the write transaction."""
    check(isinstance(command, dict) and stamp(command.get("at")))
    check(value and value["kind"] == "timer")
    action = command.get("action")
    check(action in ("start", "pause", "resume"))
    ts = now()
    # A queued operation can arrive long after a connection failed. Do not
    # move that work to the time the device came back online.
    if abs(ts - command["at"]) > 15_000:
        return value
    # The client has sampled this server clock. Attribute the press to its
    # calibrated timestamp, not the end of the network trip or the write queue.
    ts = min(ts, command["at"])
    if action == "start":
        check(not current and not value["ranges"] and value.get("since"), "transition")
        return {**value, "since": ts}
    check(current and current["kind"] == "timer", "transition")
    parts = current["ranges"]
    start = current.get("since")
    if action == "resume":
        check(not start and value.get("since"), "transition")
        return {**current, "since": max(ts, parts[-1][1] if parts else 0)}
    check(start and not value.get("since"), "transition")
    return {**current, "since": None, "ranges": [*parts, [start, max(start + 1, ts)]]}


def apply(db, user, other, op, replies):
    check(isinstance(op, dict))
    actor = user["id"]
    key, op_id, base = op.get("id"), op.get("opId"), op.get("base")
    check(all(isinstance(x, str) and KEY.fullmatch(x) for x in (key, op_id)))
    check(type(base) is int and 0 <= base < 2**53 and "value" in op)
    row = one(db, "SELECT * FROM items WHERE id=?", key)
    receipt = one(db, "SELECT * FROM receipts WHERE actor=? AND op=?", actor, op_id)
    if receipt:
        check(receipt["id"] == key)
        return {"opId": op_id, "rev": receipt["revision"]}
    current = record(row)["value"] if row else None
    revision = row["rev"] if row else 0
    owner = row["owner"] if row else actor
    value = op["value"]

    def conflict(reason="changed"):
        return {"opId": op_id, "conflict": reason, "remote": visible(row, actor) if row else None}

    if op.get("reply"):
        check(
            other and other["id"] == owner and current and current.get("guest") == actor,
            "unavailable",
            409,
        )
        if base != revision:
            return conflict()
        check(isinstance(value, dict) and value.get("answer") in ("accepted", "declined", "pending"))
        value = {**current, "answer": value["answer"]}
    else:
        check(owner == actor, "read-only", 403)
        if value is not None:
            validate(value, key, actor)
        if "timerAction" in op:
            if base != revision:
                return conflict()
            value = clock_transition(current, value, op["timerAction"])
        if base != revision:
            old = one(db, "SELECT * FROM history WHERE id=? AND rev=?", key, base) if base else None
            if not old:
                if current != value:
                    return conflict()
            else:
                value, ok = combine(record(old)["value"], current, value)
                if not ok:
                    return conflict()
        if value is not None:
            validate(value, key, actor)
            if current:
                kinds = (current["kind"], value["kind"])
                check(
                    kinds[0] == kinds[1]
                    or kinds in (("timer", "log"), ("task", "plan"), ("plan", "task")),
                    "transition",
                )
            if value.get("guest"):
                check(other and other["id"] == value["guest"], "unpaired", 409)
                old = current or {}
                reset = any(
                    old.get(k) != value.get(k) for k in ("guest", "title", "start", "end", "skipped")
                )
                value = {**value, "answer": "pending" if reset else old["answer"]}
            if value["kind"] == "timer":
                active = one(
                    db,
                    """SELECT * FROM items WHERE owner=? AND id!=? AND
                                    json_extract(value,'$.kind')='timer'""",
                    actor,
                    key,
                )
                if active:
                    return {"opId": op_id, "conflict": "timer", "remote": visible(active, actor)}
    if other and current and current["kind"] == "label" and value is None:
        return conflict("invalid")  # Archive instead of breaking existing references.
    if other and value and value["kind"] == "label":
        value = shared_label(db, actor, value)
    if current != value:
        revision = save(db, key, owner, value)
        if op.get("reply"):
            replies[key] = (base, revision)
        if other and value and value["kind"] == "label":
            # Same transaction, separate account revisions. The partner edits
            # their own copy through normal version checks and conflict handling.
            peer = other["id"]
            save(db, f"label-{peer}-{value['cat']}", peer, value)
    db.execute("INSERT INTO receipts VALUES(?,?,?,?)", (actor, op_id, key, revision))
    return {"opId": op_id, "rev": revision}


def peer_labels(db, partner, actor):
    # Legacy display metadata remains limited to visible records. The editable
    # shared catalogue travels through the reader's own incremental label rows.
    if not partner:
        return []
    definitions = {}
    used = set()
    for row in db.execute("SELECT * FROM items WHERE owner=? AND value IS NOT NULL", (partner,)):
        if row["id"].startswith("label-"):
            item = record(row)
            data = item["value"]
            if data["kind"] == "label":
                data["archived"] = False
                definitions[data["cat"]] = item
        else:
            item = visible(row, actor)
            if item:
                used.add(item["value"].get("cat"))
    return [item for key, item in definitions.items() if key in used]


def legacy_item(item):
    if item and item["value"] and item["value"].get("cat") not in (None, *CATEGORIES):
        item["value"]["cat"] = "life"
    return item


def known_avatars(body):
    known = body.get("avatars")
    check(known is None or (isinstance(known, list) and len(known) <= 2 and
                           all(isinstance(k, str) and KEY.fullmatch(k) for k in known)))
    return known


def avatars_current(db, actor, partner, body):
    known = known_avatars(body)
    if known is None:  # Legacy clients do not cache photos.
        return True
    rows = db.execute("SELECT version FROM avatars WHERE owner IN (?,?)", (actor, partner))
    return set(known) == {row["version"] for row in rows}


def reaction_version(db, room):
    row = one(db, "SELECT rev,cleared FROM reaction_versions WHERE room=?", room)
    return tuple(row) if row else (0, 0)


def exchange_reactions(db, user, partner, body, reset, replies):
    room, actor = user["room"], user["id"]
    cursor, edits = body["reactionCursor"], body.get("reactionOps", [])
    check(type(cursor) is int and 0 <= cursor < 2**53)
    check(isinstance(edits, list) and len(edits) <= 50)
    head, cleared = reaction_version(db, room)
    results = []
    for edit in edits:
        check(isinstance(edit, dict) and set(edit) == {"id", "opId", "base", "target", "emoji"})
        key, op, emoji = edit["id"], edit["opId"], edit["emoji"]
        check(all(isinstance(s, str) and KEY.fullmatch(s) for s in (key, op)))
        check(all(type(n) is int and 0 <= n < 2**53 for n in (edit["base"], edit["target"])))
        check(emoji is None or (isinstance(emoji, str) and emoji in REACTIONS))
        # Check membership, ownership and current visibility before looking up
        # any reaction. Never include a target or its revision in a rejection.
        row = partner and one(db, "SELECT * FROM items WHERE id=? AND owner=?", key, partner)
        item = row and visible(row, actor)
        if not item or item["value"]["kind"] not in ("plan", "log"):
            results.append({"opId": op, "error": "unavailable"})
            continue
        old = one(db, "SELECT * FROM reactions WHERE room=? AND id=? AND actor=?", room, key, actor)
        rev = old["rev"] if old else 0
        # Absolute assignments and a persistent null after withdrawal make
        # retries idempotent even after another device changed its mind.
        if emoji != (old["emoji"] if old else None):
            # A successful RSVP in this transaction changes just the answer.
            # Accept the pre-RSVP target only for that exact revision pair.
            answered = replies.get(key) == (edit["target"], row["rev"])
            if edit["base"] != rev or (edit["target"] != row["rev"] and not answered):
                results.append({"opId": op, "error": "changed"})
                continue
            head += 1
            rev = head
            db.execute(
                "INSERT OR REPLACE INTO reaction_versions VALUES(?,?,?)", (room, head, cleared)
            )
            db.execute("INSERT OR REPLACE INTO reactions VALUES(?,?,?,?,?)",
                       (key, room, actor, emoji, rev))
        results.append({"opId": op, "rev": rev})
    reset = reset or cursor < cleared or cursor > head or cursor == 0
    changes = []
    if partner and head:
        for row in db.execute(
            """SELECT i.*, r.actor, r.emoji, r.rev AS version
               FROM reactions r JOIN items i ON i.id=r.id
               WHERE r.room=? AND r.rev>?""", (room, 0 if reset else cursor)
        ):
            if (row["actor"], row["owner"]) not in ((actor, partner), (partner, actor)):
                continue
            item = visible(row, row["actor"])
            if item and item["value"]["kind"] in ("plan", "log"):
                changes.append(dict(id=row["id"], actor=row["actor"], emoji=row["emoji"], rev=row["version"]))
    return dict(cursor=head, reset=reset, changes=changes, results=results)


def exchange(db, user, body):
    actor = user["id"]
    other = partner_for(db, user)
    partner = other["id"] if other else ""
    cursor, ops = body.get("cursor", 0), body.get("ops", [])
    check(type(cursor) is int and 0 <= cursor < 2**53)
    check(isinstance(ops, list) and len(ops) <= 150)
    known = known_avatars(body)
    supports_labels = body.get("labels") is True
    results = []
    replies = {}
    for op in ops:
        try:
            if (
                not supports_labels
                and isinstance(op, dict)
                and isinstance(op.get("value"), dict)
                and not op.get("reply")
                and isinstance(op.get("id"), str)
            ):
                # Preserve the custom tag when an older device edits a record displaying the fallback.
                existing = one(db, "SELECT * FROM items WHERE id=? AND owner=?", op["id"], actor)
                previous = record(existing)["value"] if existing else None
                if (
                    previous
                    and previous.get("cat", "").startswith("tag-")
                    and op["value"].get("cat") == "life"
                ):
                    op["value"]["cat"] = previous["cat"]
            outcome = apply(db, user, other, op, replies)
            if not supports_labels and outcome.get("remote"):
                legacy_item(outcome["remote"])
            results.append(outcome)
        except Problem as exc:
            if exc.status == 403:
                raise
            if not isinstance(op, dict) or not isinstance(op.get("opId"), str):
                raise
            results.append({"opId": op["opId"], "conflict": exc.code, "remote": None})
        except (TypeError, ValueError, OverflowError):
            raise Problem(400, "invalid") from None
    head = one(db, "SELECT coalesce(max(rev),0) n FROM history")["n"]
    reset = cursor == 0 or cursor > head or (body.get("partner") or "") != partner
    if reset:
        cursor = 0
    items = []
    peer_changed = reset
    for row in db.execute(
        "SELECT * FROM items WHERE rev>? AND owner IN (?,?) ORDER BY rev", (cursor, actor, partner)
    ):
        peer_changed |= row["owner"] == partner
        if not supports_labels and row["id"].startswith("label-"):
            continue
        item = visible(row, actor)
        if not supports_labels:
            legacy_item(item)
        if item is not None:
            items.append(item)
        elif not reset and row["owner"] == partner:
            # Send removal only when this partner could see the previous value.
            previous = one(
                db,
                "SELECT * FROM history WHERE id=? AND rev<=? ORDER BY rev DESC LIMIT 1",
                row["id"],
                cursor,
            )
            if previous and visible(previous, actor):
                items.append({"id": row["id"], "owner": partner, "rev": row["rev"], "value": None})
    if body.get("ack") and isinstance(body["ack"], str):
        db.execute(
            "UPDATE nudges SET read=? WHERE id=? AND recipient=? AND room=? AND read IS NULL",
            (now(), body["ack"], actor, user["room"]),
        )
    nudge = one(
        db,
        """SELECT id,sent FROM nudges WHERE room=? AND recipient=? AND read IS NULL
                       AND sent>? ORDER BY sent LIMIT 1""",
        user["room"],
        actor,
        now() - DAY,
    )
    return {
        **profile(db, user, known),
        "cursor": head,
        "reset": reset,
        "changes": items,
        **({"reactions": exchange_reactions(db, user, partner, body, reset, replies)}
           if "reactionCursor" in body else {}),
        **({"peerLabels": peer_labels(db, partner, actor)} if supports_labels and peer_changed else {}),
        "results": results,
        "nudge": dict(nudge) if nudge else None,
        "time": now(),
    }


def dispatch(db, method, route, body, token):
    if method == "POST" and route in (["auth", "register"], ["auth", "login"]):
        return authenticate(db, body, route[1] == "register")
    if method == "POST" and route == ["invites", "preview"]:
        invite = find_invite(db, body.get("code"))
        return {
            "inviter": invite["name"],
            "expiresAt": invite["expires"],
            "targeted": bool(invite["target"]),
        }
    user = session(db, token)
    if method == "GET" and route == ["auth", "me"]:
        return profile(db, user)
    if method == "POST" and route == ["auth", "avatar"]:
        change_avatar(db, user, body)
        return updated_profile(db, user["id"], user["room"])
    if method == "POST" and route == ["auth", "logout"]:
        db.execute("DELETE FROM sessions WHERE digest=?", (digest(token),))
        return {"ok": True}
    if method == "POST" and route == ["auth", "name"]:
        label = str(body.get("name") or "").strip()
        check(1 <= len(label) <= 24, "name")
        db.execute("UPDATE users SET name=? WHERE id=?", (label, user["id"]))
        return updated_profile(db, user["id"], user["room"])
    if method == "POST" and route == ["invites", "accept"]:
        return join(db, user, body.get("code"))
    if method == "DELETE" and len(route) == 2 and route[0] == "invites":
        changed = db.execute(
            "UPDATE invites SET state='revoked' WHERE id=? AND issuer=? AND state='pending'",
            (route[1], user["id"]),
        )
        check(changed.rowcount, "expired", 404)
        return {"ok": True}
    if len(route) == 3 and route[0] == "pairs":
        check(user["room"] == route[1], "room", 403)
        if method == "GET" and route[2] == "members":
            return profile(db, user)
        if method == "POST":
            if route[2] == "changes":
                return exchange(db, user, body)
            if route[2] == "invites":
                return make_invite(db, user, body)
            if route[2] == "leave":
                return leave(db, user)
            if route[2] == "poke":
                other = partner_for(db, user)
                check(other, "unpaired", 409)
                db.execute("DELETE FROM nudges WHERE sent<?", (now() - DAY,))
                recent = one(
                    db, "SELECT id FROM nudges WHERE sender=? AND sent>?", user["id"], now() - 10000
                )
                check(not recent, "slow", 429)
                db.execute(
                    "INSERT INTO nudges VALUES(?,?,?,?,?,NULL)",
                    (uid("p"), user["room"], user["id"], other["id"], now()),
                )
                return {"sent": True}
    raise Problem(404, "unknown")
