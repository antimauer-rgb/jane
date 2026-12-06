"""Oczy: świadomość ekranu 24/7 (aktywne okno, historia okien) + wizja na żądanie + wspólne oglądanie."""
from __future__ import annotations

import asyncio
import io
import json
import random
import re
import time
from collections import deque

import mss
from PIL import Image

from .config import config
from .llm import groq
from .log import log


class Eyes:
    def __init__(self, brain) -> None:
        self.brain = brain
        self.window_log: deque = deque(maxlen=12)  # (ts, title, proc)
        self.watch_on = False
        self.watch_what = ""
        self.watch_log: deque = deque(maxlen=12)
        self._last_comment = 0.0

    # ---------- niskopoziomowe ----------
    @staticmethod
    def grab(max_w: int = 1280, quality: int = 72) -> bytes:
        with mss.MSS() as s:
            mon = s.monitors[1]
            shot = s.grab(mon)
            img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
        if img.width > max_w:
            img = img.resize((max_w, int(img.height * max_w / img.width)), Image.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=quality)
        return buf.getvalue()

    @staticmethod
    def active_window() -> str:
        try:
            import psutil
            import win32gui
            import win32process
            h = win32gui.GetForegroundWindow()
            title = win32gui.GetWindowText(h)
            _, pid = win32process.GetWindowThreadProcessId(h)
            proc = psutil.Process(pid).name()
            return f"{title} ({proc})" if title else proc
        except Exception:
            return "?"

    @staticmethod
    def cursor() -> str:
        try:
            import win32api
            x, y = win32api.GetCursorPos()
            return f"({x},{y})"
        except Exception:
            return "?"

    # ---------- kontekst ----------
    def situational(self) -> str:
        parts = []
        if config.get("screen.aware", True) and self.window_log:
            ts, title, _ = self.window_log[-1]
            mins = int((time.time() - ts) / 60)
            parts.append(f"Na ekranie {config.get('owner_name')}a aktywne okno: {title}" + (f" (od {mins} min)" if mins else "") + ".")
            prev = [t for _, t, _ in list(self.window_log)[-5:-1]]
            if prev:
                parts.append("Wcześniej: " + "; ".join(prev) + ".")
        if self.watch_on and self.watch_log:
            parts.append("OGLĄDACIE RAZEM" + (f" ({self.watch_what})" if self.watch_what else "") + ". Ostatnie sceny: " +
                         " | ".join(d for _, d in list(self.watch_log)[-6:]))
        return " ".join(parts)

    def set_watch(self, on: bool, what: str = "") -> None:
        self.watch_on = on
        self.watch_what = what
        if not on:
            self.watch_log.clear()
        self.brain.emit({"type": "watch", "on": on})

    # ---------- pętle ----------
    async def run(self) -> None:
        last_title = ""
        last_watch = 0.0
        while True:
            try:
                await asyncio.sleep(max(1.0, float(config.get("screen.interval_s", 5))))
                if config.get("screen.aware", True):
                    title = self.active_window()
                    if title != last_title and title != "?" and "Jane" not in title:
                        last_title = title
                        self.window_log.append((time.time(), title, ""))
                        self.brain.emit({"type": "screen_focus", "title": title})
                if self.watch_on and time.time() - last_watch > float(config.get("screen.watch_interval_s", 12)):
                    last_watch = time.time()
                    asyncio.create_task(self._watch_tick())
            except Exception as e:  # noqa: BLE001
                log.warning("eyes: %s", e)

    async def _watch_tick(self) -> None:
        try:
            jpeg = await asyncio.to_thread(self.grab, 960, 65)
            owner = config.get("owner_name", "toNy")
            recent = " | ".join(d for _, d in list(self.watch_log)[-4:])
            raw = await groq.vision(
                f"Oglądasz to razem z {owner}em ({self.watch_what or 'film/stream'}). Wcześniej: {recent or 'początek'}.\n"
                "Zwróć JSON: {\"scene\": krótki opis tej klatki (max 20 słów, po polsku), "
                "\"interest\": 0-1 jak bardzo warto to skomentować, "
                "\"comment\": twój krótki, naturalny komentarz jak kumpela na kanapie - ironiczny/zabawny/emocjonalny, max 15 słów, po polsku}",
                jpeg, system="Jesteś Jane - alt/emo dziewczyna z czarnym humorem, oglądasz coś z kumplem.", max_tokens=200, json_mode=True,
            )
            j = json.loads(re.search(r"\{.*\}", raw, re.S).group(0))  # type: ignore[union-attr]
            self.watch_log.append((time.time(), j.get("scene", "")))
            rate = float(config.get("screen.watch_comment_rate", 0.35))
            interest = float(j.get("interest", 0))
            quiet = time.time() - self.brain.last_user_ts > 20 and time.time() - self._last_comment > 45
            if j.get("comment") and quiet and self.brain.idle() and random.random() < rate * (0.5 + interest):
                self._last_comment = time.time()
                await self.brain.say_spontaneous(j["comment"], mood="smirk")
        except Exception as e:  # noqa: BLE001
            log.info("watch tick: %s", e)
