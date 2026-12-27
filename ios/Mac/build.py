"""Build Parallel for Apple Silicon and Intel. Tests use disposable local data."""

import argparse
import json
import platform
import plistlib
import shutil
import struct
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / ".local" / "mac"
WEB = HERE.parent / "Native" / "Web"
ICON = WEB.parent / "Assets.xcassets" / "AppIcon.appiconset" / "Icon.png"
VERSION = "14.5"


def run(*args):
    subprocess.run(args, check=True)


def make_icon(work, resources):
    iconset = work / "Parallel.iconset"
    iconset.mkdir()
    for points in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            size = str(points * scale)
            suffix = "" if scale == 1 else "@2x"
            dest = iconset / f"icon_{points}x{points}{suffix}.png"
            run("sips", "-s", "format", "png", "-z", size, size, ICON, "--out", dest)
    run("iconutil", "--convert", "icns", iconset, "--output", resources / "Parallel.icns")


def build(work):
    contents = work / "Parallel.app" / "Contents"
    binary = contents / "MacOS" / "Parallel"
    resources = contents / "Resources"
    binary.parent.mkdir(parents=True)
    (resources / "Web").mkdir(parents=True)
    index = (WEB / "index.html").read_text(encoding="utf-8")
    if "connect-src 'none'" not in index or "default-src 'none'" not in index:
        raise RuntimeError("Missing offline policy")
    for name in ("index.html", "app.js", "app.css", "favicon.svg"):
        shutil.copyfile(WEB / name, resources / "Web" / name)
    shutil.copyfile(HERE / "acceptance.js", resources / "acceptance.js")
    for name in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
        shutil.copyfile(ROOT / name, resources / name)
    make_icon(work, resources)
    info = {
        "CFBundleName": "Parallel",
        "CFBundleDisplayName": "Parallel",
        "CFBundleIdentifier": "local.parallel.pilot.mac",
        "CFBundleExecutable": "Parallel",
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": "0.2.0",
        "CFBundleVersion": "2",
        "CFBundleIconFile": "Parallel",
        "CFBundleDevelopmentRegion": "zh-Hans",
        "CFBundleInfoDictionaryVersion": "6.0",
        "LSMinimumSystemVersion": VERSION,
        "NSHighResolutionCapable": True,
        "NSPrincipalClass": "NSApplication",
        "NSSupportsAutomaticTermination": False,
    }
    (contents / "Info.plist").write_bytes(plistlib.dumps(info))
    run("plutil", "-lint", contents / "Info.plist")
    # arm64's default linker seal needs neither an identity nor account access.
    slices = []
    for arch in ("arm64", "x86_64"):
        executable = work / arch
        run("xcrun", "--sdk", "macosx", "swiftc", "-swift-version", "5", "-parse-as-library",
            "-target", f"{arch}-apple-macos{VERSION}", "-O", "-module-name", "Parallel",
            HERE / "main.swift", HERE / "Acceptance.swift", "-o", executable)
        slices.append(executable)
    run("lipo", "-create", *slices, "-output", binary)
    run("file", binary)
    if set(subprocess.check_output(["lipo", "-archs", binary], text=True).split()) != {"arm64", "x86_64"}:
        raise RuntimeError("Expected Apple Silicon and Intel executables")
    return binary


def dimensions(path):
    with path.open("rb") as image:
        head = image.read(24)
    if head[:8] != b"\x89PNG\r\n\x1a\n" or len(head) != 24:
        raise RuntimeError("Invalid screenshot")
    return struct.unpack(">II", head[16:])


def capture(name, state, directory, evidence):
    theme = state["theme"]
    if name == theme:
        web = directory / f"web-{theme}.png"
        state["webPixels"] = dimensions(web)
        print("WebKit snapshot", state["webPixels"], web.stat().st_size, "bytes", flush=True)
        state["webContentCaptured"] = state["webPixels"][0] >= 560 and web.stat().st_size >= 15000
        if state["webContentCaptured"]:
            shutil.copyfile(web, evidence / web.name)
    # Capture only the NSWindow owned by this test process. A hosted session may
    # deny access to WindowServer. Never fall back to capturing the whole desktop.
    image = directory / f"window-{name}.png"
    window_id = state.pop("window")
    if not isinstance(window_id, int) or window_id <= 0:
        raise RuntimeError("Missing native window")
    try:
        subprocess.run(["/usr/sbin/screencapture", "-x", "-o", f"-l{window_id}", image],
                       check=True, timeout=6)
        width, height = dimensions(image)
        if height + 1 < state["contentHeight"] or width + 1 < state["contentWidth"] or image.stat().st_size < 15000:
            raise ValueError("Window image is empty")
        state["windowPixels"] = (width, height)
        shutil.copyfile(image, evidence / image.name)
    except (OSError, subprocess.SubprocessError, ValueError, RuntimeError) as error:
        state["windowPixels"] = None
        print(f"NSWindow capture unavailable for {name} ({type(error).__name__}).")
    finally:
        (directory / f"{name}.done").touch()


def verify_data(directory, first):
    rows = json.loads((directory / "calendar.json").read_text(encoding="utf-8"))["rows"]
    values = [row["value"] for row in rows]
    if not any(v["kind"] == "plan" and v["title"] == "周末阅读计划" for v in values):
        raise RuntimeError("Revised plan not persisted")
    if not any(v["kind"] == "journal" and v["note"] == "整理了阅读笔记，明天继续。" for v in values):
        raise RuntimeError("Review not persisted")
    timers = [v for v in values if v["kind"] == "timer"]
    if first:
        if len(timers) != 1 or timers[0]["since"] is not None or len(timers[0]["ranges"]) != 1:
            raise RuntimeError("Pause not persisted")
    elif timers or not any(v["kind"] == "log" and v["title"] == "整理阅读笔记" and
                           len(v["ranges"]) == 2 for v in values):
        raise RuntimeError("Completed timer not persisted")


def exercise(binary, directory, run_id, first, evidence):
    phase, theme = ("first", "light") if first else ("restart", "dark")
    windows = {}
    # Launch the exact bundle through Launch Services so the test window can
    # become the key window. Capture diagnostics from this process only.
    error_file = directory / (theme + ".stderr")
    error_file.touch()
    command = ["/usr/bin/open", "-W", "-n", "--stderr", error_file,
               binary.parents[2], "--args", f"--check-{phase}", run_id]
    with subprocess.Popen(command) as process:
        try:
            end = time.monotonic() + 120
            for suffix in ("-editor", "-narrow", "-compact", "", "-inactive"):
                name = theme + suffix
                ready = directory / f"{name}.ready"
                while not ready.is_file():
                    if process.poll() is not None:
                        raise RuntimeError(f"Calendar quit before {name} checks ({process.returncode})")
                    if time.monotonic() > end:
                        raise RuntimeError(f"Timed out during {name} checks")
                    time.sleep(0.1)
                state = json.loads(ready.read_text(encoding="utf-8"))
                capture(name, state, directory, evidence)
                if "fields" in state:
                    state["fields"] = json.loads(state["fields"])
                windows[name] = state
            if process.wait(timeout=18) != 0:
                raise RuntimeError("Calendar did not exit cleanly")
            verify_data(directory, first)
            state = windows.pop(theme)
            state["otherWindows"] = windows
            state["focusTransition"] = bool(state["key"] and state["active"] and
                                            not windows[theme + "-inactive"]["key"])
            print(f"Passed Mac {phase}: {state}")
            return state
        finally:
            for line in error_file.read_text(encoding="utf-8", errors="replace").splitlines():
                if line.startswith(("Mac acceptance failed:", "Mac layout:")):
                    print(line[:400], flush=True)
            if process.poll() is None:
                process.kill()


def test(binary, work):
    evidence = work / "evidence"
    evidence.mkdir()
    run_id = str(uuid.uuid4()).upper()
    directory = Path(tempfile.gettempdir()) / f"parallel-{run_id}"
    directory.mkdir(mode=0o700)
    try:
        runs = [exercise(binary, directory, run_id, first, evidence) for first in (True, False)]
        report = {
            "arch": platform.machine(), "slices": ["arm64", "x86_64"],
            "macOS": platform.mac_ver()[0], "minimumSystem": VERSION,
            "source": "AppKit + WKWebView", "version": "0.2.0 (2)",
            "driver": "DOM actions, window-local mouse events and native window methods",
            "offline": "Bundled file URL, content rules, connect-src none", "runs": runs,
            "checks": ["resize at 840 and 620 pt", "window controls", "close and reopen", "advance day",
                       "toolbar hit testing", "time fields and saved values", "full-size title bar",
                       "create and edit", "start and pause", "review", "cold restart",
                       "restored plan, paused timer and review", "resume and save two ranges"],
        }
        (evidence / "results.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    finally:
        shutil.rmtree(directory)
        shutil.copytree(evidence, OUT / "evidence", dirs_exist_ok=True)


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--test", action="store_true", help="Launch twice with temporary example data")
    options = args.parse_args()
    if platform.system() != "Darwin" or platform.machine() not in ("arm64", "x86_64"):
        raise SystemExit("Build on a Mac with Xcode and npm run build:ios completed.")
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as temporary:
        work = Path(temporary)
        binary = build(work)
        if options.test:
            test(binary, work)
        archive = work / "Parallel-macOS-universal.zip"
        run("ditto", "-c", "-k", "--norsrc", "--keepParent", work / "Parallel.app", archive)
        archive.replace(OUT / archive.name)
        print(OUT / archive.name)


if __name__ == "__main__":
    main()
