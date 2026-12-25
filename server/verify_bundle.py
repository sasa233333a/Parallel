"""Check only public app assets and API readiness. No calendar or account changes."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import tempfile
import threading
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

import duallog_sync_server as api


def verify(origin: str, directory: Path):
    origin = origin.rstrip("/")
    parsed = urlsplit(origin)
    assert parsed.scheme == "https" or parsed.hostname in ("127.0.0.1", "localhost")
    assert not parsed.path and directory.is_dir()

    def get(path):
        request = urllib.request.Request(
            origin + path, headers={"Cache-Control": "no-cache", "Accept-Encoding": "identity"}
        )
        with urllib.request.urlopen(request, timeout=15) as response:
            assert response.status == 200, (path, response.status)
            assert response.url == origin + path, "unexpected redirect"
            return response.read(), response.headers

    raw, headers = get("/api/health")
    health = json.loads(raw)
    assert health.get("ok") and health.get("version") == api.VERSION
    assert "no-store" in headers.get("Cache-Control", "")
    index, _ = get("/")
    assert b"<title>Parallel</title>" in index
    assert b'name="apple-mobile-web-app-title" content="Parallel"' in index
    local = (directory / "index.html").read_bytes()
    files = sorted(re.findall(rb'["\'](/assets/[^"\']+)["\']', local))
    assert files and all(f in index for f in files), "old HTML"
    paths = ["/sw.js", "/apple-touch-icon.png", "/icon-512.png", "/app.webmanifest", "/favicon.svg"]
    paths.extend(x.decode() for x in files)
    for path in paths:
        payload, headers = get(path)
        source = (directory / path.lstrip("/")).read_bytes()
        assert hashlib.sha256(payload).digest() == hashlib.sha256(source).digest(), "mismatched " + path
        if path == "/app.webmanifest":
            manifest = json.loads(payload)
            assert manifest["name"] == manifest["short_name"] == "Parallel"
        if path.endswith(".js"):
            assert "javascript" in headers.get("Content-Type", "")
        if path.endswith(".css"):
            assert "text/css" in headers.get("Content-Type", "")
    try:
        get("/api/auth/me")
    except urllib.error.HTTPError as exc:
        with exc:
            assert exc.code == 401 and json.load(exc).get("error") == "login"
    else:
        raise RuntimeError("a session was required")
    print("Verified", origin, "version", health["version"], "assets", len(paths), "login required")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--origin")
    parser.add_argument("--web", type=Path, default=Path(__file__).resolve().parents[1] / "dist")
    args = parser.parse_args()
    if args.origin:
        verify(args.origin, args.web)
        return
    os.environ["NO_PROXY"] = "127.0.0.1,localhost"
    with (
        tempfile.TemporaryDirectory(prefix="duallog-bundle-") as tmp,
        api.make_server("127.0.0.1", 0, Path(tmp), args.web) as service,
    ):
        threading.Thread(target=service.serve_forever, daemon=True).start()
        try:
            verify("http://127.0.0.1:" + str(service.server_port), args.web)
        finally:
            service.shutdown()


if __name__ == "__main__":
    main()
