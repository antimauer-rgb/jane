"""Przypomnienia, timery, interfejs Jane, ustawienia."""
from __future__ import annotations

import datetime as dt
import time

from . import B, N, S, tool
from ..config import config
from ..memory import memory


@tool("set_reminder", "Ustaw przypomnienie/timer. Podaj in_minutes ALBO at (ISO 'YYYY-MM-DD HH:MM').",
      {"text": S("o czym przypomnieć"), "in_minutes": N("za ile minut"), "at": S("kiedy (data i godzina)")},
      perm="reminders", required=["text"])
def set_reminder(ctx, text: str, in_minutes: float | None = None, at: str | None = None):
    if in_minutes:
        due = time.time() + float(in_minutes) * 60
    elif at:
        due = dt.datetime.fromisoformat(at.replace("T", " ")).timestamp()
    else:
        return "Kiedy?"
    rid = memory.add_reminder(due, text)
    ctx.emit({"type": "reminders_changed"})
    return f"Przypomnienie #{rid} na {dt.datetime.fromtimestamp(due):%d.%m %H:%M}."


@tool("list_reminders", "Lista aktywnych przypomnień.", {}, perm="reminders")
def list_reminders(ctx):
    return [f"#{r['id']} {dt.datetime.fromtimestamp(r['due']):%d.%m %H:%M} {r['text']}" for r in memory.pending_reminders()] or "Brak."


@tool("cancel_reminder", "Anuluj przypomnienie.", {"id": N("id")}, perm="reminders")
def cancel_reminder(ctx, id: float):
    memory.finish_reminder(int(id))
    ctx.emit({"type": "reminders_changed"})
    return "Anulowane."


@tool("ui", "Steruj swoim interfejsem: show (pokaż się), hide (schowaj), chat (otwórz czat), map (mapa), settings, close_panel.",
      {"action": S("show|hide|chat|map|settings|close_panel")}, perm="info")
def ui(ctx, action: str):
    ctx.emit({"type": "ui", "action": action})
    return "OK"


@tool("mute_microphone", "Wycisz swój mikrofon (przestajesz słuchać) - np. gdy toNy prosi o spokój.", {"muted": B("wycisz?")},
      perm="owner")
def mute_microphone(ctx, muted: bool):
    config.update({"mic": {"muted": bool(muted)}})
    ctx.emit({"type": "settings", "settings": config.public()})
    return "Wyciszony." if muted else "Słucham znowu."


@tool("adjust_personality", "Zmień swój styl na prośbę toNy'ego: humor, flirt, verbosity (gadatliwość) 0-1, speed (tempo mowy 0.7-1.5).",
      {"humor": N("0-1"), "flirt": N("0-1"), "verbosity": N("0-1"), "speed": N("0.7-1.5")}, perm="owner", required=[])
def adjust_personality(ctx, humor=None, flirt=None, verbosity=None, speed=None):
    patch: dict = {"brain": {}}
    for k, v in (("humor", humor), ("flirt", flirt), ("verbosity", verbosity)):
        if v is not None:
            patch["brain"][k] = max(0.0, min(1.0, float(v)))
    if speed is not None:
        patch["voice"] = {"speed": max(0.7, min(1.5, float(speed)))}
    config.update(patch)
    ctx.emit({"type": "settings", "settings": config.public()})
    return f"Zmienione: {patch}"


@tool("end_conversation", "Zakończ rozmowę - przestań nasłuchiwać bez słowa 'Jane' (gdy toNy mówi 'dzięki, to wszystko', 'nara').",
      {}, perm="info")
def end_conversation(ctx):
    ctx.brain.end_followup = True
    return "OK"
