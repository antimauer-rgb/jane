"""Głos Jane: piper/VITS przez sherpa-onnx (offline, CPU) + odtwarzanie + koperta do lip-sync."""
from __future__ import annotations

import queue
import re
import threading
import time
from typing import Callable

import numpy as np
import sounddevice as sd
import sherpa_onnx as so

from . import modelstore
from .config import config
from .log import log

PL_HINT = re.compile(r"[ąćęłńóśźż]|\b(jest|nie|się|że|to|co|jak|ja|ty|mnie|ciebie|już|tak|no)\b", re.I)


def detect_lang(text: str) -> str:
    pl = len(PL_HINT.findall(text))
    en = len(re.findall(r"\b(the|is|are|you|i'm|it's|what|and|that|this|don't)\b", text, re.I))
    return "en" if en > pl else "pl"


def _voice_files(mid: str):
    d = modelstore.model_path(mid)
    if not d:
        return None
    onnx = next(iter(sorted(d.glob("*.onnx"))), None)
    if not onnx:
        return None
    return str(onnx), str(d / "tokens.txt"), str(d / "espeak-ng-data")


class Voice:
    def __init__(self) -> None:
        self._engines: dict[str, so.OfflineTts] = {}
        self._lock = threading.Lock()

    def engine(self, mid: str) -> so.OfflineTts | None:
        with self._lock:
            if mid in self._engines:
                return self._engines[mid]
            files = _voice_files(mid)
            if not files:
                log.warning("Brak modelu głosu %s", mid)
                return None
            model, tokens, data = files
            cfg = so.OfflineTtsConfig(
                model=so.OfflineTtsModelConfig(
                    vits=so.OfflineTtsVitsModelConfig(
                        model=model, tokens=tokens, data_dir=data, noise_scale=0.6, noise_scale_w=0.75
                    ),
                    num_threads=3,
                    provider="cpu",
                ),
                max_num_sentences=1,
            )
            eng = so.OfflineTts(cfg)
            self._engines[mid] = eng
            return eng

    def synth(self, text: str, lang: str | None = None) -> tuple[np.ndarray, int]:
        lang = lang or detect_lang(text)
        mid = config.get(f"voice.{lang}") or config.get("voice.pl")
        eng = self.engine(mid) or self.engine(config.get("voice.pl"))
        if eng is None:
            return np.zeros(0, dtype=np.float32), 22050
        a = eng.generate(clean_for_speech(text, lang), sid=0, speed=float(config.get("voice.speed", 1.0)))
        return np.asarray(a.samples, dtype=np.float32), a.sample_rate


def clean_for_speech(text: str, lang: str = "pl") -> str:
    t = re.sub(r"```.*?```", " ", text, flags=re.S)
    t = re.sub(r"https?://\S+", "link", t)
    t = re.sub(r"[*_#`>|~]", "", t)
    t = t.replace("toNy", "Tony")
    if lang == "pl":
        t = t.replace("JANE", "Dżejn").replace("Jane", "Dżejn")
    t = re.sub(r"\s+", " ", t).strip()
    return t


def envelope(samples: np.ndarray, sr: int, fps: int = 60) -> tuple[list[int], list[int]]:
    """Koperta do ruchu ust: open (głośność) + wide (jasność widma -> 'iii' vs 'ooo')."""
    hop = max(1, sr // fps)
    n = len(samples) // hop
    if n == 0:
        return [], []
    frames = samples[: n * hop].reshape(n, hop)
    rms = np.sqrt((frames ** 2).mean(axis=1))
    peak = np.percentile(rms, 95) + 1e-6
    opn = np.clip(rms / peak, 0, 1) ** 0.8
    diff = np.abs(np.diff(frames, axis=1)).mean(axis=1)
    bright = diff / (np.abs(frames).mean(axis=1) + 1e-6)
    wide = np.clip((bright - 0.08) / 0.5, 0, 1)
    # wygładzenie
    k = np.array([0.25, 0.5, 0.25])
    opn = np.convolve(opn, k, mode="same")
    wide = np.convolve(wide, k, mode="same")
    return (opn * 100).astype(int).tolist(), (wide * 100).astype(int).tolist()


class Speaker:
    """Kolejka mowy: syntezuje zdania w tle i odtwarza je płynnie jedno po drugim."""

    def __init__(self, emit: Callable[[dict], None]) -> None:
        self.voice = Voice()
        self.emit = emit
        self._q: queue.Queue = queue.Queue()
        self._stop = threading.Event()
        self.speaking = threading.Event()
        self.last_spoke = 0.0
        self._gen = 0
        threading.Thread(target=self._worker, daemon=True, name="tts").start()

    def say(self, text: str, mood: str | None = None, lang: str | None = None) -> None:
        text = text.strip()
        if not text:
            return
        self._q.put((self._gen, text, mood, lang))

    def stop(self) -> None:
        """Przerwij (barge-in)."""
        self._gen += 1
        self._stop.set()
        try:
            while True:
                self._q.get_nowait()
        except queue.Empty:
            pass
        sd.stop()
        self.emit({"type": "speak_end", "interrupted": True})

    def idle(self) -> bool:
        return self._q.empty() and not self.speaking.is_set()

    def _worker(self) -> None:
        while True:
            gen, text, mood, lang = self._q.get()
            if gen != self._gen:
                continue
            try:
                t0 = time.time()
                samples, sr = self.voice.synth(text, lang)
                if gen != self._gen or len(samples) == 0:
                    continue
                vol = float(config.get("voice.volume", 0.9))
                samples = np.clip(samples * vol, -1, 1)
                # krótka pauza na końcu zdania, brzmi naturalniej
                samples = np.concatenate([samples, np.zeros(int(sr * 0.12), dtype=np.float32)])
                opn, wide = envelope(samples, sr)
                self._stop.clear()
                self.speaking.set()
                self.emit({"type": "speak_start", "text": text, "mood": mood, "fps": 60,
                           "open": opn, "wide": wide, "dur": len(samples) / sr,
                           "synth_ms": int((time.time() - t0) * 1000)})
                dev = config.get("voice.output_device")
                sd.play(samples, sr, device=dev if dev not in (None, "") else None)
                dur = len(samples) / sr
                end = time.time() + dur
                while time.time() < end and not self._stop.is_set():
                    time.sleep(0.02)
                if self._stop.is_set():
                    sd.stop()
            except Exception as e:  # noqa: BLE001
                log.exception("TTS error: %s", e)
            finally:
                self.speaking.clear()
                self.last_spoke = time.time()
                if self._q.empty():
                    self.emit({"type": "speak_end"})
