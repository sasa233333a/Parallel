"""Run after pwsh -File windows/build.ps1 -ConnectionTest. No visible windows or real accounts."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[2]
# An optional path can point at a locally unpacked copy of our earlier self-hosted release.
SITE = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT
sys.path.insert(0, str(SITE / "server"))
import duallog_sync_server as api


class Redirect(BaseHTTPRequestHandler):
    paths = []

    def do_GET(self):
        self.paths.append(self.path)
        self.send_response(302 if self.path == "/api/health" else 404)
        self.send_header("Location", "/other")
        self.end_headers()

    def log_message(self, *args):
        pass


def run():
    with (
        tempfile.TemporaryDirectory(prefix="ParallelJoin-") as temp,
        api.make_server("127.0.0.1", 0, Path(temp) / "data", SITE / "dist") as host,
        ThreadingHTTPServer(("127.0.0.1", 0), Redirect) as bad,
    ):
        for server in (host, bad):
            threading.Thread(target=server.serve_forever, daemon=True).start()
        procs = []
        try:
            for role in ("owner", "guest"):
                env = dict(os.environ, TEST_PORT=str(host.server_port),
                           BAD_PORT=str(bad.server_port), TEST_ROLE=role,
                           TEST_OLD_SITE="1" if SITE != ROOT else "0")
                env.pop("PARALLEL_SERVER_URL", None)
                proc = subprocess.Popen(
                    [ROOT / ".local/windows/Parallel-connection-test.exe", "--check"],
                    env=env, cwd=temp, creationflags=subprocess.CREATE_NO_WINDOW,
                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                )
                procs.append(proc)
                if role == "owner":
                    for _ in range(270):
                        if proc.poll() is not None or (Path(temp) / "invitation.txt").exists():
                            break
                        time.sleep(.1)
                    if not (Path(temp) / "invitation.txt").exists():
                        raise RuntimeError("Owner did not generate an invitation")
            for proc in procs:
                proc.wait(timeout=70)
            assert all(p.returncode == 0 for p in procs)
            assert Redirect.paths == ["/api/health"]
            db = sqlite3.connect(Path(temp) / "data/calendar.sqlite3")
            try:
                assert db.execute("SELECT count(*), count(DISTINCT room) FROM users").fetchone() == (2, 1)
                assert db.execute("SELECT state FROM invites").fetchall() == [("accepted",)]
            finally:
                db.close()
        finally:
            for proc in procs:
                if proc.poll() is None:
                    proc.terminate()
                print(proc.communicate(timeout=10)[0].decode("utf8", "replace").strip())
            for server in (bad, host):
                server.shutdown()


if __name__ == "__main__":
    run()
