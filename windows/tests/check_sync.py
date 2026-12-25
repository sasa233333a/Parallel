"""Run the real planner in two successive invisible WebView2 processes using only loopback data."""
from pathlib import Path
import contextlib
import hashlib
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "server"))
import duallog_sync_server as api


def run(*cmd, cwd=ROOT):
    p = subprocess.run(cmd, creationflags=subprocess.CREATE_NO_WINDOW, timeout=65, cwd=cwd,
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if p.stdout:
        print(p.stdout.decode("utf8", errors="replace").strip())
    p.check_returncode()
    if Path(cmd[0]).name == "Probe.exe":
        assert p.stdout.strip() == ("pass-" + cmd[-1]).encode("ascii")


def main():
    webview = ROOT / ".local/windows/webview2-1.0.4402.50.nupkg"
    digest = "ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b"
    if hashlib.sha256(webview.read_bytes()).hexdigest() != digest:
        raise RuntimeError("Run windows/build.ps1 to prepare the verified SDK")
    csc = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    with tempfile.TemporaryDirectory(prefix="DualLog 复测 ") as directory:
        dest = Path(directory)
        with zipfile.ZipFile(webview) as package:
            for f in ("lib/net462/Microsoft.Web.WebView2.Core.dll", "runtimes/win-x64/native/WebView2Loader.dll"):
                (dest / Path(f).name).write_bytes(package.read(f))
        runner = dest / "Probe.exe"
        run(csc, "/nologo", "/target:exe", "/platform:x64", "/utf8output", "/codepage:65001",
            "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll",
            "/reference:Microsoft.Web.WebView2.Core.dll", "/out:Probe.exe", ROOT / "windows/tests/Probe.cs", cwd=dest)
        www = dest / "web"
        www.mkdir()
        (www / "index.html").write_text(
            '<!doctype html><meta charset="utf-8"><script type="module" src="/assets/test.js"></script>',
            encoding="utf8")
        run("node", "--input-type=module", "-e",
            """import { build } from 'vite';
            await build({configFile:false, publicDir:false, logLevel:'warn', build:{
              outDir:process.argv[1], lib:{ entry:'windows/tests/sync.mjs', formats:['es'], fileName:()=> 'test.js' }
            }})""", www / "assets")
        with api.make_server("127.0.0.1", 0, dest / "data", www) as httpd:
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                for name in ("one", "two"):
                    run(runner, str(httpd.server_port), name, cwd=dest)
            finally:
                httpd.shutdown()
                thread.join()
        with contextlib.closing(sqlite3.connect(dest / "data/calendar.sqlite3")) as db:
            assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
    print("WebView2: two accounts, tray presence, avatars, three databases, restart, queued edits, conflict and timer OK")


if __name__ == "__main__":
    main()
