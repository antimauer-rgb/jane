"""Komputer: aplikacje, okna, głośność, media, klawiatura/mysz, PowerShell, system."""
from __future__ import annotations

import difflib
import os
import re
import subprocess
import time
import webbrowser
from pathlib import Path

import psutil

from . import B, N, S, tool
from ..log import log

CREATE_NO_WINDOW = 0x08000000

ALIASES = {
    "przeglądarka": "__browser__", "przegladarka": "__browser__", "browser": "__browser__", "internet": "__browser__",
    "notatnik": "notepad", "notepad": "notepad", "kalkulator": "calc", "calculator": "calc",
    "eksplorator": "explorer", "explorer": "explorer", "pliki": "explorer", "mój komputer": "explorer",
    "menedżer zadań": "taskmgr", "menadżer zadań": "taskmgr", "task manager": "taskmgr",
    "ustawienia": "ms-settings:", "settings": "ms-settings:", "panel sterowania": "control",
    "cmd": "cmd", "terminal": "wt", "powershell": "powershell", "paint": "mspaint",
    "wycinanie": "ms-screenclip:", "snipping": "ms-screenclip:",
}

_index: dict[str, str] = {}
_index_t = 0.0


def _build_index() -> dict[str, str]:
    global _index, _index_t
    if _index and time.time() - _index_t < 600:
        return _index
    idx: dict[str, str] = {}
    roots = [
        Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "Microsoft/Windows/Start Menu/Programs",
        Path(os.environ.get("APPDATA", "")) / "Microsoft/Windows/Start Menu/Programs",
        Path.home() / "Desktop",
        Path(os.environ.get("PUBLIC", r"C:\Users\Public")) / "Desktop",
    ]
    for r in roots:
        if not r.exists():
            continue
        for p in r.rglob("*"):
            if p.suffix.lower() in (".lnk", ".url", ".appref-ms"):
                name = p.stem.lower()
                if any(x in name for x in ("uninstall", "odinstaluj", "readme", "help", "pomoc")):
                    continue
                idx.setdefault(name, str(p))
    # aplikacje ze Sklepu (UWP)
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command", "Get-StartApps | ForEach-Object { $_.Name + '|' + $_.AppID }"],
            capture_output=True, text=True, timeout=15, creationflags=CREATE_NO_WINDOW, encoding="utf-8", errors="ignore",
        ).stdout
        for line in out.splitlines():
            if "|" in line:
                n, aid = line.rsplit("|", 1)
                idx.setdefault(n.strip().lower(), "shell:AppsFolder\\" + aid.strip())
    except Exception as e:  # noqa: BLE001
        log.warning("Get-StartApps: %s", e)
    _index, _index_t = idx, time.time()
    return idx


def find_app(name: str) -> tuple[str | None, str]:
    q = name.lower().strip()
    if q in ALIASES:
        return ALIASES[q], q
    idx = _build_index()
    if q in idx:
        return idx[q], q
    # zawiera
    cands = [k for k in idx if q in k]
    if cands:
        k = min(cands, key=len)
        return idx[k], k
    m = difflib.get_close_matches(q, list(idx), n=1, cutoff=0.6)
    if m:
        return idx[m[0]], m[0]
    return None, ""


def _launch(target: str) -> None:
    if target == "__browser__":
        webbrowser.open("about:blank")
    elif target.startswith("shell:"):
        subprocess.Popen(["explorer.exe", target], creationflags=CREATE_NO_WINDOW)
    elif target.endswith(":") or "://" in target:
        os.startfile(target)  # type: ignore[attr-defined]
    elif os.path.exists(target):
        os.startfile(target)  # type: ignore[attr-defined]
    else:
        subprocess.Popen(target, shell=True, creationflags=CREATE_NO_WINDOW)


@tool("open_app", "Uruchom program/grę/aplikację po nazwie (np. Spotify, Discord, Chrome, Steam, notatnik).",
      {"name": S("nazwa programu")}, perm="apps")
def open_app(ctx, name: str):
    target, matched = find_app(name)
    if not target:
        # ostatnia szansa - może to komenda systemowa
        try:
            subprocess.Popen(name, shell=True, creationflags=CREATE_NO_WINDOW)
            return f"Nie znalazłam '{name}' w menu Start, spróbowałam uruchomić jako komendę."
        except Exception:
            idx = _build_index()
            sug = difflib.get_close_matches(name.lower(), list(idx), n=5, cutoff=0.3)
            return f"Nie znalazłam programu '{name}'. Podobne: {', '.join(sug) or 'brak'}"
    _launch(target)
    ctx.emit({"type": "action", "icon": "app", "text": f"Uruchamiam {matched or name}"})
    return f"Uruchomiono: {matched or name}"


@tool("list_installed_apps", "Lista zainstalowanych programów pasujących do frazy.", {"query": S("fraza, może być pusta")},
      perm="apps", required=[])
def list_installed_apps(ctx, query: str = ""):
    idx = _build_index()
    names = sorted(k for k in idx if query.lower() in k)
    return ", ".join(names[:80])


@tool("close_app", "Zamknij program (po nazwie procesu lub okna).", {"name": S("nazwa programu")}, perm="apps")
def close_app(ctx, name: str):
    q = name.lower().replace(".exe", "")
    killed = set()
    for p in psutil.process_iter(["name", "pid"]):
        n = (p.info["name"] or "").lower()
        if q in n and n not in ("python.exe", "jane.exe", "explorer.exe", "svchost.exe"):
            try:
                p.terminate()
                killed.add(p.info["name"])
            except Exception:
                pass
    if not killed:
        # spróbuj po tytule okna
        try:
            import win32con
            import win32gui

            def cb(h, _):
                t = win32gui.GetWindowText(h)
                if win32gui.IsWindowVisible(h) and q in t.lower():
                    win32gui.PostMessage(h, win32con.WM_CLOSE, 0, 0)
                    killed.add(t)
            win32gui.EnumWindows(cb, None)
        except Exception:
            pass
    return f"Zamknięto: {', '.join(killed)}" if killed else f"Nie znalazłam uruchomionego '{name}'."


@tool("list_windows", "Lista otwartych okien (tytuły).", {}, perm="apps")
def list_windows(ctx):
    import win32gui
    out = []

    def cb(h, _):
        t = win32gui.GetWindowText(h)
        if t and win32gui.IsWindowVisible(h):
            out.append(t)
    win32gui.EnumWindows(cb, None)
    return out[:40]


@tool("focus_window", "Przełącz na okno, którego tytuł zawiera frazę.", {"title": S("fragment tytułu")}, perm="apps")
def focus_window(ctx, title: str):
    import win32con
    import win32gui
    found = []

    def cb(h, _):
        if win32gui.IsWindowVisible(h) and title.lower() in win32gui.GetWindowText(h).lower():
            found.append(h)
    win32gui.EnumWindows(cb, None)
    if not found:
        return "Nie ma takiego okna."
    h = found[0]
    win32gui.ShowWindow(h, win32con.SW_RESTORE)
    try:
        import pyautogui
        pyautogui.press("alt")
        win32gui.SetForegroundWindow(h)
    except Exception:
        pass
    return f"Przełączono na: {win32gui.GetWindowText(h)}"


@tool("window_action", "Operacje na aktywnym oknie: minimize, maximize, close, minimize_all (pulpit).",
      {"action": S("minimize|maximize|close|minimize_all")}, perm="apps")
def window_action(ctx, action: str):
    import pyautogui
    m = {"minimize": ("win", "down"), "maximize": ("win", "up"), "close": ("alt", "f4"), "minimize_all": ("win", "d")}
    if action not in m:
        return "Nieznana akcja"
    pyautogui.hotkey(*m[action])
    return "OK"


@tool("open_url", "Otwórz adres strony w przeglądarce. Do wyszukiwania na YouTube użyj https://www.youtube.com/results?search_query=...",
      {"url": S("pełny URL")}, perm="apps")
def open_url(ctx, url: str):
    if not re.match(r"^[a-z]+://", url):
        url = "https://" + url
    webbrowser.open(url)
    ctx.emit({"type": "action", "icon": "web", "text": url})
    return "Otwarto."


# ---------- dźwięk / media ----------
def _volume_iface():
    from comtypes import CLSCTX_ALL
    from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume
    dev = AudioUtilities.GetSpeakers()
    try:
        return dev.EndpointVolume  # nowsze pycaw
    except AttributeError:
        from ctypes import POINTER, cast
        i = dev.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
        return cast(i, POINTER(IAudioEndpointVolume))


@tool("set_volume", "Ustaw głośność systemu 0-100 albo zmień względnie (delta, np. -10).",
      {"level": N("docelowa głośność 0-100"), "delta": N("zmiana względna")}, perm="media", required=[])
def set_volume(ctx, level: float | None = None, delta: float | None = None):
    import comtypes
    comtypes.CoInitialize()
    v = _volume_iface()
    cur = v.GetMasterVolumeLevelScalar() * 100
    new = level if level is not None else cur + (delta or 0)
    new = max(0, min(100, new))
    v.SetMasterVolumeLevelScalar(new / 100, None)
    if new > 0:
        v.SetMute(0, None)
    return f"Głośność: {int(new)}% (było {int(cur)}%)"


@tool("media", "Sterowanie multimediami: play_pause, next, previous, stop, mute.",
      {"action": S("play_pause|next|previous|stop|mute")}, perm="media")
def media(ctx, action: str):
    import pyautogui
    keys = {"play_pause": "playpause", "next": "nexttrack", "previous": "prevtrack", "stop": "stop", "mute": "volumemute"}
    if action not in keys:
        return "Nieznana akcja"
    pyautogui.press(keys[action])
    return "OK"


# ---------- klawiatura / mysz ----------
@tool("type_text", "Wpisz tekst w aktywne okno (jak klawiatura).", {"text": S("tekst"), "enter": B("naciśnij Enter na końcu")},
      perm="control", required=["text"])
def type_text(ctx, text: str, enter: bool = False):
    import pyautogui
    import pyperclip
    old = pyperclip.paste()
    pyperclip.copy(text)
    pyautogui.hotkey("ctrl", "v")
    time.sleep(0.15)
    if enter:
        pyautogui.press("enter")
    pyperclip.copy(old)
    return "Wpisano."


@tool("press_keys", "Naciśnij skrót klawiszowy, np. 'ctrl+s', 'alt+tab', 'win+e', 'enter', 'f5'.",
      {"keys": S("klawisze połączone +"), "times": N("ile razy")}, perm="control", required=["keys"])
def press_keys(ctx, keys: str, times: float = 1):
    import pyautogui
    parts = [k.strip().lower().replace("windows", "win") for k in keys.split("+")]
    for _ in range(int(times or 1)):
        pyautogui.hotkey(*parts)
        time.sleep(0.05)
    return "OK"


@tool("mouse", "Mysz: click/double_click/right_click/move/scroll w punkcie (x,y) ekranu albo scroll (amount).",
      {"action": S("click|double_click|right_click|move|scroll"), "x": N("x"), "y": N("y"), "amount": N("scroll, + w górę")},
      perm="control", required=["action"])
def mouse(ctx, action: str, x: float | None = None, y: float | None = None, amount: float = 0):
    import pyautogui
    pos = (int(x), int(y)) if x is not None and y is not None else None
    if action == "move" and pos:
        pyautogui.moveTo(*pos, duration=0.2)
    elif action == "click":
        pyautogui.click(*(pos or ()))
    elif action == "double_click":
        pyautogui.doubleClick(*(pos or ()))
    elif action == "right_click":
        pyautogui.rightClick(*(pos or ()))
    elif action == "scroll":
        pyautogui.scroll(int(amount or -5) * 100)
    return "OK"


# ---------- system ----------
@tool("system_power", "Zablokuj, uśpij, wyloguj, uruchom ponownie lub wyłącz komputer (z opóźnieniem w sekundach). cancel = anuluj wyłączenie.",
      {"action": S("lock|sleep|logout|restart|shutdown|cancel"), "delay_s": N("opóźnienie")}, perm="system", required=["action"])
def system_power(ctx, action: str, delay_s: float = 30):
    d = str(int(delay_s or 0))
    cmds = {
        "lock": "rundll32.exe user32.dll,LockWorkStation",
        "sleep": "rundll32.exe powrprof.dll,SetSuspendState 0,1,0",
        "logout": "shutdown /l",
        "restart": f"shutdown /r /t {d}",
        "shutdown": f"shutdown /s /t {d}",
        "cancel": "shutdown /a",
    }
    if action not in cmds:
        return "Nieznana akcja"
    subprocess.Popen(cmds[action], shell=True, creationflags=CREATE_NO_WINDOW)
    return f"Wykonano: {action}"


@tool("run_powershell", "Wykonaj polecenie PowerShell na komputerze i zwróć wynik. Potężne - używaj rozważnie.",
      {"command": S("polecenie"), "timeout_s": N("limit czasu")}, perm="shell", required=["command"])
def run_powershell(ctx, command: str, timeout_s: float = 30):
    from ..config import config
    if not config.get("brain.allow_shell", True):
        return "PowerShell jest wyłączony w ustawieniach."
    ctx.emit({"type": "action", "icon": "shell", "text": command[:120]})
    r = subprocess.run(["powershell", "-NoProfile", "-Command", command], capture_output=True, text=True,
                       timeout=timeout_s, creationflags=CREATE_NO_WINDOW, encoding="utf-8", errors="replace")
    out = (r.stdout or "") + (("\nSTDERR: " + r.stderr) if r.stderr.strip() else "")
    return out.strip()[:4000] or f"(brak wyjścia, kod {r.returncode})"


@tool("system_status", "Stan komputera: CPU, RAM, bateria, dysk, czas działania, najbardziej obciążające procesy.", {}, perm="info")
def system_status(ctx):
    vm = psutil.virtual_memory()
    du = psutil.disk_usage("C:\\")
    procs = sorted(psutil.process_iter(["name", "memory_info"]), key=lambda p: -(p.info["memory_info"].rss if p.info["memory_info"] else 0))[:5]
    bat = psutil.sensors_battery()
    return {
        "cpu_percent": psutil.cpu_percent(interval=0.5), "ram_percent": vm.percent,
        "ram_used_gb": round(vm.used / 1e9, 1), "disk_c_free_gb": round(du.free / 1e9, 1),
        "uptime_h": round((time.time() - psutil.boot_time()) / 3600, 1),
        "battery": bat.percent if bat else None,
        "top_ram": [f"{p.info['name']} {p.info['memory_info'].rss // 1_000_000}MB" for p in procs],
    }
