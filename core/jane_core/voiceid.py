"""Rozpoznawanie mówcy (kto mówi do Jane) - embeddingi CAM++ przez sherpa-onnx, CPU."""
from __future__ import annotations

import threading

import numpy as np
import sherpa_onnx as so

from . import modelstore
from .config import config
from .log import log
from .memory import memory

SR = 16000


class VoiceID:
    def __init__(self) -> None:
        self._ex: so.SpeakerEmbeddingExtractor | None = None
        self._lock = threading.Lock()
        self.last_unknown: np.ndarray | None = None

    def _extractor(self):
        if self._ex is None:
            p = modelstore.model_path("speaker")
            if not p:
                return None
            self._ex = so.SpeakerEmbeddingExtractor(so.SpeakerEmbeddingExtractorConfig(model=str(p), num_threads=2))
        return self._ex

    def embed(self, samples: np.ndarray) -> np.ndarray | None:
        if len(samples) < SR * 0.7:
            return None
        with self._lock:
            ex = self._extractor()
            if ex is None:
                return None
            st = ex.create_stream()
            st.accept_waveform(SR, samples.astype(np.float32))
            st.input_finished()
            if not ex.is_ready(st):
                return None
            e = np.array(ex.compute(st), dtype=np.float32)
        return e / (np.linalg.norm(e) + 1e-9)

    def has_owner_voice(self) -> bool:
        return any(p["role"] == "owner" for p, _ in memory.voiceprints())

    def identify(self, samples: np.ndarray) -> dict:
        """-> {"person": dict|None, "score": float, "known": bool, "embedding": ndarray|None}"""
        if not config.get("speaker_id.enabled", True) or not self.has_owner_voice():
            return {"person": memory.owner(), "score": 1.0, "known": True, "embedding": None, "assumed": True}
        emb = self.embed(samples)
        if emb is None:
            # za krótko żeby rozpoznać - zakładamy ostatniego rozpoznanego mówcę
            return {"person": None, "score": 0.0, "known": False, "embedding": None, "too_short": True}
        best, best_s = None, -1.0
        for person, vp in memory.voiceprints():
            s = float(np.dot(emb, vp))
            if s > best_s:
                best, best_s = person, s
        thr = float(config.get("speaker_id.threshold", 0.55))
        if best is not None and best_s >= thr:
            # powolna adaptacja odcisku przy pewnym dopasowaniu
            if best_s > thr + 0.12:
                memory.add_voice_sample(best["id"], emb, alpha=0.03)
            return {"person": best, "score": best_s, "known": True, "embedding": emb}
        self.last_unknown = emb
        log.info("Nieznany głos (najbliżej %s %.2f)", best and best["name"], best_s)
        return {"person": None, "score": best_s, "known": False, "embedding": emb}

    def enroll(self, person_id: int, samples: np.ndarray) -> bool:
        emb = self.embed(samples)
        if emb is None:
            return False
        memory.add_voice_sample(person_id, emb)
        return True


voiceid = VoiceID()
