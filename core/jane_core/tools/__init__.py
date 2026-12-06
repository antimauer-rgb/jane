"""Rejestr narzędzi Jane. Każde narzędzie ma tag uprawnień (perm)."""
from __future__ import annotations

import asyncio
import inspect
from dataclasses import dataclass, field
from typing import Any, Callable

# tagi uprawnień, które owner może nadawać innym osobom
PERMS = {
    "info": "Pytania, pogoda, wyszukiwanie, mapa (bezpieczne)",
    "apps": "Odpalanie i zamykanie programów, otwieranie stron",
    "media": "Muzyka, głośność, sterowanie odtwarzaniem",
    "control": "Klawiatura i mysz",
    "screen": "Patrzenie na ekran",
    "files": "Pliki",
    "email": "Poczta",
    "memory": "Pamięć Jane",
    "reminders": "Przypomnienia",
    "system": "Blokada, uśpienie, wyłączenie komputera",
    "shell": "Wykonywanie poleceń PowerShell",
    "owner": "Tylko właściciel",
}
SAFE_FOR_STRANGERS = {"info"}


@dataclass
class Tool:
    name: str
    description: str
    params: dict
    perm: str
    fn: Callable
    source: str = "builtin"

    def schema(self) -> dict:
        return {"type": "function", "function": {
            "name": self.name, "description": self.description,
            "parameters": {"type": "object", "properties": self.params.get("properties", self.params),
                           "required": self.params.get("required", [])},
        }}


@dataclass
class Ctx:
    brain: Any
    person: dict | None
    is_owner: bool
    extra: dict = field(default_factory=dict)

    def emit(self, msg: dict) -> None:
        self.brain.emit(msg)


REGISTRY: dict[str, Tool] = {}


def tool(name: str, description: str, params: dict | None = None, perm: str = "info", required: list | None = None):
    def deco(fn):
        p = {"properties": params or {}, "required": required if required is not None else list((params or {}).keys())}
        REGISTRY[name] = Tool(name, description, p, perm, fn)
        return fn
    return deco


def S(desc: str, **kw) -> dict:
    return {"type": "string", "description": desc, **kw}


def N(desc: str, **kw) -> dict:
    return {"type": "number", "description": desc, **kw}


def B(desc: str) -> dict:
    return {"type": "boolean", "description": desc}


async def run_tool(t: Tool, ctx: Ctx, args: dict) -> str:
    try:
        if inspect.iscoroutinefunction(t.fn):
            res = await t.fn(ctx, **args)
        else:
            res = await asyncio.to_thread(t.fn, ctx, **args)
    except TypeError as e:
        return f"BŁĄD argumentów: {e}"
    except Exception as e:  # noqa: BLE001
        return f"BŁĄD: {type(e).__name__}: {e}"
    if res is None:
        return "OK"
    s = res if isinstance(res, str) else __import__("json").dumps(res, ensure_ascii=False, default=str)
    return s[:6000]


def load_builtin() -> None:
    from . import system, web, screen, files, memtools, people, skills, mail, misc  # noqa: F401
