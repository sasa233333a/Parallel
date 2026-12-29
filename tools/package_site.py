"""Package a built website and the Python service, excluding local data and configuration."""

import json
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]


def main():
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Expected a stable release version")
    prefix = f"Parallel-{version}"
    output = ROOT / ".local" / f"{prefix}-self-hosted.zip"
    output.parent.mkdir(exist_ok=True)
    files = [
        "start.py", "requirements.txt", "LICENSE", "THIRD_PARTY_NOTICES.md",
        "docs/hosting.md", "docs/server-address.png", "docs/server-confirm.png",
        "windows/README.md", "server/calendar_store.py",
        "server/duallog_sync_server.py", "server/verify_bundle.py",
        "server/admin.py", "server/ADMIN.md", "dist/admin.html", "dist/index.html", "dist/sw.js", "dist/icon-512.png", "dist/apple-touch-icon.png",
        "dist/app.webmanifest", "dist/favicon.svg",
    ]
    index = (ROOT / "dist/index.html").read_text(encoding="utf-8")
    index += (ROOT / "dist/admin.html").read_text(encoding="utf-8")
    assets = sorted(set(re.findall(r'["\'](/assets/[\w.-]+\.(?:css|js))["\']', index)))
    if not any(asset.endswith(".js") for asset in assets):
        raise ValueError("Run npm run build first")
    files.extend("dist" + asset for asset in assets)
    with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=9) as archive:
        archive.writestr(f"{prefix}/README.md", (
            f"# Parallel {version}\n\n"
            "在解压后的目录中用 Python 3.13 运行以下命令。\n\n"
            "```sh\npython -m pip install -r requirements.txt\npython start.py\n"
            "```\n\n打开 http://127.0.0.1:8127/ 。默认仅本机可访问。"
            "多人使用前请阅读[自托管及关闭注册](docs/hosting.md)。\n"
        ))
        for name in files:
            source = (ROOT / name).resolve(strict=True)
            if source != ROOT / name:
                raise ValueError("Unexpected file link")
            archive.write(source, f"{prefix}/{name}")
    print(output)


if __name__ == "__main__":
    main()
