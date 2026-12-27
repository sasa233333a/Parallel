"""Encode a bounded set of synthetic test outputs in the job's diagnostic log."""

import base64
import hashlib
import re
import sys
from pathlib import Path

# Allowlist, no directory archives, environment dumps, device logs or user data.
NAME = re.compile(r"(iPad|iPhone)-parallel-\d\d-[a-z-]+\.png|"
                  r"web-(light|dark)\.png|window-(light|dark)(?:-(?:narrow|compact|inactive|editor))?\.png|"
                  r"Parallel-iOS-(?:Xcode\.zip|unsigned\.ipa)|results\.json|Parallel-macOS-(arm64|universal)\.zip")
LIMIT = 30 * 1024 * 1024


def report(folder):
    total = 0
    for path in sorted(folder.glob("*")):
        if not NAME.fullmatch(path.name) or not path.is_file() or path.is_symlink():
            continue
        data = path.read_bytes()
        total += len(data)
        if total > LIMIT:
            raise ValueError("Unexpectedly large test output")
        print(f"::group::{path.name} ({len(data)} bytes)")
        print("PARALLEL-FILE", path.name, len(data), hashlib.sha256(data).hexdigest())
        for offset in range(0, len(data), 3072):
            print("PARALLEL-DATA", offset, base64.b64encode(data[offset:offset+3072]).decode())
        print("::endgroup::")


def restore(log, destination):
    destination.mkdir(exist_ok=False, parents=True)
    data = bytearray()
    target = None
    for line in log:
        if "PARALLEL-FILE " in line:
            name, length, digest = line.split("PARALLEL-FILE ", 1)[1].split()
            if target or not NAME.fullmatch(name) or not 0 < int(length) <= LIMIT:
                raise ValueError("Invalid test manifest")
            target = destination / name
        elif "PARALLEL-DATA " in line and target:
            offset, chunk = line.split("PARALLEL-DATA ", 1)[1].split()
            if int(offset) != len(data):
                raise ValueError("Lost or duplicate test output")
            data.extend(base64.b64decode(chunk, validate=True))
            if len(data) >= int(length):
                if len(data) != int(length) or hashlib.sha256(data).hexdigest() != digest:
                    raise ValueError("Test output checksum mismatch")
                with target.open("xb") as f:
                    f.write(data)
                print(name, length, digest)
                data.clear()
                target = None
    if target or not any(destination.iterdir()):
        raise ValueError("Incomplete report")


if __name__ == "__main__":
    if sys.argv[1] == "--restore":
        restore(sys.stdin, Path(sys.argv[2]))
    else:
        for folder in sys.argv[1:]:
            report(Path(folder))
