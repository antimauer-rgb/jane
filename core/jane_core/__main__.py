"""python -m jane_core --port 47823 --token XYZ"""
from __future__ import annotations

import argparse
import asyncio
import os
import sys
import threading

from .log import log


def _parent_watchdog(ppid: int) -> None:
    """Gdy apka Tauri zniknie, rdzeń też się zamyka."""
    import time

    import psutil
    while True:
        time.sleep(3)
        if not psutil.pid_exists(ppid):
            log.info("Rodzic zniknął - zamykam rdzeń")
            os._exit(0)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=47823)
    ap.add_argument("--token", default=os.environ.get("JANE_TOKEN", "dev"))
    ap.add_argument("--parent", type=int, default=0)
    a = ap.parse_args()
    if a.parent:
        threading.Thread(target=_parent_watchdog, args=(a.parent,), daemon=True).start()

    from . import modelstore
    missing = [m for m in modelstore.REQUIRED if not modelstore.model_path(m)]
    if missing:
        log.info("Pobieram brakujące modele: %s", missing)
        modelstore.ensure_required(lambda mid, f: None)

    from .server import Server

    async def run():
        await Server(a.port, a.token).run()

    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
