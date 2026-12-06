"""Samorozwój: Jane pisze sobie nowe umiejętności w Pythonie (data/skills/*.py), ładowane na gorąco.

Format pliku umiejętności:

    NAME = "nazwa_snake_case"
    DESCRIPTION = "co robi"
    PARAMS = {"miasto": {"type": "string", "description": "..."}}
    PERM = "info"
    def run(ctx, **kwargs) -> str: ...
"""
from __future__ import annotations

import ast
import importlib.util
import re

from . import REGISTRY, S, Tool, tool
from ..log import log
from ..paths import SKILLS_DIR

ALLOWED_PERMS = {"info", "apps", "media", "control", "screen", "files", "email", "memory", "reminders", "system", "shell"}


def load_skill_file(path) -> str | None:
    try:
        spec = importlib.util.spec_from_file_location(f"jane_skill_{path.stem}", path)
        mod = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
        spec.loader.exec_module(mod)  # type: ignore[union-attr]
        name = re.sub(r"\W", "_", getattr(mod, "NAME", path.stem))
        perm = getattr(mod, "PERM", "shell")
        params = getattr(mod, "PARAMS", {})
        REGISTRY[name] = Tool(name, "[umiejętność Jane] " + getattr(mod, "DESCRIPTION", ""),
                              {"properties": params, "required": list(getattr(mod, "REQUIRED", params.keys()))},
                              perm if perm in ALLOWED_PERMS else "shell", mod.run, source=str(path))
        return name
    except Exception as e:  # noqa: BLE001
        log.error("Skill %s nie załadował się: %s", path.name, e)
        return None


def load_all() -> list[str]:
    out = []
    for p in sorted(SKILLS_DIR.glob("*.py")):
        n = load_skill_file(p)
        if n:
            out.append(n)
    return out


def skill_names() -> list[str]:
    return [t.name for t in REGISTRY.values() if t.source != "builtin"]


@tool("create_skill", "Stwórz sobie nową umiejętność (narzędzie) w Pythonie, gdy czegoś nie umiesz. Kod musi definiować "
      "NAME, DESCRIPTION, PARAMS (JSON schema properties), PERM (info/apps/media/control/screen/files/email/system/shell) "
      "oraz funkcję run(ctx, **kwargs) zwracającą str. Możesz importować biblioteki standardowe, httpx, psutil, pyautogui.",
      {"code": S("pełny kod modułu Python")}, perm="owner")
def create_skill(ctx, code: str):
    try:
        tree = ast.parse(code)
    except SyntaxError as e:
        return f"Błąd składni: {e}"
    names = {t.id for n in tree.body if isinstance(n, ast.Assign) for t in n.targets if isinstance(t, ast.Name)}
    funcs = {n.name for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
    if not {"NAME", "DESCRIPTION"} <= names or "run" not in funcs:
        return "Brakuje NAME / DESCRIPTION / run()."
    m = re.search(r"NAME\s*=\s*['\"]([\w]+)['\"]", code)
    if not m:
        return "NAME musi być prostym napisem."
    name = m.group(1)
    if name in REGISTRY and REGISTRY[name].source == "builtin":
        return "Ta nazwa jest zajęta przez wbudowane narzędzie."
    path = SKILLS_DIR / f"{name}.py"
    path.write_text(code, encoding="utf-8")
    loaded = load_skill_file(path)
    if not loaded:
        path.rename(path.with_suffix(".broken"))
        return "Nie udało się załadować - sprawdź kod."
    ctx.emit({"type": "action", "icon": "skill", "text": f"Nowa umiejętność: {name}"})
    ctx.emit({"type": "skills_changed"})
    return f"Umiejętność '{name}' gotowa i dostępna od teraz."


@tool("list_skills", "Lista twoich własnych umiejętności.", {}, perm="info")
def list_skills(ctx):
    return [{"name": t.name, "description": t.description, "file": t.source} for t in REGISTRY.values() if t.source != "builtin"]


@tool("delete_skill", "Usuń własną umiejętność.", {"name": S("nazwa")}, perm="owner")
def delete_skill(ctx, name: str):
    t = REGISTRY.get(name)
    if not t or t.source == "builtin":
        return "Nie ma takiej umiejętności."
    from pathlib import Path
    Path(t.source).unlink(missing_ok=True)
    del REGISTRY[name]
    ctx.emit({"type": "skills_changed"})
    return "Usunięte."
