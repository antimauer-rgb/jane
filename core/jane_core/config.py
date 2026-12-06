"""Ustawienia Jane (data/settings.json) + sekrety (data/secrets.json)."""
from __future__ import annotations

import copy
import json
import threading
from typing import Any

from .paths import DATA_DIR

SETTINGS_FILE = DATA_DIR / "settings.json"
SECRETS_FILE = DATA_DIR / "secrets.json"

DEFAULTS: dict[str, Any] = {
    "owner_name": "toNy",
    "language": "auto",            # auto | pl | en  (rozpoznawanie mowy)
    "general": {
        "autostart": False,
        "run_in_background": True,   # zamknięcie okna = chowa do traya
        "always_on_top": False,
        "start_hidden": False,
        "subtitles": True,
        "boot_animation": True,
        "hologram_hue": 190,         # odcień hologramu (stopnie)
        "greet_on_start": True,
    },
    "mic": {
        "device": None,              # None = domyślny
        "muted": False,
        "wake_sensitivity": 0.5,     # 0..1 (wyżej = łatwiej się budzi)
        "silence_ms": 700,           # ile ciszy kończy wypowiedź
        "followup_s": 8,             # okno rozmowy bez "Jane" po odpowiedzi
        "barge_in": True,            # "Jane" przerywa jej mówienie
        "max_utterance_s": 25,
    },
    "voice": {
        "pl": "tts-pl-gosia",
        "en": "tts-en-hfc",
        "provider": "piper",        # piper (offline) | google (Chirp 3 HD, klucz API)
        "google_pl": "pl-PL-Chirp3-HD-Leda",
        "google_en": "en-US-Chirp3-HD-Leda",
        "speed": 1.06,
        "pitch": 1.5,               # półtony (młodszy, jaśniejszy głos)
        "volume": 0.9,
        "output_device": None,
    },
    "camera": {
        "enabled": False,           # Jane widzi kamerę
        "device": 0,
        "aware": True,              # co jakiś czas wie, co widać
        "interval_s": 30,
        "follow_face": True,        # patrzy tam, gdzie jesteś
        "presence": True,           # zauważa, że wróciłeś
    },
    "speaker_id": {
        "enabled": True,
        "threshold": 0.55,
        "ask_owner_for_strangers": True,
    },
    "brain": {
        "chat_model": "auto",
        "vision_model": "auto",
        "fast_model": "auto",
        "search_model": "auto",
        "stt_model": "auto",
        "temperature": 0.85,
        "humor": 0.6,               # 0..1 czarny humor
        "flirt": 0.3,               # 0..1
        "verbosity": 0.35,          # 0..1 długość wypowiedzi
        "self_improve": True,
        "allow_shell": True,
    },
    "screen": {
        "aware": True,
        "interval_s": 5,
        "watch_interval_s": 12,
        "watch_comment_rate": 0.35,
    },
    "email": {"enabled": False, "imap_host": "", "imap_port": 993, "smtp_host": "", "smtp_port": 465, "user": ""},
    "hotkeys": {
        "toggle_window": "CommandOrControl+Alt+J",
        "toggle_mic": "CommandOrControl+Alt+M",
        "push_to_talk": "CommandOrControl+Alt+Space",
    },
}

SECRET_DEFAULTS = {"groq_api_key": "", "email_password": "", "google_tts_key": ""}
SCHEMA = 2


def _deep_merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


class Config:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.data = _deep_merge(DEFAULTS, self._read(SETTINGS_FILE))
        if int(self.data.get("_v", 1)) < 2:      # 0.2: zwykłe okno zamiast "zawsze na wierzchu"
            self.data["general"]["always_on_top"] = False
        self.data["_v"] = SCHEMA
        self.secrets = _deep_merge(SECRET_DEFAULTS, self._read(SECRETS_FILE))
        self._listeners: list = []
        self.save()

    @staticmethod
    def _read(p) -> dict:
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def save(self) -> None:
        with self._lock:
            SETTINGS_FILE.write_text(json.dumps(self.data, indent=2, ensure_ascii=False), encoding="utf-8")
            SECRETS_FILE.write_text(json.dumps(self.secrets, indent=2), encoding="utf-8")

    def get(self, path: str, default=None):
        cur: Any = self.data
        for part in path.split("."):
            if not isinstance(cur, dict) or part not in cur:
                return default
            cur = cur[part]
        return cur

    def update(self, patch: dict) -> None:
        with self._lock:
            self.data = _deep_merge(self.data, patch)
            self.save()
        for cb in list(self._listeners):
            try:
                cb(patch)
            except Exception:
                pass

    def set_secret(self, key: str, value: str) -> None:
        with self._lock:
            self.secrets[key] = value
            self.save()
        for cb in list(self._listeners):
            try:
                cb({"_secret": key})
            except Exception:
                pass

    def on_change(self, cb) -> None:
        self._listeners.append(cb)

    def public(self) -> dict:
        """Ustawienia dla UI (sekrety tylko jako flagi)."""
        d = copy.deepcopy(self.data)
        d["_secrets"] = {k: bool(v) for k, v in self.secrets.items()}
        return d


config = Config()
