from __future__ import annotations

import os
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("JANE_ROOT", CORE_DIR.parent.parent)).resolve()
DATA_DIR = Path(os.environ.get("JANE_DATA", ROOT / "data")).resolve()
MODELS_DIR = Path(os.environ.get("JANE_MODELS", ROOT / "models")).resolve()
SKILLS_DIR = DATA_DIR / "skills"
LOG_DIR = DATA_DIR / "logs"

for d in (DATA_DIR, MODELS_DIR, SKILLS_DIR, LOG_DIR):
    d.mkdir(parents=True, exist_ok=True)
