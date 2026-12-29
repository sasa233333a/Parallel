import os
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
import duallog_sync_server as api


def main():
    subprocess.run([sys.executable, "-B", "server/test_admin.py", "-v"], cwd=ROOT, check=True)
    subprocess.run([sys.executable, "-B", "server/test_calendar.py", "-v"], cwd=ROOT, check=True)
    with (
        tempfile.TemporaryDirectory(prefix="duallog-test-") as location,
        api.make_server("127.0.0.1", 0, Path(location), ROOT / "dist") as httpd,
    ):
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            env = {**os.environ, "QA_ORIGIN": f"http://127.0.0.1:{httpd.server_port}"}
            tests = sorted((ROOT / "tests").glob("*.test.mjs"))
            subprocess.run(
                ["node", "--test", *tests],
                env=env,
                cwd=ROOT,
                check=True,
            )
        finally:
            httpd.shutdown()


if __name__ == "__main__":
    main()
