"""Exercise both desktop modes in isolated, hidden WebView2 profiles."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "server"))
import duallog_sync_server as api

version = json.loads((ROOT / "package.json").read_text("utf8"))["version"]
exe = ROOT / ".local" / "windows" / f"Parallel-{version}-windows-x64.exe"


def check(origin, expected=0):
    env = dict(os.environ)
    env.pop("PARALLEL_SERVER_URL", None)
    if origin:
        env["PARALLEL_SERVER_URL"] = origin
    result = subprocess.run(
        [str(exe), "--check"], env=env, timeout=185,
        creationflags=subprocess.CREATE_NO_WINDOW, capture_output=True,
    )
    print(origin or "Embedded", result.returncode, flush=True)
    if result.returncode != expected or expected == 0:
        print((result.stdout + result.stderr).decode("utf8", "replace"), flush=True)
    assert result.returncode == expected


if __name__ == "__main__":
    for bad in ("http://example.org/", "https://user@example.org/", "https://example.org/path",
                "https://example.org/?host=other", "https://example.org/#id", "bogus"):
        check(bad, 64)
    check(None)
    with tempfile.TemporaryDirectory(prefix="parallel-qa-") as tmp, api.make_server(
        "127.0.0.1", 0, Path(tmp), ROOT / "dist"
    ) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            check(f"http://127.0.0.1:{server.server_port}")
        finally:
            server.shutdown()
