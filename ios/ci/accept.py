"""Build once, then exercise two disposable iOS Simulators without opening Simulator.app."""

import argparse
import json
import plistlib
import re
import subprocess
import sys
import uuid
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "ios/Native/Parallel.xcodeproj"
CASES = {"testOfflineCalendar": set(range(1, 13)), "testAlternateAppearance": {13, 14}}
RESOURCES = {"index.html", "app.js", "app.css", "favicon.svg"}


def run(*args, capture=False):
    print("+", *args, flush=True)
    result = subprocess.run(args, cwd=ROOT, check=True, text=True,
                            stdout=subprocess.PIPE if capture else None)
    return result.stdout


def devices(inventory):
    """Choose a recent pair on the same installed runtime, never a user's UDID."""
    runtimes = [
        item for item in inventory["runtimes"]
        if item["identifier"].startswith("com.apple.CoreSimulator.SimRuntime.iOS-")
        and item.get("isAvailable", False)
    ]
    def version(item):
        return tuple(map(int, item["version"].split(".")))

    for runtime in sorted(runtimes, key=version, reverse=True):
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


def export_screenshots(bundle, family, output, expected):
    exported = output / f"{bundle.stem}-attachments"
    run("xcrun", "xcresulttool", "export", "attachments", "--path", bundle, "--output-path", exported)
    manifest = json.loads((exported / "manifest.json").read_text(encoding="utf-8"))
    files = output / "screenshots"
    files.mkdir(exist_ok=True)
    found = set()
    # Xcode may rename the attachment to an opaque ID. Resolve the original
    # XCTest name, and never publish arbitrary diagnostics, binaries or xcresults.
    for test in manifest:
        for item in test["attachments"]:
            match = re.search(r"parallel-(\d{2})-[a-z-]+", json.dumps(item))
            if not match:
                continue
            source = exported / Path(item["exportedFileName"]).name
            if source.is_symlink() or not source.is_file():
                raise RuntimeError("Invalid attachment path")
            image = source.read_bytes()
            if not image.startswith(b"\x89PNG\r\n\x1a\n"):
                raise RuntimeError("Invalid screenshot attachment")
            (files / f"{family}-{match.group(0)}.png").write_bytes(image)
            found.add(int(match.group(1)))
    if expected and found != expected:
        raise RuntimeError(f"Expected screenshots {sorted(expected)} for {family}, found {sorted(found)}")


def test_case(family, case, udid, build, output):
    result = output / f"{family}-{case}.xcresult"
    passed = False
    try:
        run(*build, "-destination", f"platform=iOS Simulator,id={udid}",
            "-parallel-testing-enabled", "NO", "-only-testing:ParallelUITests/ParallelUITests/" + case,
            "-resultBundlePath", result, "test-without-building")
        passed = True
    finally:
        if result.exists():
            export_screenshots(result, family, output, CASES[case] if passed else None)
        elif passed:
            raise RuntimeError("Missing test result bundle")


def exercise(family, device_type, runtime, build, output):
    name = f"Parallel-{family}-{uuid.uuid4().hex[:8]}"
    udid = str(uuid.UUID(run("xcrun", "simctl", "create", name, device_type, runtime, capture=True).strip()))
    try:
        run("xcrun", "simctl", "bootstatus", udid, "-b")
        if family == "iPad":
            run("xcrun", "simctl", "ui", udid, "content_size", "extra-large")
        failed = []
        themes = ("dark", "light") if family == "iPad" else ("light", "dark")
        for case, theme in zip(CASES, themes):
            try:
                run("xcrun", "simctl", "ui", udid, "appearance", theme)
                test_case(family, case, udid, build, output)
            except Exception as error:
                print(f"{family} {case}: {error}", file=sys.stderr)
                failed.append(case)
        if failed:
            raise RuntimeError("Failed cases: " + ", ".join(failed))
    finally:
        # Only the UUID returned by this run's create command is eligible for cleanup.
        subprocess.run(["xcrun", "simctl", "shutdown", udid], check=False)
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
    runtime, pair = devices(json.loads(run("xcrun", "simctl", "list", "-j", capture=True)))
    derived = output / "DerivedData"
    build = ["xcodebuild", "-quiet", "-project", PROJECT, "-scheme", "Parallel", "-configuration", "Debug",
             "-derivedDataPath", derived, "-sdk", "iphonesimulator", "DEVELOPMENT_TEAM=",
             "CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO"]
    run(*build, "-destination", "generic/platform=iOS Simulator", "build-for-testing")
    check_bundle(derived / "Build/Products/Debug-iphonesimulator/Parallel.app")
    failures = []
    for family, device_type in pair.items():
        try:
            exercise(family, device_type, runtime, build, output)
        except Exception as error:
            print(f"{family}: {error}", file=sys.stderr)
            failures.append(family)
    if failures:
        raise SystemExit("Failed: " + ", ".join(failures))


if __name__ == "__main__":
    main()
