"""Portable checks on the host project, scheme and generated offline inputs."""
import json
import plistlib
import re
import struct
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HOST = ROOT / "ios/Native"
PROJ = HOST / "Parallel.xcodeproj"
project = (PROJ / "project.pbxproj").read_text(encoding="utf8")
scheme = ET.parse(PROJ / "xcshareddata/xcschemes/Parallel.xcscheme")
info = plistlib.loads((HOST / "Parallel/Info.plist").read_bytes())
assert info["CFBundleDisplayName"] == "Parallel"
assert not info.get("UIRequiresFullScreen")
assert len(info["UISupportedInterfaceOrientations~ipad"]) == 4
assert project.count('TARGETED_DEVICE_FAMILY = "1,2"') == 2
assert project.count("IPHONEOS_DEPLOYMENT_TARGET = 17.5") == 2
refs = scheme.findall(".//BuildableReference")
assert {ref.get("BlueprintName") for ref in refs} == {"Parallel", "ParallelUITests"}
for ref in refs:
    assert ref.get("BlueprintIdentifier") in project
for swift in HOST.glob("*/*.swift"):
    assert swift.name + " in Sources" in project
assert "Web in Resources" in project and "Assets.xcassets in Resources" in project
icon = HOST / "Assets.xcassets/AppIcon.appiconset"
manifest = json.loads((icon / "Contents.json").read_text(encoding="utf8"))
image = (icon / manifest["images"][0]["filename"]).read_bytes()
assert image[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">IIBB", image[16:26]) == (1024, 1024, 8, 2)
web = HOST / "Web"
assert {p.name for p in web.iterdir()} == {"index.html", "app.css", "app.js", "favicon.svg"}
html = (web / "index.html").read_text(encoding="utf8")
assert "viewport-fit=cover" in html and "connect-src 'none'" in html
assert re.findall(r'(?:href|src)="([^"]+)"', html) == ["./favicon.svg", "./app.css", "./app.js"]
assert 'type="module"' not in html
assert not re.search(r"^\s*(?:@import|.*url\(\s*['\"]?https?:)", (web / "app.css").read_text(encoding="utf8"), re.M)
print("Validated universal target, resources, UI tests, icon, CSP and file-only entry")
