"""Pliki."""
from __future__ import annotations

import os
from pathlib import Path

from . import N, S, tool


def _p(path: str) -> Path:
    path = os.path.expandvars(os.path.expanduser(path.strip().strip('"')))
    aliases = {"pulpit": "~/Desktop", "desktop": "~/Desktop", "dokumenty": "~/Documents", "pobrane": "~/Downloads",
               "downloads": "~/Downloads", "obrazy": "~/Pictures", "muzyka": "~/Music", "wideo": "~/Videos"}
    if path.lower() in aliases:
        path = os.path.expanduser(aliases[path.lower()])
    return Path(path)


@tool("list_dir", "Pokaż zawartość folderu (aliasy: pulpit, dokumenty, pobrane, obrazy, muzyka, wideo).", {"path": S("ścieżka")}, perm="files")
def list_dir(ctx, path: str):
    p = _p(path)
    items = sorted(p.iterdir(), key=lambda x: (not x.is_dir(), -x.stat().st_mtime))[:100]
    return "\n".join(("[DIR] " if i.is_dir() else "") + i.name for i in items)


@tool("find_files", "Znajdź pliki po nazwie (wzorzec glob np. *.pdf, *faktura*) w folderze.",
      {"pattern": S("wzorzec"), "folder": S("gdzie szukać, domyślnie katalog domowy")}, perm="files", required=["pattern"])
def find_files(ctx, pattern: str, folder: str = "~"):
    root = _p(folder)
    out = []
    for p in root.rglob(pattern if any(c in pattern for c in "*?") else f"*{pattern}*"):
        if any(part.startswith(".") or part in ("AppData", "node_modules") for part in p.parts):
            continue
        out.append(str(p))
        if len(out) >= 40:
            break
    return "\n".join(out) or "Nic nie znalazłam."


@tool("read_file", "Przeczytaj plik tekstowy.", {"path": S("ścieżka"), "max_chars": N("limit")}, perm="files", required=["path"])
def read_file(ctx, path: str, max_chars: float = 6000):
    return _p(path).read_text(encoding="utf-8", errors="replace")[: int(max_chars)]


@tool("write_file", "Zapisz plik tekstowy (nadpisuje albo dopisuje).", {"path": S("ścieżka"), "content": S("treść"),
      "append": {"type": "boolean"}}, perm="files", required=["path", "content"])
def write_file(ctx, path: str, content: str, append: bool = False):
    p = _p(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p, "a" if append else "w", encoding="utf-8") as f:
        f.write(content)
    return f"Zapisano {p}"


@tool("open_path", "Otwórz plik lub folder domyślnym programem.", {"path": S("ścieżka")}, perm="files")
def open_path(ctx, path: str):
    os.startfile(str(_p(path)))  # type: ignore[attr-defined]
    return "Otwarto."
