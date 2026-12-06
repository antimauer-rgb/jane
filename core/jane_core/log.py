import logging
import sys
from logging.handlers import RotatingFileHandler

from .paths import LOG_DIR

log = logging.getLogger("jane")
log.setLevel(logging.INFO)
_fmt = logging.Formatter("%(asctime)s %(levelname)s [%(threadName)s] %(message)s")
_fh = RotatingFileHandler(LOG_DIR / "core.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")
_fh.setFormatter(_fmt)
log.addHandler(_fh)
try:
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
except Exception:
    pass
_sh = logging.StreamHandler(sys.stdout)
_sh.setFormatter(_fmt)
log.addHandler(_sh)
