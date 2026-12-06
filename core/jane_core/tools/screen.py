"""Oczy Jane: zrzuty ekranu, zaznaczony tekst, tryb wspólnego oglądania."""
from __future__ import annotations

import asyncio
import time

from . import B, S, tool
from ..llm import groq


@tool("look_at_screen", "Popatrz na ekran toNy'ego i odpowiedz na pytanie o to, co widać (co to jest, co tu pisze, pomóż z tym).",
      {"question": S("o co chodzi"), "full_resolution": B("większa rozdzielczość (drobny tekst)")}, perm="screen", required=["question"])
async def look_at_screen(ctx, question: str, full_resolution: bool = False):
    eyes = ctx.brain.eyes
    jpeg = eyes.grab(max_w=1920 if full_resolution else 1280)
    ctx.emit({"type": "action", "icon": "eye", "text": "Patrzę na ekran"})
    win = eyes.active_window()
    ans = await groq.vision(
        f"To jest zrzut ekranu komputera. Aktywne okno: {win}. Kursor myszy: {eyes.cursor()}.\n"
        f"Pytanie: {question}\nOdpowiedz konkretnie po polsku, opisz to co istotne (z treścią tekstu jeśli ważna).",
        jpeg, max_tokens=700)
    return ans


@tool("get_selected_text", "Pobierz tekst, który toNy właśnie zaznaczył na ekranie (np. 'co to znaczy?').", {}, perm="screen")
def get_selected_text(ctx):
    import pyautogui
    import pyperclip
    old = pyperclip.paste()
    pyperclip.copy("")
    pyautogui.hotkey("ctrl", "c")
    time.sleep(0.25)
    txt = pyperclip.paste()
    pyperclip.copy(old)
    return txt.strip()[:4000] if txt.strip() else "Nic nie jest zaznaczone (albo okno nie pozwala kopiować) - spróbuj look_at_screen."


@tool("clipboard", "Odczytaj albo ustaw schowek.", {"text": S("tekst do skopiowania; pomiń żeby odczytać")}, perm="screen", required=[])
def clipboard(ctx, text: str | None = None):
    import pyperclip
    if text is None:
        return pyperclip.paste()[:4000]
    pyperclip.copy(text)
    return "Skopiowano."


@tool("watch_together", "Tryb wspólnego oglądania (film/stream/gra): Jane co chwilę patrzy na ekran i czasem komentuje. on=false wyłącza.",
      {"on": B("włącz/wyłącz"), "what": S("co oglądacie (opcjonalnie)")}, perm="screen", required=["on"])
def watch_together(ctx, on: bool, what: str = ""):
    ctx.brain.eyes.set_watch(on, what)
    return "Tryb oglądania włączony - siadam obok." if on else "Tryb oglądania wyłączony."


@tool("look_at_camera", "Spójrz przez kamerę (swoje oczy) na toNy'ego / pokój i odpowiedz na pytanie (jak wyglądam, co trzymam, co widzisz).",
      {"question": S("o co chodzi")}, perm="screen", required=["question"])
async def look_at_camera(ctx, question: str):
    cam = ctx.brain.camera
    if not cam.running:
        if not cam.available:
            return "Brak obsługi kamery (OpenCV)."
        from ..config import config
        config.update({"camera": {"enabled": True}})
        cam.sync()
        for _ in range(30):
            if cam.frame is not None:
                break
            await asyncio.sleep(0.1)
    ctx.emit({"type": "action", "icon": "eye", "text": "Patrzę przez kamerę"})
    return await cam.describe(question)


@tool("camera", "Włącz albo wyłącz swoje oczy (kamerę). show=true pokazuje też podgląd w oknie.",
      {"on": B("włącz/wyłącz"), "show": B("pokaż podgląd")}, perm="screen", required=["on"])
def camera_onoff(ctx, on: bool, show: bool = False):
    from ..config import config
    config.update({"camera": {"enabled": bool(on)}})
    ctx.brain.camera.sync()
    if on and show:
        ctx.emit({"type": "ui", "action": "camera"})
    return "Kamera włączona - widzę cię." if on else "Kamera wyłączona."
