"""Ludzie, głosy i uprawnienia."""
from __future__ import annotations

from . import PERMS, N, S, B, tool
from ..config import config
from ..memory import memory
from ..voiceid import voiceid


@tool("register_person", "Zapamiętaj głos i imię osoby, która właśnie się przedstawiła (nieznany głos).",
      {"name": S("imię osoby")}, perm="info")
def register_person(ctx, name: str):
    owner = config.get("owner_name", "toNy")
    name = name.strip().capitalize() if name.islower() else name.strip()
    if name.lower() == owner.lower() and not ctx.is_owner:
        return f"ODMOWA: ten głos nie jest głosem {owner}a. Nie można się pod niego podszyć."
    existing = memory.person(name)
    if existing and not ctx.is_owner and ctx.person and ctx.person["id"] != existing["id"]:
        return f"Osoba {name} już istnieje z innym głosem - zmianę może zatwierdzić tylko {owner}."
    emb = voiceid.last_unknown
    p = existing or memory.upsert_person(name, role="guest", permissions=[])
    if emb is not None:
        memory.add_voice_sample(p["id"], emb)
        voiceid.last_unknown = None
        ctx.emit({"type": "people_changed"})
        return f"Zapamiętałam głos: {name}. Uprawnienia: brak (nadaje je {owner})."
    ctx.emit({"type": "people_changed"})
    return f"Zapisałam osobę {name}, ale nie mam próbki głosu - niech powie coś dłuższego."


@tool("list_people", "Lista znanych osób i ich uprawnień.", {}, perm="owner")
def list_people(ctx):
    return [{"name": p["name"], "role": p["role"], "permissions": p["permissions"], "voice_samples": p["voice_samples"]}
            for p in memory.people()]


@tool("set_permissions", "Nadaj/zmień uprawnienia osoby. Dostępne: " + ", ".join(f"{k} ({v})" for k, v in PERMS.items() if k != "owner"),
      {"name": S("imię"), "permissions": {"type": "array", "items": {"type": "string"}, "description": "lista tagów"},
       "mode": S("set|add|remove")}, perm="owner", required=["name", "permissions"])
def set_permissions(ctx, name: str, permissions: list, mode: str = "set"):
    p = memory.person(name)
    if not p:
        return f"Nie znam osoby {name}."
    if p["role"] == "owner":
        return "Właściciel ma wszystko."
    perms = [x for x in permissions if x in PERMS and x != "owner"]
    cur = set(p["permissions"])
    new = set(perms) if mode == "set" else (cur | set(perms) if mode == "add" else cur - set(perms))
    memory.upsert_person(p["name"], role="guest", permissions=sorted(new))
    ctx.emit({"type": "people_changed"})
    return f"{p['name']}: {', '.join(sorted(new)) or 'brak uprawnień'}"


@tool("remove_person", "Usuń osobę (i jej głos) z pamięci Jane.", {"name": S("imię")}, perm="owner")
def remove_person(ctx, name: str):
    p = memory.person(name)
    if not p or p["role"] == "owner":
        return "Nie można."
    memory.delete_person(p["id"])
    ctx.emit({"type": "people_changed"})
    return f"Usunięto {p['name']}."


@tool("rename_person", "Zmień imię osoby.", {"name": S("obecne imię"), "new_name": S("nowe imię")}, perm="owner")
def rename_person(ctx, name: str, new_name: str):
    p = memory.person(name)
    if not p:
        return "Nie znam."
    memory.rename_person(p["id"], new_name)
    ctx.emit({"type": "people_changed"})
    return "OK"


@tool("approve_pending", "Zatwierdź albo odrzuć oczekującą prośbę innej osoby (tylko gdy toNy się zgodził/odmówił).",
      {"approve": B("zgoda?"), "remember_permission": B("czy na stałe nadać tej osobie to uprawnienie")}, perm="owner",
      required=["approve"])
async def approve_pending(ctx, approve: bool, remember_permission: bool = False):
    return await ctx.brain.resolve_pending(approve, remember_permission)
