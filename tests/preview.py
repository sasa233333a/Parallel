"""Temporary localhost-only QA installation. No connection to the normal data directory."""

import argparse
import sys
import tempfile
import time
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
import calendar_store as store
import duallog_sync_server as api


def seed(data):
    with store.transaction(data / "calendar.sqlite3") as db:
        people = []
        for name, identity in (("A", "小舟"), ("B", "阿晴"), ("C", "长名字测试用户一二三四五六七八")):
            account = store.authenticate(
                db,
                {
                    "email": name + "@example.test",
                    "displayName": identity,
                    "password": "only-local-test",
                },
                True,
            )
            people.append(store.session(db, account["sessionToken"]))
        a, b, _ = people
        code = store.make_invite(db, a, {})["code"]
        store.join(db, b, code)
        first = datetime.now().replace(minute=0, second=0, microsecond=0)
        first = first.replace(hour=min(20, max(3, first.hour)))

        def stamp(minutes):
            return int((first + timedelta(minutes=minutes)).timestamp() * 1000)

        def plan(owner, name, cat, start, end, **extra):
            key = store.uid("p")
            store.save(
                db,
                key,
                owner["id"],
                dict(kind="plan", title=name, cat=cat, start=stamp(start), end=stamp(end), **extra),
            )
            return key

        def log(owner, name, cat, start, end, **extra):
            store.save(
                db,
                store.uid("l"),
                owner["id"],
                dict(kind="log", title=name, cat=cat, ranges=[[stamp(start), stamp(end)]], **extra),
            )

        tag = "tag-02a47b45-a843-40a7-87c9-57e61b8cfd78"
        store.save(
            db,
            "label-" + a["id"] + "-" + tag,
            a["id"],
            dict(kind="label", cat=tag, title="钢琴练习", color="#9061c7", archived=False),
        )
        for shift in (
            -26,
            -21,
            -14,
            -13,
            -9,
            -7,
            -5,
            -4,
            -3,
            -2,
            -1,
            1,
            2,
            3,
            4,
            6,
            7,
            9,
            11,
            13,
            21,
            31,
        ):
            base = shift * 1440 - first.hour * 60
            if shift % 2:
                plan(a, "练琴", tag, base + 560, base + 660)
                plan(b, "日语课", "study", base + 930, base + 1020)
                plan(a, "慢跑", "health", base + 1120, base + 1165)
            else:
                plan(a, "小组讨论", "work", base + 840, base + 910)
                plan(b, "瑜伽", "health", base + 620, base + 675)
            if shift < 0:
                log(a, "读书", "study", base + 1190, base + 1235)
        read = plan(a, "精读统计学讲义", "study", -140, -80)
        log(a, "精读统计学讲义", "study", -132, -72, planId=read)
        log(b, "健身房 · 上肢", "health", -155, -95)
        plan(a, "一起吃饭", "life", -60, -10, guest=b["id"], answer="accepted")
        log(a, "散步", "health", 0, 30)
        plan(a, "写读书笔记", "study", 50, 120)
        plan(b, "看一部电影", "rest", 90, 155, guest=a["id"], answer="pending")
        plan(b, "整理实习材料", "work", 5, 80)
        plan(a, "阅读和听力训练 · 毕业考试的最后一轮复习", "work", 90, 145)
        for title, cat in [("整理参考文献", "study"), ("买洗衣液", "life")]:
            store.save(
                db,
                store.uid("t"),
                a["id"],
                {"kind": "task", "cat": cat, "title": title, "duration": 30},
            )


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--port", type=int, default=0)
    options = args.parse_args()
    directory = ROOT / ".local"
    directory.mkdir(exist_ok=True)
    with (
        tempfile.TemporaryDirectory(dir=directory, prefix="preview-") as location,
        api.make_server("127.0.0.1", options.port, Path(location), ROOT / "dist") as server,
    ):
        seed(Path(location))
        server.timeout = 0.4
        print("preview", server.server_port, flush=True)
        deadline = time.monotonic() + 4 * 3600
        while (
            time.monotonic() < deadline
            and not (directory / ("stop-" + str(server.server_port))).exists()
        ):
            server.handle_request()


if __name__ == "__main__":
    main()
