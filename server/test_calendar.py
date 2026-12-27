"""Run against isolated temporary databases, never the deployed directory."""

import base64
import concurrent.futures
import io
import json
import os
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import urllib.request
from pathlib import Path

import calendar_store as store
import duallog_sync_server as api

plan = {
    "kind": "plan",
    "title": "晨读",
    "start": 1797987600000,
    "end": 1797991200000,
    "cat": "study",
    "note": "private",
}


class CalendarTests(unittest.TestCase):
    def setUp(self):
        # Each test starts its own server. Keep the IP rate limit scoped to that server.
        self.enterContext(patch.dict(api.ATTEMPTS, clear=True))
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.server = api.make_server(
            "127.0.0.1", 0, Path(tmp.name), Path(__file__).resolve().parents[1] / "dist"
        )
        thread = threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.a = self.signup("Alpha")
        self.b = self.signup("Beta")

    def request(self, who, path, body=None, status=200, method=None):
        key = who["sessionToken"] if who else ""
        if path.startswith("@"):
            path = "pairs/" + who["pairId"] + "/" + path[1:]
        url = f"http://127.0.0.1:{self.server.server_port}/api/" + path
        req = urllib.request.Request(
            url,
            json.dumps(body).encode() if body is not None else None,
            {"Content-Type": "application/json", "Authorization": "Bearer " + key},
            method=method,
        )
        try:
            resp = urllib.request.urlopen(req, timeout=8)
        except urllib.error.HTTPError as err:
            resp = err
        with resp:
            data = json.loads(resp.read())
            self.assertEqual(resp.status, status, data.get("error"))
            return data

    def test_shared_label_validation_private_records_and_older_devices(self):
        self.link()
        cat = "tag-65dd7293-d8aa-4224-858b-25dca9ee7706"
        label = {"kind": "label", "cat": cat, "title": "写作", "color": "#6218a5", "archived": False}
        lid = "label-" + self.a["account"]["id"] + "-" + cat

        def submit(*ops):
            return self.request(self.a, "@changes", {"ops": ops, "labels": True})

        for invalid in (
            {**label, "color": "blue"},
            {**label, "title": " "},
            {**label, "cat": "tag-short"},
            {**label, "archived": "false"},
            {**label, "title": "一" * 25},
        ):
            self.assertEqual(submit(self.op(invalid, lid))["results"][0]["conflict"], "invalid")
        self.assertEqual(submit(self.op(label, "label-elsewhere"))["results"][0]["conflict"], "invalid")
        self.assertEqual(
            submit(self.op({**plan, "cat": "tag-short"}))["results"][0]["conflict"], "invalid"
        )
        submit(
            self.op(label, lid),
            self.op(
                {
                    "kind": "log",
                    "ranges": [[plan["start"], plan["end"]]],
                    "title": "仅复盘",
                    "cat": cat,
                    "hidden": True,
                },
                "hidden-log",
            ),
        )
        peer = self.request(self.b, "@changes", {"labels": True})
        self.assertEqual(peer["peerLabels"], [])
        self.assertEqual([item["value"] for item in peer["changes"]], [label])
        self.assertEqual(peer["changes"][0]["owner"], self.b["account"]["id"])
        response = submit(self.op({**plan, "cat": cat}))
        rev = response["results"][0]["rev"]
        peer = self.request(self.b, "@changes", {"labels": True})
        self.assertEqual(peer["peerLabels"][0]["value"], label)
        self.assertEqual(next(r for r in peer["changes"] if r["id"] == "plan-1")["value"]["cat"], cat)
        self.request(self.b, "@changes", {"labels": True, "ops": [self.op(label, lid)]}, 403)
        old = self.exchange(self.a)
        self.assertTrue(all(v["value"]["kind"] != "label" for v in old["changes"]))
        self.assertTrue(all(v["value"]["cat"] == "life" for v in old["changes"]))
        self.exchange(self.a, self.op({**plan, "title": "旧设备编辑", "cat": "life"}, base=rev))
        updated = next(r for r in submit()["changes"] if r["id"] == "plan-1")
        self.assertEqual(updated["value"]["cat"], cat)
        self.assertEqual(updated["value"]["title"], "旧设备编辑")

    def test_pair_merges_preexisting_names_and_reconciles_old_database_once(self):
        a, b = self.a["account"]["id"], self.b["account"]["id"]
        x, y = "tag-65dd7293-d8aa-4224-858b-25dca9ee7706", "tag-65dd7293-d8aa-4224-858b-25dca9ee7707"
        path = self.server.data / "calendar.sqlite3"
        label = dict(kind="label", title="阅读", color="#5090b1", archived=False)
        with store.transaction(path) as db:
            for owner, cat in ((a, x), (b, y)):
                store.save(db, f"label-{owner}-{cat}", owner, dict(label, cat=cat))
                store.save(db, "task-" + owner, owner, dict(kind="task", cat=cat, title="自用", duration=30))
            for owner, title in ((a, "听力"), (b, "学习笔记")):
                store.save(db, f"label-{owner}-study", owner, dict(label, cat="study", title=title))
        self.link()
        with store.transaction(path) as db:
            for owner in (a, b):
                tags = store.definitions(db, owner)
                self.assertEqual(
                    {r["value"]["title"] for r in tags.values()}, {"阅读", "阅读 (2)", "学习笔记"}
                )
            store.save(db, f"label-{a}-work", a, dict(label, title="工作安排", cat="work"))
            rev = db.execute("SELECT max(rev) FROM history").fetchone()[0]
        for _ in range(2):
            store.initialize(path)
            with store.transaction(path) as db:
                self.assertEqual(db.execute("SELECT max(rev) FROM history").fetchone()[0], rev + 1)
                self.assertEqual(store.definitions(db, b)["work"]["value"]["title"], "工作安排")
                for owner, cat in ((a, x), (b, y)):
                    task = store.one(db, "SELECT * FROM items WHERE id=?", "task-" + owner)
                    self.assertEqual(store.record(task)["value"]["cat"], cat)

    def test_pair_keeps_one_usable_label_and_replay_does_not_duplicate_edits(self):
        a, b = self.a["account"]["id"], self.b["account"]["id"]
        path = self.server.data / "calendar.sqlite3"
        with store.transaction(path) as db:
            # Each person kept a different preset. The union of archived IDs covers all six.
            for cat, title in store.DEFAULT_NAMES.items():
                owner = a if cat == "work" else b
                value = dict(kind="label", title=title, color="#5090b1", cat=cat, archived=True)
                store.save(db, f"label-{owner}-{cat}", owner, value)
        self.link()
        with store.transaction(path) as db:
            study = store.definitions(db, a)["study"]
            self.assertFalse(study["value"]["archived"])
            self.assertEqual(study["value"], store.definitions(db, b)["study"]["value"])
        archive = self.op({**study["value"], "archived": True}, study["id"], study["rev"])
        self.assertEqual(self.exchange(self.a, archive)["results"][0]["conflict"], "last_label")
        rename = self.op({**study["value"], "title": "阅读"}, study["id"], study["rev"])
        first = self.exchange(self.a, rename)
        replay = self.exchange(self.a, rename)
        self.assertEqual(first["cursor"], replay["cursor"])
        with store.transaction(path) as db:
            self.assertEqual(store.definitions(db, b)["study"]["value"]["title"], "阅读")

    def signup(self, name):
        return self.request(
            None,
            "auth/register",
            {"email": name + "@example.test", "displayName": name, "password": "test-password-v2"},
        )

    def link(self):
        invite = self.request(self.a, "@invites", {})
        self.b.update(self.request(self.b, "invites/accept", {"code": invite["code"]}))

    def op(self, value=plan, id="plan-1", base=0, **extra):
        return {"opId": store.uid("op"), "value": value, "id": id, "base": base, **extra}

    def exchange(self, who, *ops, previous=None, status=200):
        return self.request(
            who,
            "@changes",
            {
                "cursor": previous["cursor"] if previous else 0,
                "partner": (previous["partner"] or {}).get("id") if previous else "",
                "ops": ops,
                "active": True,
            },
            status,
        )

    def test_reactions_do_not_write_calendar_or_reveal_private_targets(self):
        a, b = self.a, self.b
        self.link()
        log = dict(kind="log", title="练琴", cat="study", ranges=[[plan["start"], plan["end"]]])
        timer = dict(log, kind="timer", since=None)
        task = dict(kind="task", title="读书", duration=30, cat="study")
        start = self.exchange(a, self.op(), self.op(dict(log, hidden=True), "hidden"),
                              self.op(timer, "clock"), self.op(task, "todo"))
        self.assertNotIn("reactions", start)
        initial = dict(id="plan-1", opId="first", target=start["results"][0]["rev"],
                       emoji="👍", base=0)

        def react(who, *ops, cursor=0, status=200, wait=False):
            return self.request(who, "@changes", dict(
                partner=(a if who is b else b)["account"]["id"], cursor=start["cursor"],
                reactionCursor=cursor, reactionOps=ops, wait=wait), status=status)

        for key in ("hidden", "clock", "todo", "unknown"):
            rejected = react(b, dict(initial, id=key))
            self.assertEqual(rejected["reactions"], dict(cursor=0, reset=True, changes=[],
                             results=[dict(opId="first", error="unavailable")]))
            self.assertEqual(rejected["changes"], [])
        for bad in (dict(initial, emoji="text"), dict(initial, actor=a["account"]["id"]),
                    dict(initial, value=None), dict(initial, target=False)):
            react(b, bad, status=400)
        first = react(b, initial)
        self.assertEqual(first["changes"], [])
        self.assertEqual(first["cursor"], start["cursor"])
        self.assertEqual(first["reactions"]["changes"], [
            dict(id="plan-1", emoji="👍", actor=b["account"]["id"], rev=1)])
        self.assertEqual(react(b, initial)["reactions"], first["reactions"])
        # A write between polls is visible immediately without an item revision.
        peer = react(a, wait=True)
        self.assertEqual(peer["waitMs"], 0)
        self.assertEqual(peer["reactions"]["changes"], first["reactions"]["changes"])
        self.assertEqual(react(a, dict(initial, emoji=None, base=1))["reactions"]["results"][0]["error"],
                         "unavailable")
        replace = dict(initial, base=1, opId="replace", emoji="🎉")
        self.assertEqual(react(b, replace, cursor=1)["reactions"]["cursor"], 2)
        self.assertEqual(react(b, initial, cursor=2)["reactions"]["results"][0]["error"], "changed")
        self.assertEqual(self.exchange(a)["changes"], start["changes"])
        self.assertEqual(self.exchange(b, previous=first)["changes"], [])
        undo = dict(initial, base=2, opId="undo", emoji=None)
        self.assertIsNone(react(b, undo, cursor=2)["reactions"]["changes"][0]["emoji"])
        self.assertEqual(react(b, undo, cursor=3)["reactions"]["changes"], [])
        # Restarting the service must preserve the withdrawal against a delayed retry.
        store.initialize(self.server.data / "calendar.sqlite3")
        replay = react(b, initial)["reactions"]
        self.assertEqual(replay["cursor"], 3)
        self.assertEqual(replay["results"], [dict(opId="first", error="changed")])
        self.assertIsNone(replay["changes"][0]["emoji"])

    def test_reactions_cleared_on_privacy_delete_and_repair(self):
        a, b = self.a, self.b
        self.link()
        log = dict(kind="log", title="跑步", cat="health", ranges=[[plan["start"], plan["end"]]])
        start = self.exchange(a, self.op(log), self.op(plan, "event"))
        first, second = [r["rev"] for r in start["results"]]
        edit = dict(id="plan-1", opId="log", emoji="‼️", base=0, target=first)
        body = dict(reactionCursor=0, reactionOps=[edit, dict(edit, id="event", opId="plan", target=second)])
        self.assertEqual(self.request(b, "@changes", body)["reactions"]["cursor"], 2)
        store.initialize(self.server.data / "calendar.sqlite3")
        self.assertEqual(len(self.request(a, "@changes", dict(reactionCursor=0))["reactions"]["changes"]), 2)
        # An older client hides, deletes and restores between modern polls.
        hidden = self.exchange(a, self.op(dict(log, hidden=True), base=first), self.op(None, "event", second))
        restored = self.exchange(a, self.op(log, base=hidden["results"][0]["rev"]),
                                 self.op(plan, "event", hidden["results"][1]["rev"]))
        self.assertEqual(restored["changes"][-1]["value"], plan)
        store.initialize(self.server.data / "calendar.sqlite3")
        peer = self.request(b, "@changes", dict(cursor=start["cursor"], partner=a["account"]["id"],
                                               reactionCursor=2))
        self.assertTrue(peer["reactions"]["reset"])
        self.assertEqual(peer["reactions"]["changes"], [])
        self.assertEqual(self.request(b, "@changes", body)["reactions"]["changes"], [])
        edit["target"] = restored["results"][0]["rev"]
        self.assertEqual(len(self.request(b, "@changes", body)["reactions"]["changes"]), 1)
        previous = dict(b)
        b.update(self.request(b, "@leave", {}))
        a.update(self.request(a, "auth/me"))
        self.link()
        self.request(previous, "@changes", body, status=403)
        for who in (a, b):
            state = self.request(who, "@changes", dict(reactionCursor=0))
            self.assertEqual(state["reactions"]["changes"], [])
            self.assertEqual(state["reactions"]["cursor"], 0)

    def test_canonical_timer_edges_and_duplicate_receipts(self):
        self.link()
        stop = store.now() - 2100  # a late pause must not cross the minute boundary
        start = stop - 59_900
        data = {"kind": "timer", "title": "自由计时", "cat": "study", "ranges": [], "since": start}
        received = self.exchange(self.a, self.op(data))
        rev = received["cursor"]
        proposed = dict(data, ranges=[[start + 1000, stop + 1800]], since=None)
        pause = self.op(proposed, base=rev, timerAction={"action": "pause", "at": stop})
        paused = self.exchange(self.a, pause, previous=received)
        self.assertEqual(paused["changes"][0]["value"]["ranges"], [[start, stop]])
        retry = self.exchange(self.a, pause, previous=paused)
        self.assertEqual(retry["changes"], [])
        self.assertEqual(retry["cursor"], paused["cursor"])
        self.assertEqual(self.exchange(self.b)["changes"][0]["value"]["ranges"], [[start, stop]])
        stale = self.exchange(self.a, self.op(proposed, base=rev, timerAction={"action": "pause", "at": stop}))
        self.assertEqual(stale["results"][0]["conflict"], "changed")
        resumed = self.exchange(self.a, self.op(
            data, base=paused["cursor"], timerAction={"action": "resume", "at": stop + 500}
        ))
        active = resumed["changes"][0]["value"]
        self.assertEqual(active["ranges"], [[start, stop]])
        self.assertEqual(active["since"], stop + 500)

    def test_single_writer_and_read_only(self):
        self.link()
        write = self.op()
        first = self.exchange(self.a, write)
        self.assertEqual(first["cursor"], self.exchange(self.a, write)["cursor"])
        initial = self.exchange(self.b)
        incoming = initial["changes"][0]
        self.assertEqual(incoming["owner"], self.a["account"]["id"])
        self.assertNotIn("note", incoming["value"])
        self.assertTrue(initial["partner"]["online"])
        self.exchange(self.b, self.op(None, base=incoming["rev"]), status=403)
        self.exchange(self.a, self.op({**plan, "start": plan["start"] - 900000}, base=incoming["rev"]))
        after = self.exchange(self.b, previous=initial)
        self.assertEqual(after["changes"][0]["value"]["start"], plan["start"] - 900000)
        self.assertEqual(self.exchange(self.b, previous=after)["changes"], [])

    @patch.object(store, "PRESENCE_MS", 800)
    def test_presence_wakes_on_arrival_and_expiry_without_calendar_changes(self):
        self.link()
        a, b = self.a, self.b
        before = self.exchange(a)
        self.assertFalse(before["partner"]["online"])
        poll = {"cursor": before["cursor"], "partner": b["account"]["id"], "wait": True}
        with concurrent.futures.ThreadPoolExecutor(1) as executor:
            pending = executor.submit(self.request, a, "@changes", dict(poll, partnerOnline=False))
            time.sleep(0.08)
            self.exchange(b)
            live = pending.result(timeout=2)
        self.assertTrue(live["partner"]["online"])
        self.assertEqual(set(live["partner"]), {"id", "displayName", "online"})
        self.assertEqual(live["changes"], [])
        # A presence transition between two polls must not be lost.
        caught = self.request(a, "@changes", dict(poll, partnerOnline=False))
        self.assertEqual(caught["waitMs"], 0)
        self.assertTrue(caught["partner"]["online"])
        # A hidden tab must not clear a second device's active heartbeat.
        self.request(b, "@changes", {"active": False})
        expired = self.request(a, "@changes", dict(poll, partnerOnline=True, active=True))
        self.assertFalse(expired["partner"]["online"])
        self.assertEqual(expired["cursor"], before["cursor"])
        self.assertEqual(expired["changes"], [])
        # Finishing A's old poll must not extend A's presence.
        time.sleep(0.1)
        self.assertFalse(self.request(b, "@changes", {})["partner"]["online"])

    def test_avatar_is_reencoded_and_only_sent_to_current_members_on_change(self):
        from PIL import Image

        self.link()
        a, b = self.a, self.b
        raw = io.BytesIO()
        Image.new("RGB", (256, 256), "#316499").save(raw, "JPEG", exif=b"Exif\0\0private")
        payload = base64.b64encode(raw.getvalue() + b"filename-secret").decode("ascii")
        put = {"image": payload, "base": ""}
        self.request(None, "auth/avatar", put, 401)
        self.request(a, "auth/avatar", dict(put, owner=b["account"]["id"]), 400)
        self.request(a, "auth/avatar", dict(put, image="bogus"), 400)
        self.request(a, "auth/avatar", dict(put, image="A"*70000), 413)
        wrong = io.BytesIO()
        Image.new("RGB", (512, 256)).save(wrong, "JPEG")
        self.request(a, "auth/avatar", dict(put, image=base64.b64encode(wrong.getvalue()).decode()), 400)
        own = self.request(a, "auth/avatar", put)["account"]
        key = own["avatarId"]
        self.request(a, "auth/avatar", put, 409)
        self.assertNotIn("avatar", self.request(b, "@changes", {})["partner"])
        full = self.request(b, "@changes", {"avatars": []})
        self.assertEqual(full["partner"]["avatar"], own["avatar"])
        self.assertNotIn("email", full["partner"])
        image = base64.b64decode(own["avatar"].split(",")[1])
        self.assertLessEqual(len(image), store.AVATAR_LIMIT)
        self.assertNotIn(b"private", image)
        self.assertNotIn(b"filename-secret", image)
        with Image.open(io.BytesIO(image)) as photo:
            self.assertEqual((photo.format, photo.size), ("WEBP", (256, 256)))
        cached = self.request(b, "@changes", {"avatars": [key]})
        self.assertEqual(cached["partner"]["avatarId"], key)
        self.assertNotIn("avatar", cached["partner"])
        self.assertEqual(cached["cursor"], full["cursor"])
        updated = self.request(a, "auth/avatar", dict(put, base=key))["account"]
        self.assertNotEqual(updated["avatarId"], key)
        self.request(a, "auth/avatar", {"image": None, "base": key}, 409)
        removed = self.request(a, "auth/avatar", {"image": None, "base": updated["avatarId"]})
        self.assertNotIn("avatarId", removed["account"])
        self.assertNotIn("avatar", self.request(b, "auth/me")["partner"])
        self.request(a, "auth/avatar", put)
        self.request(b, "@leave", {})
        self.assertIsNone(self.request(b, "auth/me")["partner"])

    def test_avatar_changes_between_polls_do_not_wait_for_calendar_or_presence(self):
        from PIL import Image

        self.link()
        a, b = self.a, self.b
        raw = io.BytesIO()
        Image.new("RGB", (256, 256), "#316499").save(raw, "JPEG")
        image = base64.b64encode(raw.getvalue()).decode("ascii")
        before = self.request(b, "@changes", {"avatars": []})
        poll = {"cursor": before["cursor"], "partner": a["account"]["id"], "wait": True}

        def check_poll(known, should_wait=False):
            with patch.object(self.server.updated, "wait_for", return_value=False) as wait:
                result = self.request(b, "@changes", dict(poll, avatars=known))
            self.assertEqual(wait.called, should_wait)
            self.assertEqual(result["cursor"], before["cursor"])
            return result["partner"]

        first = self.request(a, "auth/avatar", {"base": "", "image": image})["account"]
        self.assertEqual(check_poll([])["avatar"], first["avatar"])
        key = first["avatarId"]
        self.assertNotIn("avatar", check_poll([key], should_wait=True))
        self.assertNotIn("avatarId", check_poll(None, should_wait=True))
        changed = self.request(a, "auth/avatar", {"base": key, "image": image})["account"]
        self.assertEqual(check_poll([key])["avatarId"], changed["avatarId"])
        self.request(a, "auth/avatar", {"base": changed["avatarId"], "image": None})
        self.assertNotIn("avatarId", check_poll([changed["avatarId"]]))

    def test_profile_revision_migrates_existing_users_and_orders_both_members_snapshots(self):
        path = self.server.data / "calendar.sqlite3"
        a, b = self.a, self.b
        self.assertEqual(a["profileRev"], 0)
        with store.transaction(path) as db:
            db.execute("ALTER TABLE users DROP COLUMN profile_rev")
        store.initialize(path)
        self.assertEqual(self.request(a, "auth/me")["profileRev"], 0)
        self.assertEqual(self.request(a, "auth/name", {"name": "A1"})["profileRev"], 1)
        self.assertEqual(self.request(b, "auth/me")["profileRev"], 0)
        self.link()
        self.assertEqual(b["profileRev"], 1)
        self.assertEqual(self.request(a, "@members")["profileRev"], 2)
        self.assertEqual(self.request(b, "auth/name", {"name": "B2"})["profileRev"], 2)
        self.assertEqual(self.request(a, "@changes", {"active": True})["profileRev"], 3)
        self.assertEqual(self.request(a, "@changes", {})["profileRev"], 3)
        store.initialize(path)
        self.assertEqual(self.request(b, "@leave", {})["profileRev"], 3)
        self.assertEqual(self.request(a, "auth/me")["profileRev"], 4)
        self.request(b, "auth/name", {"name": "B3"})
        self.assertEqual(self.request(a, "auth/me")["profileRev"], 4)

    def test_profile_revision_catches_upload_and_removal_between_empty_polls(self):
        from PIL import Image

        self.link()
        a, b = self.a, self.b
        before = self.request(b, "@changes", {"avatars": []})
        raw = io.BytesIO()
        Image.new("RGB", (256, 256), "#316499").save(raw, "JPEG")
        image = base64.b64encode(raw.getvalue()).decode("ascii")
        first = self.request(a, "auth/avatar", {"base": "", "image": image})
        self.assertEqual(first["profileRev"], 2)
        self.assertEqual(self.request(b, "@changes", {"avatars": []})["profileRev"], 2)
        self.request(a, "auth/avatar", {"base": "", "image": None}, 409)
        removed = self.request(a, "auth/avatar", {"base": first["account"]["avatarId"], "image": None})
        self.assertEqual(removed["profileRev"], 3)
        poll = {"cursor": before["cursor"], "partner": a["account"]["id"], "wait": True,
                "avatars": [], "profileRev": before["profileRev"]}
        with patch.object(self.server.updated, "wait_for", return_value=False) as wait:
            result = self.request(b, "@changes", poll)
            wait.assert_not_called()
            self.assertEqual(result["profileRev"], 3)
            self.assertNotIn("avatarId", result["partner"])
            self.assertEqual(result["cursor"], before["cursor"])
            self.request(b, "@changes", dict(poll, profileRev=3))
            wait.assert_called_once()
            wait.reset_mock()
            del poll["profileRev"]
            self.request(b, "@changes", poll)
            wait.assert_called_once()

    def test_collision_and_tombstones(self):
        first = self.exchange(self.a, self.op())
        rev = first["cursor"]
        local = self.op({**plan, "title": "甲"}, base=rev)
        self.exchange(self.a, local)
        merged = self.exchange(self.a, self.op({**plan, "cat": "work"}, base=rev))
        self.assertEqual(merged["changes"][0]["value"], {**plan, "title": "甲", "cat": "work"})
        conflict = self.exchange(self.a, self.op({**plan, "title": "乙"}, base=rev))["results"][0]
        self.assertEqual(conflict["conflict"], "changed")
        self.assertEqual(conflict["remote"]["value"]["title"], "甲")
        deleted = self.exchange(self.a, self.op(None, base=merged["cursor"]))
        self.assertIsNone(deleted["changes"][0]["value"])
        again = self.exchange(self.a, local, self.op(plan, base=rev))
        self.assertIsNone(again["changes"][0]["value"])
        self.assertEqual(again["cursor"], deleted["cursor"])
        restore = self.exchange(self.a, self.op(plan, base=deleted["cursor"]))
        self.assertEqual(restore["changes"][0]["value"], plan)

    def test_offline_queue_journal_timer(self):
        self.link()
        a = self.a["account"]["id"]
        task = {"kind": "task", "title": "习题", "cat": "study", "duration": 45}
        journal = {"kind": "journal", "note": "今天", "day": "2026-12-24"}
        timer = {"kind": "timer", "title": "晨读", "cat": "study", "ranges": [], "since": plan["start"]}
        batch = [
            self.op(),
            self.op(plan, "plan-2"),
            self.op(task, "my-task"),
            self.op(journal, "journal-" + a + "-2026-12-24"),
            self.op(timer, "timer-1"),
        ]
        data = self.exchange(self.a, *batch)
        self.assertEqual(len(data["changes"]), 5)
        self.assertEqual(len(self.exchange(self.b)["changes"]), 3)
        duplicate = self.exchange(self.a, *batch)
        self.assertEqual(duplicate["cursor"], data["cursor"])
        second = self.exchange(self.a, self.op(timer, "timer-2"))
        self.assertEqual(second["results"][0]["conflict"], "timer")
        log = {"kind": "log", "title": "晨读", "cat": "study", "ranges": [[plan["start"], plan["end"]]]}
        done = self.exchange(self.a, self.op(log, "timer-1", data["cursor"]))
        self.assertEqual(len(done["changes"]), 5)
        self.assertEqual(done["changes"][-1]["value"]["kind"], "log")

    def test_join_approval_nudges_and_leave(self):
        before = self.exchange(self.b, self.op(plan, "owned-b"))
        self.link()
        other = self.b["account"]["id"]
        shared = {**plan, "guest": other, "answer": "accepted"}
        expected = self.exchange(self.a, self.op(shared))
        self.assertEqual(expected["changes"][-1]["value"]["answer"], "pending")
        result = self.exchange(
            self.b, self.op(shared, base=expected["cursor"], reply=True), previous=before
        )
        self.assertTrue(result["reset"])
        self.assertEqual(result["changes"][-1]["value"]["answer"], "accepted")
        moved = self.exchange(
            self.a, self.op({**shared, "start": plan["start"] - 60000}, base=result["cursor"])
        )
        self.assertEqual(moved["changes"][-1]["value"]["answer"], "pending")
        self.request(self.a, "@poke", {})
        message = self.exchange(self.b)["nudge"]
        self.assertTrue(message["id"])
        ack = self.request(self.b, "@changes", {"ack": message["id"]})
        self.assertIsNone(ack["nudge"])
        self.b.update(self.request(self.b, "@leave", {}))
        self.exchange(self.a, status=403)
        self.a.update(self.request(self.a, "auth/me"))
        self.assertIsNone(self.a["partner"])
        self.assertNotIn("guest", self.exchange(self.a)["changes"][0]["value"])
        self.assertEqual(len(self.exchange(self.b)["changes"]), 1)

    @patch.dict(os.environ, {"PARALLEL_REGISTRATION": "closed"})
    def test_self_host_registration_can_close_without_disabling_accounts(self):
        reply = self.request(None, "auth/register", {
            "email": "third@example.test", "displayName": "third", "password": "test-password-v2"
        }, 403)
        self.assertEqual(reply["error"], "registration_closed")
        self.request(None, "auth/login", {"email": "alpha@example.test", "password": "test-password-v2"})
        self.link()
        with self.assertRaises(ValueError):
            api.make_server("127.0.0.1", 0, self.server.web / "data", self.server.web)

    def test_auth_and_revocation(self):
        with self.assertRaises(store.Problem):
            store.address("bad")
        invite = self.request(self.a, "@invites", {"email": "someone@example.test"})
        self.request(self.b, "invites/accept", {"code": invite["code"]}, 403)
        self.request(self.a, "invites/" + invite["inviteId"], method="DELETE")
        self.request(None, "invites/preview", {"code": invite["code"]}, 404)
        self.request(None, "auth/me", status=401)
        self.request(self.a, "auth/logout", {})
        self.request(self.a, "auth/me", status=401)
        again = self.request(
            None, "auth/login", {"email": "alpha@example.test", "password": "test-password-v2"}
        )
        self.assertEqual(again["account"]["id"], self.a["account"]["id"])

    def test_concurrent_invitation_is_single_use(self):
        third = self.signup("Gamma")
        invite = self.request(self.a, "@invites", {})

        def accept(who):
            try:
                return self.request(who, "invites/accept", {"code": invite["code"]})["pairId"]
            except AssertionError as e:
                self.assertIn("expired", str(e))
                return None

        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            self.assertEqual(list(pool.map(accept, [self.b, third])).count(self.a["pairId"]), 1)

    def test_private_tombstones_and_shared_task_undo(self):
        self.link()
        own = self.a["account"]["id"]
        guest = self.b["account"]["id"]
        journal = {"kind": "journal", "day": "2026-12-24", "note": "diary"}
        task = {"kind": "task", "title": "私人待办", "cat": "study", "duration": 30}
        jid = "journal-" + own + "-2026-12-24"
        self.exchange(self.a, self.op(journal, jid), self.op(task, "my-task"))
        before = self.exchange(self.b)
        self.assertEqual(before["changes"], [])
        self.exchange(
            self.a,
            self.op(None, jid, 1),
            self.op({**plan, "guest": guest, "answer": "pending"}, "my-task", 2),
        )
        shown = self.exchange(self.b, previous=before)
        self.assertEqual([item["id"] for item in shown["changes"]], ["my-task"])
        self.exchange(self.a, self.op(task, "my-task", shown["cursor"]))
        removed = self.exchange(self.b, previous=shown)
        self.assertIsNone(removed["changes"][0]["value"])
        self.assertEqual(self.exchange(self.b)["changes"], [])

    def test_expired_invite_and_login(self):
        invite = self.request(self.a, "@invites", {})
        with store.transaction(self.server.data / "calendar.sqlite3") as db:
            db.execute("UPDATE invites SET expires=0 WHERE id=?", (invite["inviteId"],))
            db.execute("UPDATE sessions SET expires=0 WHERE user=?", (self.a["account"]["id"],))
        self.request(None, "invites/preview", {"code": invite["code"]}, 404)
        self.request(self.b, "invites/accept", {"code": invite["code"]}, 404)
        self.request(self.a, "auth/me", status=401)
        self.assertIsNone(self.request(self.b, "auth/me")["partner"])


if __name__ == "__main__":
    unittest.main()
