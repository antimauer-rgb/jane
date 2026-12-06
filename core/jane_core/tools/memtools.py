"""Pamięć - narzędzia dla Jane."""
from __future__ import annotations

import datetime as dt

from . import N, S, tool
from ..memory import memory


@tool("remember", "Zapamiętaj coś na długo (fakt, historia, preferencja, plan, osoba). Pisz pełnym zdaniem w 3 osobie.",
      {"content": S("co zapamiętać"), "kind": S("fact|story|preference|person|plan|event|joke|profile"),
       "importance": N("0-1, 1 = kluczowe na zawsze")}, perm="memory", required=["content"])
def remember(ctx, content: str, kind: str = "fact", importance: float = 0.6):
    mid = memory.add(content, kind=kind, importance=importance, source="jane")
    ctx.emit({"type": "memory", "op": "add", "content": content})
    return f"Zapamiętane (#{mid})."


@tool("recall", "Przeszukaj pamięć długoterminową i stare rozmowy.", {"query": S("czego szukasz")}, perm="memory")
def recall(ctx, query: str):
    mems = memory.search(query, limit=10)
    msgs = memory.search_messages(query, limit=8)
    out = [f"#{m['id']} ({dt.datetime.fromtimestamp(m['ts']):%d.%m.%Y}) {m['content']}" for m in mems]
    out += [f"[rozmowa {dt.datetime.fromtimestamp(m['ts']):%d.%m.%Y %H:%M}] {m['speaker'] or m['role']}: {m['content'][:200]}" for m in msgs]
    return "\n".join(out) or "Nic nie pamiętam na ten temat."


@tool("forget", "Usuń wspomnienie (po id z recall) - np. gdy toNy prosi żeby zapomnieć.", {"id": N("id wspomnienia")}, perm="owner")
def forget(ctx, id: float):
    memory.delete(int(id))
    return "Zapomniane."


@tool("update_memory", "Popraw istniejące wspomnienie (np. się zmieniło).", {"id": N("id"), "content": S("nowa treść")}, perm="memory")
def update_memory(ctx, id: float, content: str):
    memory.update(int(id), content=content)
    return "Zaktualizowane."
