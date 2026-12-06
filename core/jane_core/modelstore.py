"""Pobieranie i lokalizowanie modeli offline (sherpa-onnx). Wszystko działa na CPU."""
from __future__ import annotations

import os
import shutil
import tarfile
import threading
from pathlib import Path

import httpx

from .paths import MODELS_DIR

BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download"

# id -> (url, typ, docelowa nazwa)
CATALOG: dict[str, dict] = {
    "vad": {"url": f"{BASE}/asr-models/silero_vad.onnx", "kind": "file", "label": "Silero VAD"},
    "kws": {
        "url": f"{BASE}/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2",
        "kind": "tar", "label": "Wake word (JANE)",
    },
    "speaker": {
        "url": f"{BASE}/speaker-recongition-models/wespeaker_en_voxceleb_CAM++_LM.onnx",
        "kind": "file", "label": "Rozpoznawanie głosu",
    },
    # Polskie żeńskie głosy (piper / VITS) - darmowe, offline
    "tts-pl-gosia": {"url": f"{BASE}/tts-models/vits-piper-pl_PL-gosia-medium.tar.bz2", "kind": "tar", "label": "Głos PL: Gosia"},
    "tts-pl-justyna": {"url": f"{BASE}/tts-models/vits-piper-pl_PL-justyna_wg_glos-medium.tar.bz2", "kind": "tar", "label": "Głos PL: Justyna"},
    "tts-pl-zenski": {"url": f"{BASE}/tts-models/vits-piper-pl_PL-zenski_wg_glos-medium.tar.bz2", "kind": "tar", "label": "Głos PL: Żeński WG"},
    "tts-en-hfc": {"url": f"{BASE}/tts-models/vits-piper-en_US-hfc_female-medium.tar.bz2", "kind": "tar", "label": "Głos EN: HFC female"},
    "tts-en-jenny": {"url": f"{BASE}/tts-models/vits-piper-en_GB-jenny_dioco-medium.tar.bz2", "kind": "tar", "label": "Głos EN: Jenny (UK)"},
}

REQUIRED = ["vad", "kws", "speaker", "tts-pl-gosia", "tts-en-hfc"]

_lock = threading.Lock()


def model_path(mid: str) -> Path | None:
    """Zwraca ścieżkę do pobranego modelu (plik albo katalog) lub None."""
    meta = CATALOG[mid]
    name = meta["url"].rsplit("/", 1)[-1]
    if meta["kind"] == "file":
        p = MODELS_DIR / name
        return p if p.exists() else None
    d = MODELS_DIR / name.replace(".tar.bz2", "")
    return d if d.exists() else None


def status() -> dict:
    return {mid: {"label": m["label"], "ready": model_path(mid) is not None} for mid, m in CATALOG.items()}


def download(mid: str, progress=None) -> Path:
    with _lock:
        existing = model_path(mid)
        if existing:
            return existing
        meta = CATALOG[mid]
        url = meta["url"]
        name = url.rsplit("/", 1)[-1]
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        tmp = MODELS_DIR / (name + ".part")
        with httpx.stream("GET", url, follow_redirects=True, timeout=60) as r:
            r.raise_for_status()
            total = int(r.headers.get("content-length", 0))
            done = 0
            with open(tmp, "wb") as f:
                for chunk in r.iter_bytes(1 << 16):
                    f.write(chunk)
                    done += len(chunk)
                    if progress and total:
                        progress(mid, done / total)
        if meta["kind"] == "file":
            final = MODELS_DIR / name
            os.replace(tmp, final)
            return final
        extract_dir = MODELS_DIR / "_extract"
        shutil.rmtree(extract_dir, ignore_errors=True)
        with tarfile.open(tmp, "r:bz2") as tf:
            tf.extractall(extract_dir, filter="data")
        tmp.unlink(missing_ok=True)
        target = MODELS_DIR / name.replace(".tar.bz2", "")
        inner = [p for p in extract_dir.iterdir()]
        src = inner[0] if len(inner) == 1 and inner[0].is_dir() else extract_dir
        shutil.move(str(src), str(target))
        shutil.rmtree(extract_dir, ignore_errors=True)
        return target


def ensure_required(progress=None) -> None:
    for mid in REQUIRED:
        download(mid, progress)


if __name__ == "__main__":
    import sys

    ids = sys.argv[1:] or REQUIRED

    def p(mid, frac):
        print(f"\r{mid}: {frac*100:5.1f}%", end="", flush=True)

    for mid in ids:
        print(f"\n-> {CATALOG[mid]['label']}")
        print("\n   ", download(mid, p))
