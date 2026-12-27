"""Build the unsigned iOS app from the exact standalone project zip."""
import plistlib
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HOST = ROOT / "ios/Native"
OUT = ROOT / ".local/device"
PROJECT = "Parallel-iOS-Xcode"
FILES = (
    "Parallel.xcodeproj/project.pbxproj",
    "Parallel.xcodeproj/xcshareddata/xcschemes/Parallel.xcscheme",
    "Parallel/AppDelegate.swift", "Parallel/CalendarController.swift",
    "Parallel/LocalStore.swift", "Parallel/SimulatorChecks.swift", "Parallel/Info.plist",
    "ParallelUITests/ParallelUITests.swift",
    "Assets.xcassets/Contents.json", "Assets.xcassets/AppIcon.appiconset/Contents.json",
    "Assets.xcassets/AppIcon.appiconset/Icon.png",
    "Web/index.html", "Web/app.css", "Web/app.js", "Web/favicon.svg",
)


def project_zip():
    OUT.mkdir(exist_ok=True, parents=True)
    path = OUT / (PROJECT + ".zip")
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in FILES:
            archive.write(HOST / name, PROJECT + "/" + name)
        for name in ("LICENSE", "THIRD_PARTY_NOTICES.md", "ios/INSTALL.md"):
            archive.write(ROOT / name, PROJECT + "/" + Path(name).name)
    return path


def build(work):
    with zipfile.ZipFile(project_zip()) as archive:
        archive.extractall(work)
    derived = work / "DerivedData"
    subprocess.run([
        "xcodebuild", "-quiet", "-project", "Parallel.xcodeproj", "-scheme", "Parallel",
        "-configuration", "Release", "-sdk", "iphoneos", "-destination", "generic/platform=iOS",
        "-derivedDataPath", derived, "CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO",
        "ARCHS=arm64", "build",
    ], cwd=work / PROJECT, timeout=360, check=True)
    app = derived / "Build/Products/Release-iphoneos/Parallel.app"
    info = plistlib.loads((app / "Info.plist").read_bytes())
    for key, expected in {
        "CFBundleIdentifier": "local.parallel.pilot", "CFBundleShortVersionString": "0.3.0",
        "CFBundleVersion": "3", "MinimumOSVersion": "17.5", "UIDeviceFamily": [1, 2],
        "CFBundleSupportedPlatforms": ["iPhoneOS"], "DTPlatformName": "iphoneos",
    }.items():
        print(key, info[key])
        assert info[key] == expected
    binary = app / "Parallel"
    assert subprocess.check_output(["lipo", "-archs", binary], text=True).strip() == "arm64"
    subprocess.run(["xcrun", "vtool", "-show-build", binary], check=True)
    assert not (app / "_CodeSignature").exists() and not (app / "embedded.mobileprovision").exists()
    assert subprocess.run(["codesign", "-d", binary], check=False).returncode != 0
    for name in FILES:
        if name.startswith("Web/"):
            assert (app / name).read_bytes() == (HOST / name).read_bytes()
    with zipfile.ZipFile(OUT / "Parallel-iOS-unsigned.ipa", "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(app.rglob("*")):
            assert not path.is_symlink()
            if path.is_file():
                archive.write(path, "Payload/" + path.relative_to(app.parent).as_posix())


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as fresh:
        build(Path(fresh))
