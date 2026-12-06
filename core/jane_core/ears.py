"""Uszy Jane: mikrofon -> wake word "JANE" (KWS) + VAD -> wypowiedzi.

Działa w pełni lokalnie na CPU. Do chmury (Groq Whisper) idą tylko wypowiedzi skierowane do Jane.
"""
from __future__ import annotations

import queue
import threading
import time
from collections import deque
from typing import Callable

import numpy as np
import sentencepiece as spm
import sherpa_onnx as so
import sounddevice as sd

from . import modelstore
from .config import config
from .log import log
from .paths import DATA_DIR

SR = 16000
BLOCK = 512  # 32 ms

WAKE_WORDS = ["JANE", "HEY JANE", "JAYNE", "OK JANE"]


class Ears:
    def __init__(self, on_utterance: Callable[[np.ndarray, dict], None], emit: Callable[[dict], None],
                 is_speaking: Callable[[], bool], current_speech: Callable[[], str], on_barge_in: Callable[[], None]):
        self.on_utterance = on_utterance
        self.emit = emit
        self.is_speaking = is_speaking
        self.current_speech = current_speech
        self.on_barge_in = on_barge_in
        self._q: queue.Queue = queue.Queue(maxsize=400)
        self._stream: sd.InputStream | None = None
        self._run = threading.Event()
        self.followup_until = 0.0
        self.ptt = False
        self.enroll_sink: Callable[[np.ndarray], None] | None = None
        self.last_wake = 0.0
        self.samples_seen = 0
        self._rebuild_flag = False
        self._restart_flag = False
        self._wake_marks: deque = deque(maxlen=20)  # indeksy próbek detekcji
        self._ignore_until = 0.0
        self._build()

    # ---------- modele ----------
    def _build(self) -> None:
        sens = float(config.get("mic.wake_sensitivity", 0.5))
        kd = modelstore.model_path("kws")
        self.kws = None
        if kd:
            sp = spm.SentencePieceProcessor(model_file=str(kd / "bpe.model"))
            thr = 0.32 - 0.22 * sens
            boost = 1.0 + 2.0 * sens
            lines = []
            for w in WAKE_WORDS:
                toks = " ".join(sp.encode(w, out_type=str))
                lines.append(f"{toks} :{boost:.2f} #{thr:.3f} @JANE")
            kf = DATA_DIR / "keywords.txt"
            kf.write_text("\n".join(lines) + "\n", encoding="utf-8")
            enc = next(kd.glob("encoder-*.int8.onnx"))
            dec = next(kd.glob("decoder-*.int8.onnx"))
            join = next(kd.glob("joiner-*.int8.onnx"))
            self.kws = so.KeywordSpotter(
                tokens=str(kd / "tokens.txt"), encoder=str(enc), decoder=str(dec), joiner=str(join),
                keywords_file=str(kf), num_threads=1, max_active_paths=4,
                keywords_score=boost, keywords_threshold=thr, num_trailing_blanks=1,
            )
            self.kws_stream = self.kws.create_stream()
        else:
            log.warning("Brak modelu KWS - tylko push-to-talk / tryb rozmowy")
        vad_model = modelstore.model_path("vad")
        silence = float(config.get("mic.silence_ms", 700)) / 1000
        cfg = so.VadModelConfig(
            silero_vad=so.SileroVadModelConfig(
                model=str(vad_model), threshold=0.5, min_silence_duration=silence,
                min_speech_duration=0.25, window_size=BLOCK,
                max_speech_duration=float(config.get("mic.max_utterance_s", 25)),
            ),
            sample_rate=SR, num_threads=1,
        )
        self.vad = so.VoiceActivityDetector(cfg, buffer_size_in_seconds=60)
        self._vad_offset = getattr(self, "samples_seen", 0)

    def rebuild(self) -> None:
        self._rebuild_flag = True

    # ---------- start/stop ----------
    def start(self) -> None:
        self._run.set()
        threading.Thread(target=self._loop, daemon=True, name="ears").start()

    def _open_stream(self):
        dev = config.get("mic.device")
        self._stream = sd.InputStream(
            samplerate=SR, channels=1, dtype="float32", blocksize=BLOCK,
            device=dev if dev not in (None, "") else None, callback=self._cb,
        )
        self._stream.start()
        log.info("Mikrofon: %s", sd.query_devices(self._stream.device)["name"])

    def _close_stream(self):
        if self._stream:
            try:
                self._stream.stop()
                self._stream.close()
            except Exception:
                pass
            self._stream = None

    def restart_stream(self) -> None:
        self._restart_flag = True

    def _cb(self, indata, frames, t, status):
        try:
            self._q.put_nowait(indata[:, 0].copy())
        except queue.Full:
            pass

    # ---------- główna pętla ----------
    def _loop(self) -> None:
        self._rebuild_flag = False
        self._restart_flag = False
        level_t = 0.0
        speech_active = False
        while self._run.is_set():
            muted = bool(config.get("mic.muted", False))
            if muted and self.enroll_sink is None and not self.ptt:
                if self._stream:
                    self._close_stream()
                    self.emit({"type": "mic", "level": 0, "muted": True})
                time.sleep(0.2)
                continue
            if self._stream is None or self._restart_flag:
                self._restart_flag = False
                self._close_stream()
                try:
                    self._open_stream()
                except Exception as e:  # noqa: BLE001
                    log.error("Nie mogę otworzyć mikrofonu: %s", e)
                    self.emit({"type": "error", "where": "mic", "message": str(e)})
                    time.sleep(3)
                    continue
            if self._rebuild_flag:
                self._rebuild_flag = False
                try:
                    self._build()
                except Exception as e:  # noqa: BLE001
                    log.exception("rebuild: %s", e)
            try:
                chunk = self._q.get(timeout=0.5)
            except queue.Empty:
                continue
            self.samples_seen += len(chunk)
            now = time.time()

            # poziom mikrofonu dla UI (~12 Hz)
            if now - level_t > 0.08:
                level_t = now
                lvl = float(min(1.0, np.sqrt((chunk ** 2).mean()) * 12))
                self.emit({"type": "mic", "level": round(lvl, 3), "speech": speech_active})

            # wake word
            if self.kws is not None:
                self.kws_stream.accept_waveform(SR, chunk)
                while self.kws.is_ready(self.kws_stream):
                    self.kws.decode_stream(self.kws_stream)
                    res = self.kws.get_result(self.kws_stream)
                    if res:
                        self.kws.reset_stream(self.kws_stream)
                        self._on_wake()

            # VAD
            self.vad.accept_waveform(chunk)
            speech_now = self.vad.is_speech_detected()
            if speech_now != speech_active:
                speech_active = speech_now
                if self.addressed_window() or self.enroll_sink:
                    self.emit({"type": "vad", "speech": speech_active})
            while not self.vad.empty():
                seg = self.vad.front
                samples = np.array(seg.samples, dtype=np.float32)
                start_idx = seg.start
                self.vad.pop()
                self._on_segment(samples, start_idx)

    def addressed_window(self) -> bool:
        return self.ptt or time.time() < self.followup_until

    def _on_wake(self) -> None:
        now = time.time()
        if self.is_speaking():
            if not config.get("mic.barge_in", True):
                return
            spoken = self.current_speech().lower()
            if "jane" in spoken or "dżejn" in spoken:
                return  # to ona sama powiedziała swoje imię
            log.info("Barge-in!")
            self.on_barge_in()
        if now - self.last_wake < 1.0:
            return
        self.last_wake = now
        self._wake_marks.append(self.samples_seen)
        self.followup_until = now + max(6.0, float(config.get("mic.followup_s", 8)))
        log.info("Wake word!")
        self.emit({"type": "wake"})

    def open_followup(self, seconds: float | None = None) -> None:
        s = float(config.get("mic.followup_s", 8)) if seconds is None else seconds
        self.followup_until = time.time() + s
        self.emit({"type": "followup", "seconds": s})

    def close_followup(self) -> None:
        self.followup_until = 0.0

    def ignore_for(self, seconds: float) -> None:
        self._ignore_until = time.time() + seconds

    def _on_segment(self, samples: np.ndarray, start_idx: int) -> None:
        dur = len(samples) / SR
        if self.enroll_sink is not None:
            self.enroll_sink(samples)
            return
        # vad.start liczy od początku strumienia VAD (który dostaje te same próbki co samples_seen)
        seg_start = start_idx + self._vad_offset
        seg_end = start_idx + len(samples)
        woke = any(seg_start - SR * 0.6 <= m <= seg_end + SR * 0.6 for m in self._wake_marks)
        if self.is_speaking() or time.time() < self._ignore_until:
            # echo jej własnego głosu - ignorujemy, chyba że było "Jane" (barge-in)
            if not woke:
                return
        addressed = woke or self.addressed_window()
        if not addressed:
            return
        if dur < 0.3:
            return
        if woke:
            self._wake_marks.clear()
        self.emit({"type": "utterance", "duration": round(dur, 2)})
        self.on_utterance(samples, {"wake": woke, "duration": dur, "ptt": self.ptt})

    def stop(self) -> None:
        self._run.clear()
        self._close_stream()


def list_devices() -> dict:
    ins, outs = [], []
    try:
        hostapis = sd.query_hostapis()
        default_api = sd.default.hostapi if hasattr(sd.default, "hostapi") else 0
        for i, d in enumerate(sd.query_devices()):
            api = hostapis[d["hostapi"]]["name"]
            if "MME" not in api:  # MME = najlepsza kompatybilność, bez duplikatów
                continue
            item = {"id": i, "name": d["name"]}
            if d["max_input_channels"] > 0:
                ins.append(item)
            if d["max_output_channels"] > 0:
                outs.append(item)
        _ = default_api
    except Exception as e:  # noqa: BLE001
        log.error("devices: %s", e)
    return {"inputs": ins, "outputs": outs}
