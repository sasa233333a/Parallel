"""Build once, then exercise two disposable iOS Simulators without opening Simulator.app."""

import argparse
import json
import plistlib
import re
import struct
import subprocess
import time
import sys
import uuid
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "ios/Native/Parallel.xcodeproj"
RESOURCES = {"index.html", "app.js", "app.css", "favicon.svg"}


def run(*args, capture=False, timeout=90):
    print("+", *args, flush=True)
    result = subprocess.run(args, cwd=ROOT, timeout=timeout, check=True, text=True,
                            stdout=subprocess.PIPE if capture else None)
    return result.stdout


def devices(inventory, sdk):
    """Choose a recent pair on the same installed runtime, never a user's UDID."""
    runtimes = [
        item for item in inventory["runtimes"]
        if item["identifier"].startswith("com.apple.CoreSimulator.SimRuntime.iOS-")
        and item.get("isAvailable", False)
    ]
    def version(item):
        return tuple(map(int, item["version"].split(".")))

    for runtime in sorted(runtimes, key=version, reverse=True):
        # Hosted machines can also contain future runtimes for other Xcodes.
        if version(runtime)[:2] > sdk[:2]:
            continue
        if version(runtime) < (17, 5):
            break
        types = {d["name"]: d["identifier"] for d in runtime.get("supportedDeviceTypes", [])}
        for device in inventory["devices"].get(runtime["identifier"], []):
            if device.get("isAvailable") and "deviceTypeIdentifier" in device:
                types.setdefault(device["name"], device["deviceTypeIdentifier"])
        phones = [name for name in types if re.fullmatch(r"iPhone \d+", name)]
        pads = [name for name in types if name.startswith("iPad") and "11-inch" in name]
        if phones and pads:
            phone = max(phones, key=lambda name: int(name.split()[-1]))
            pad = max(pads, key=lambda name: ("Pro" in name, name))
            return runtime["identifier"], {"iPhone": types[phone], "iPad": types[pad]}
    raise RuntimeError("Install a matching iOS 17.5+ runtime with iPhone and 11-inch iPad support")


def check_bundle(bundle):
    info = plistlib.loads((bundle / "Info.plist").read_bytes())
    if info["CFBundleIdentifier"] != "local.parallel.pilot" or set(info["UIDeviceFamily"]) != {1, 2}:
        raise RuntimeError("Expected a universal Parallel pilot application")
    web = bundle / "Web"
    if {p.name for p in web.iterdir()} != RESOURCES:
        raise RuntimeError("Unexpected or missing embedded resources")
    for name in RESOURCES:
        if (web / name).read_bytes() != (PROJECT.parent / "Web" / name).read_bytes():
            raise RuntimeError(f"Stale embedded resource: {name}")
    html = (web / "index.html").read_text(encoding="utf-8")
    # The native host also installs a WKContentRuleList before opening the local page.
    # This is application-level isolation; the runner's network is left untouched.
    if not all(s in html for s in ("Content-Security-Policy", "default-src 'none'", "connect-src 'none'")):
        raise RuntimeError("Missing offline policy")


BUNDLE_ID = "local.parallel.pilot"
PHASES = {
    "first": range(1, 7),
    "resume": range(7, 9),
    "restart": range(9, 11),
    "alternate": (13, 20, 21, 22, 23, 24),
}


def verify_snapshot(data, phase):
    snapshot = data / "Library/Application Support/LocalCalendar/snapshot.json"
    rows = json.loads(snapshot.read_text(encoding="utf-8"))["rows"]
    values = [row["value"] for row in rows]
    if not any(v["kind"] == "plan" and v["title"] == "周末阅读计划" for v in values):
        raise RuntimeError("Missing revised plan")
    timers = [v for v in values if v["kind"] == "timer"]
    if phase == "first":
        if len(timers) != 1 or timers[0]["since"] is not None or len(timers[0]["ranges"]) != 1:
            raise RuntimeError("Missing paused timer")
    else:
        if timers or not any(v["kind"] == "log" and v["title"] == "整理阅读笔记"
                             and len(v["ranges"]) == 2 for v in values):
            raise RuntimeError("Missing completed timer or ranges")
        if not any(v["kind"] == "journal" and v["note"] == "整理了阅读笔记，明天继续。"
                   for v in values):
            raise RuntimeError("Missing saved review")
    if phase == "alternate":
        for kind, name, offset, times in [
            ("plan", "跨日阅读", 2, ("23:10", "00:40")),
            ("log", "跨日笔记", -2, ("23:20", "00:50")),
        ]:
            matches = [v for v in values if v["kind"] == kind and v["title"] == name]
            if len(matches) != 1:
                raise RuntimeError(f"Expected one edited {kind}, found {len(matches)}")
            entry = matches[0]
            span = (entry["start"], entry["end"]) if kind == "plan" else entry["ranges"][0]
            saved = [datetime.fromtimestamp(t / 1000).strftime("%Y-%m-%d %H:%M") for t in span]
            year = datetime.now().year + offset
            if saved != [f"{year}-12-30 {times[0]}", f"{year}-12-31 {times[1]}"]:
                raise RuntimeError(f"Wrong saved local dates or times for {kind}: {saved}")
            print("Verified edited overnight", kind, saved, flush=True)


def data_container(udid):
    # Xcode can reinstall the app in another sandbox when starting UI tests.
    return Path(run("xcrun", "simctl", "get_app_container", udid, BUNDLE_ID, "data",
                    capture=True, timeout=120).strip())


def verify_picker_save(family, udid, files):
    if not (files / f"{family}-parallel-26-after-save.png").exists():
        print(f"{family} system picker submit unavailable in XCTest", flush=True)
        return
    snapshot = data_container(udid) / "Library/Application Support/LocalCalendar/snapshot.json"
    rows = json.loads(snapshot.read_text(encoding="utf-8"))["rows"]
    for row in rows:
        v = row["value"]
        # Moving the draft into the past can change it to a completed record.
        if v["kind"] in ("log", "plan") and v["title"] == "Pilot":
            span = v["ranges"][0] if v["kind"] == "log" else [v["start"], v["end"]]
            if span[1] - span[0] != 3600000:
                raise RuntimeError("Unexpected duration after changing the start time")
            selected = [datetime.fromtimestamp(t / 1000).strftime("%Y-%m-%d %H:%M") for t in span]
            print(family, "XCTest form saved on disk", v["kind"], selected, flush=True)
            return
    raise RuntimeError("Missing picker submission after XCTest")


def check_phase(family, udid, data, phase, theme, files):
    marker = data / "Documents/check.json"
    marker.unlink(missing_ok=True)
    run("xcrun", "simctl", "launch", udid, BUNDLE_ID, "-" + phase)
    try:
        for number in [*PHASES[phase], None]:
            deadline = time.monotonic() + 155
            while not marker.is_file():
                if time.monotonic() > deadline:
                    raise TimeoutError(f"Timed out at {phase} {number}")
                time.sleep(0.12)
            status = json.loads(marker.read_text(encoding="utf-8"))
            print(family, status, flush=True)
            step = status["step"]
            if number is None and step == "complete":
                break
            if not re.fullmatch(r"\d\d-[a-z-]+", step) or int(step[:2]) != number:
                raise RuntimeError(f"Unexpected test result: {status}")
            image = files / f"{family}-parallel-{step}.png"
            run("xcrun", "simctl", "io", udid, "screenshot", "--type=png", image, timeout=210)
            w, h = struct.unpack(">II", image.read_bytes()[16:24])
            if w >= h or image.stat().st_size < 15000:
                raise RuntimeError("Wrong orientation or empty screenshot")
            if not status["message"].startswith(theme + " "):
                raise RuntimeError(f"Expected {theme} appearance, received {status['message']!r}")
            marker.unlink()
        verify_snapshot(data, phase)
        print(f"Passed {family} {phase} offline UI and on-disk state", flush=True)
    finally:
        subprocess.run(["xcrun", "simctl", "terminate", udid, BUNDLE_ID], check=False, timeout=100)


def display_dimensions(data):
    # XCUIScreen preserves the physical display pixels and adds a TIFF
    # orientation in PNG eXIf. Keep the original PNG exactly as captured.
    w, h = struct.unpack(">II", data[16:24])
    start = 8
    while start + 12 <= len(data):
        size, tag = struct.unpack_from(">I4s", data, start)
        if tag == b"eXIf":
            tiff = data[start+8:start+8+size]
            order = "<" if tiff[:2] == b"II" else ">"
            first, = struct.unpack_from(order + "I", tiff, 4)
            count, = struct.unpack_from(order + "H", tiff, first)
            for i in range(count):
                key, kind, n, value = struct.unpack_from(order + "HHIH", tiff, first + 2 + i*12)
                if (key, kind, n) == (274, 3, 1) and value in (5, 6, 7, 8):
                    return h, w
        start += 12 + size
    return w, h


def orientation(family, udid, build, output):
    result = output / f"{family}.xcresult"
    exported = output / f"{family}-attachments"
    try:
        run(*build, "-destination", f"platform=iOS Simulator,id={udid}",
            "-parallel-testing-enabled", "NO", "-only-testing:ParallelUITests/ParallelUITests/testSimulatorRotation",
            "-resultBundlePath", result, "test-without-building", timeout=510)
    finally:
        if result.is_dir():
            run("xcrun", "xcresulttool", "export", "attachments", "--path", result, "--output-path", exported)
            manifest = json.loads((exported / "manifest.json").read_text(encoding="utf-8"))
            found = set()
            for test in manifest:
                for item in test["attachments"]:
                    match = re.search(
                        r"parallel-(11-landscape|12-return|14-alt-landscape|15-keyboard|"
                        r"16-keyboard-scroll|17-keyboard-closed|18-date-picker|19-time-picker|"
                        r"25-selection|26-after-save)",
                        json.dumps(item))
                    if not match:
                        continue
                    source = exported / Path(item["exportedFileName"]).name
                    if not source.is_file() or source.is_symlink():
                        raise RuntimeError("Invalid screen capture")
                    data = source.read_bytes()
                    if not data.startswith(b"\x89PNG\r\n\x1a\n") or len(data) < 15000:
                        raise RuntimeError("Empty screen capture")
                    w, h = display_dimensions(data)
                    step = match.group(1)
                    print(family, step, w, h, flush=True)
                    (output / "screenshots" / f"{family}-{match.group(0)}.png").write_bytes(data)
                    if (w > h) != step.endswith("landscape"):
                        raise RuntimeError(f"Unexpected orientation for {family} {step}")
                    found.add(step)
            required = {"11-landscape", "12-return", "14-alt-landscape"}
            if family == "iPhone":
                required.update({"15-keyboard", "16-keyboard-scroll", "17-keyboard-closed"})
            if required - found:
                raise RuntimeError(f"Missing captures for {family}: {sorted(required - found)}")
            for step in ["15-keyboard", "16-keyboard-scroll", "17-keyboard-closed",
                         "18-date-picker", "19-time-picker"]:
                if step not in found:
                    print(f"{family} {step} unavailable in XCTest", flush=True)


def exercise(family, device_type, runtime, bundle, output, build):
    name = f"Parallel-{family}-{uuid.uuid4().hex[:8]}"
    udid = str(uuid.UUID(run("xcrun", "simctl", "create", name, device_type, runtime, capture=True).strip())).upper()
    try:
        run("xcrun", "simctl", "bootstatus", udid, "-b", timeout=360)
        if family == "iPad":
            run("xcrun", "simctl", "ui", udid, "content_size", "extra-large")
        run("xcrun", "simctl", "install", udid, bundle, timeout=240)
        data = data_container(udid)
        files = output / "screenshots"
        files.mkdir(exist_ok=True)
        theme = "dark" if family == "iPad" else "light"
        run("xcrun", "simctl", "ui", udid, "appearance", theme)
        failures = []
        try:
            for phase in PHASES:
                if phase == "alternate":
                    theme = "light" if theme == "dark" else "dark"
                    run("xcrun", "simctl", "ui", udid, "appearance", theme)
                try:
                    check_phase(family, udid, data, phase, theme, files)
                except (TimeoutError, subprocess.TimeoutExpired) as timeout:
                    # Only a stalled first boot on this disposable simulator
                    # can be repeated. Never reset a persistence test or retry
                    # an assertion failure.
                    if phase != "first":
                        raise
                    print(f"{family} first boot stalled, retrying once: {timeout}", flush=True)
                    run("xcrun", "simctl", "uninstall", udid, BUNDLE_ID, timeout=120)
                    run("xcrun", "simctl", "install", udid, bundle, timeout=180)
                    data = data_container(udid)
                    check_phase(family, udid, data, phase, theme, files)
        except Exception as error:
            print(f"{family} offline interaction failed: {error}", file=sys.stderr)
            failures.append("offline interaction")
        try:
            orientation(family, udid, build, output)
            verify_picker_save(family, udid, files)
        except Exception as error:
            print(f"{family} rotation failed: {error}", file=sys.stderr)
            failures.append("rotation")
        if failures:
            raise RuntimeError(", ".join(failures))
    finally:
        subprocess.run(["xcrun", "simctl", "shutdown", udid], check=False, timeout=45)
        run("xcrun", "simctl", "delete", udid)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("Requires a Mac with Xcode 16+ and an installed iOS simulator runtime")
    output = args.output or ROOT / ".local/ios-simulator" / datetime.now().strftime("%Y%m%d-%H%M%S")
    output = output.absolute()
    output.mkdir(parents=True, exist_ok=False)
    print("Results:", output)
    run("xcodebuild", "-version")
    sdk_text = run("xcrun", "--sdk", "iphonesimulator", "--show-sdk-version", capture=True).strip()
    runtime, pair = devices(json.loads(run("xcrun", "simctl", "list", "-j", capture=True)),
                            tuple(map(int, sdk_text.split("."))))
    derived = output / "DerivedData"
    build = ["xcodebuild", "-quiet", "-project", PROJECT, "-scheme", "Parallel", "-configuration", "Debug",
             "-derivedDataPath", derived, "-sdk", "iphonesimulator", "DEVELOPMENT_TEAM=",
             "CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO"]
    run(*build, "SWIFT_ACTIVE_COMPILATION_CONDITIONS=DEBUG CALENDAR_CHECKS",
        "-destination", "generic/platform=iOS Simulator", "build-for-testing", timeout=420)
    bundle = derived / "Build/Products/Debug-iphonesimulator/Parallel.app"
    check_bundle(bundle)
    failures = []
    for family, device_type in sorted(pair.items()):
        try:
            exercise(family, device_type, runtime, bundle, output, build)
        except Exception as error:
            print(f"{family}: {error}", file=sys.stderr)
            failures.append(family)
    if failures:
        raise SystemExit("Failed: " + ", ".join(failures))


if __name__ == "__main__":
    main()
