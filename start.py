"""Launch the bundled Parallel calendar on this computer only."""

import argparse
import os
import sys
from pathlib import Path


def main():
    root = Path(__file__).resolve().parent
    web = (root / "dist").resolve()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8127, help="Local port (default 8127)")
    parser.add_argument("--data", type=Path, default=Path.home() / ".parallel" / "data",
                        help="Directory for the local calendar database")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("port must be between 0 and 65535")
    if not (web / "index.html").is_file() or not (web / "sw.js").is_file():
        parser.error("Missing dist. Use a prebuilt release or run 'npm ci' and 'npm run build' first.")
    data = args.data.expanduser().resolve()
    if data.is_relative_to(web):
        parser.error("Choose a data directory outside dist.")
    os.umask(0o077)
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(root / "server"))
    from duallog_sync_server import VERSION, make_server

    try:
        with make_server("127.0.0.1", args.port, data, web) as service:
            print(f"Parallel {VERSION}  http://127.0.0.1:{service.server_port}/", flush=True)
            print(f"Data: {data}\nPress Ctrl+C to stop.", flush=True)
            service.serve_forever()
    except KeyboardInterrupt:
        return
    except OSError as error:
        parser.error(f"Could not start the local server: {error}")


if __name__ == "__main__":
    main()
