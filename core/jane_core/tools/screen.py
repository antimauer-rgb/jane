"""Oczy Jane: zrzuty ekranu, zaznaczony tekst, tryb wspólnego oglądania."""
from __future__ import annotations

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
