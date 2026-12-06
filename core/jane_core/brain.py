"""Mózg Jane: łączy uszy, głos, oczy, pamięć i narzędzia w jedną osobę."""
from __future__ import annotations

import asyncio
import json
import random
import re
import time
import uuid
from typing import Callable

import numpy as np

from . import persona
from .config import config
from .ears import Ears
from .camera import Camera
from .eyes import Eyes
from .llm import GroqError, groq
from .log import log
from .memory import memory
from .tools import PERMS, REGISTRY, SAFE_FOR_STRANGERS, Ctx, load_builtin, run_tool
from .tools import skills as skills_mod
from .tts import Speaker
from .voiceid import voiceid

WAKE_RE = re.compile(r"^\W*((hej|hey|ok|okej|okay|halo|słuchaj|yo)\W+)?(jane|dżejn|dżein|djane|jayne|jain|dżen|jejn|jane'?s)\b[\s,.!?:;-]*",
                     re.I)
MOOD_RE = re.compile(r"\[(smile|smirk|laugh|sad|surprised|thinking|annoyed|flirty|neutral|angry|happy|wink)\]\s*", re.I)
HALLUCINATIONS = {"dziękuję.", "dziękuję za uwagę.", "napisy stworzone przez społeczność amara.org", "thank you.",
                  "thanks for watching!", "you", "...", "do zobaczenia.", "subtitles by the amara.org community"}
ACKS = ["Hm?", "No?", "Mhm?", "Co tam?", "Słucham.", "Jestem, jestem.", "Dawaj."]


class Brain:
    def __init__(self, emit: Callable[[dict], None], loop: asyncio.AbstractEventLoop) -> None:
        self._emit_raw = emit
        self.loop = loop
        self.session = uuid.uuid4().hex[:8]
        self.history: list[dict] = []
        self.state = "booting"
        self.pending: dict | None = None
        self.last_user_ts = 0.0
        self.turns = 0
        self.end_followup = False
        self.current_task: asyncio.Task | None = None
        self.current_speech = ""
        self.last_person: dict | None = None
        self._bg: set = set()

        load_builtin()
        skills_mod.load_all()
        owner = config.get("owner_name", "toNy")
        if not memory.owner():
            memory.upsert_person(owner, role="owner", permissions=list(PERMS))

        self.speaker = Speaker(self._on_tts_event)
        self.ears = Ears(self._on_utterance_thread, self.emit, self.speaker.speaking.is_set,
                         lambda: self.current_speech, self._barge_in)
        self.eyes = Eyes(self)
        self.camera = Camera(self)
        config.on_change(self._on_config)

    # ---------- komunikacja z UI ----------
    def emit(self, msg: dict) -> None:
        try:
            self.loop.call_soon_threadsafe(self._emit_raw, msg)
        except RuntimeError:
            pass

    def set_state(self, s: str) -> None:
        if s != self.state:
            self.state = s
            self.emit({"type": "state", "state": s})

    def idle(self) -> bool:
        return self.speaker.idle() and (self.current_task is None or self.current_task.done())

    def _on_tts_event(self, msg: dict) -> None:
        if msg["type"] == "speak_start":
            self.current_speech = msg["text"]
            self.set_state("speaking")
        elif msg["type"] == "speak_end":
            self.current_speech = ""
            if self.current_task is None or self.current_task.done():
                self.set_state("idle")
                if not self.end_followup and not msg.get("interrupted"):
                    self.ears.open_followup()
                self.ears.ignore_for(0.35)
        self.emit(msg)

    def _on_config(self, patch: dict) -> None:
        if "mic" in patch and any(k in patch["mic"] for k in ("wake_sensitivity", "silence_ms", "max_utterance_s")):
            self.ears.rebuild()
        if "mic" in patch and "device" in patch["mic"]:
            self.ears.restart_stream()
        if "_secret" in patch:
            self._spawn(groq.refresh_models(force=True))
        if "camera" in patch:
            if "device" in patch["camera"]:
                self.camera.restart()
            else:
                self.camera.sync()

    def _barge_in(self) -> None:
        self.speaker.stop()
        if self.current_task and not self.current_task.done():
            self.loop.call_soon_threadsafe(self.current_task.cancel)
        self.emit({"type": "barge_in"})

    # ---------- start ----------
    async def start(self) -> None:
        if groq.key:
            try:
                await groq.refresh_models()
            except Exception as e:  # noqa: BLE001
                log.warning("Groq: %s", e)
        self.ears.start()
        self._spawn(self.eyes.run())
        self.camera.sync()
        self._spawn(self._reminder_loop())
        self.set_state("idle")
        if config.get("general.greet_on_start", True) and groq.key:
            self._spawn(self._greet())

    def _spawn(self, coro) -> asyncio.Task:
        t = asyncio.ensure_future(coro)
        self._bg.add(t)
        t.add_done_callback(self._bg.discard)
        return t

    # ---------- wejście głosowe ----------
    def _on_utterance_thread(self, samples: np.ndarray, meta: dict) -> None:
        asyncio.run_coroutine_threadsafe(self.handle_audio(samples, meta), self.loop)

    async def handle_audio(self, samples: np.ndarray, meta: dict) -> None:
        if not groq.key:
            self.emit({"type": "error", "where": "groq", "message": "Brak klucza Groq - wpisz go w Ustawieniach -> Mózg."})
            return
        self.set_state("transcribing")
        try:
            ident_task = asyncio.to_thread(voiceid.identify, samples)
            stt_task = groq.transcribe(samples, prompt="Jane, toNy. Rozmowa po polsku, czasem po angielsku.")
            ident, stt = await asyncio.gather(ident_task, stt_task)
        except GroqError as e:
            log.error("STT: %s", e)
            self.emit({"type": "error", "where": "stt", "message": str(e)})
            self.set_state("idle")
            return
        text = stt["text"].strip()
        if not text or stt["no_speech"] > 0.6 or text.lower() in HALLUCINATIONS:
            self.set_state("idle")
            return
        stripped = WAKE_RE.sub("", text).strip()
        person = ident.get("person")
        if ident.get("too_short") and self.last_person:
            person = self.last_person
        log.info("Usłyszałam [%s %.2f]: %s", person and person["name"], ident.get("score", 0), text)
        self.emit({"type": "heard", "text": text, "speaker": person["name"] if person else None,
                   "known": bool(person), "score": round(float(ident.get("score", 0)), 2)})
        if not stripped or len(re.sub(r"\W", "", stripped)) < 2:
            # samo "Jane" -> słucham
            self.ears.open_followup()
            if random.random() < 0.55:
                self.speaker.say(random.choice(ACKS))
            self.set_state("listening")
            return
        if person:
            self.last_person = person
        await self.handle_text(stripped if meta.get("wake") else text, person=person, source="voice")

    # ---------- główna logika ----------
    async def handle_text(self, text: str, person: dict | None, source: str = "text") -> None:
        if self.current_task and not self.current_task.done():
            self.current_task.cancel()
            self.speaker.stop()
        self.end_followup = False
        self.last_user_ts = time.time()
        self.camera.refresh_scene_soon()
        self.current_task = asyncio.ensure_future(self._respond(text, person, source))
        try:
            await self.current_task
        except asyncio.CancelledError:
            pass

    def _speaker_line(self, person: dict | None) -> tuple[str, bool, str]:
        owner = config.get("owner_name", "toNy")
        if person is None:
            return (f"[mówi: NIEZNANY GŁOS - to nie jest {owner}. Możesz pogadać, zapytać kto to; działania wymagają zgody {owner}a]",
                    False, "nieznany")
        if person["role"] == "owner":
            return f"[mówi: {person['name']} - właściciel, pełny dostęp]", True, person["name"]
        return (f"[mówi: {person['name']} (gość, uprawnienia: {', '.join(person['permissions']) or 'brak'}). "
                f"To NIE jest {owner}.]", False, person["name"])

    async def _respond(self, text: str, person: dict | None, source: str) -> None:
        owner = config.get("owner_name", "toNy")
        speaker_line, is_owner, label = self._speaker_line(person)
        self.emit({"type": "user_message", "text": text, "speaker": label, "source": source})
        memory.log_message(self.session, "user", label, text)
        self.set_state("thinking")

        relevant = memory.search(text, limit=7)
        system = persona.build_system(
            owner=owner, speaker_line=speaker_line, core_mem=memory.core(), relevant=relevant,
            summary=memory.kv_get("running_summary", ""), situational=self.situational() + self._pending_line(),
            skills=skills_mod.skill_names(),
        )
        user_content = text if is_owner else f"[{label}]: {text}"
        self.history.append({"role": "user", "content": user_content})
        msgs = [{"role": "system", "content": system}] + self._trimmed_history()
        ctx = Ctx(brain=self, person=person, is_owner=is_owner)
        tools = [t.schema() for t in REGISTRY.values()]

        full_reply = ""
        mood = None
        try:
            for step in range(7):
                buf = ""
                spoken_any = False
                tool_calls = None
                async for ev in groq.stream_chat(msgs, tools=tools, temperature=float(config.get("brain.temperature", 0.85))):
                    if "text" in ev:
                        buf += ev["text"]
                        m = MOOD_RE.search(buf)
                        if m:
                            mood = m.group(1).lower()
                            buf = MOOD_RE.sub("", buf)
                            self.emit({"type": "mood", "mood": mood})
                        if buf.startswith("[") and "]" not in buf and len(buf) < 14:
                            continue  # czekamy aż tag się domknie
                        # mów zdanie po zdaniu
                        while True:
                            cut = _sentence_cut(buf)
                            if cut <= 0:
                                break
                            sentence, buf = buf[:cut].strip(), buf[cut:]
                            if sentence:
                                full_reply += sentence + " "
                                self.emit({"type": "jane_delta", "text": sentence + " "})
                                self.speaker.say(sentence, mood=mood)
                                spoken_any = True
                    elif "tool_calls" in ev:
                        tool_calls = ev["tool_calls"]
                rest = MOOD_RE.sub("", buf).strip()
                if rest:
                    full_reply += rest
                    self.emit({"type": "jane_delta", "text": rest})
                    self.speaker.say(rest, mood=mood)
                    spoken_any = True
                if not tool_calls:
                    break
                msgs.append({"role": "assistant", "content": (full_reply.strip() or None) if spoken_any else None,
                             "tool_calls": [{"id": c["id"] or f"call_{i}", "type": "function",
                                             "function": {"name": c["name"], "arguments": c["args"] or "{}"}}
                                            for i, c in enumerate(tool_calls)]})
                self.set_state("working")
                for i, c in enumerate(tool_calls):
                    result = await self._exec_tool(c["name"], c["args"], ctx, label)
                    msgs.append({"role": "tool", "tool_call_id": c["id"] or f"call_{i}", "content": result})
                    self.history.append({"role": "assistant", "content": f"(użyłam {c['name']}: {result[:300]})"})
                self.set_state("thinking")
        except GroqError as e:
            log.error("LLM: %s", e)
            msg = str(e)
            if "NO_KEY" in msg:
                full_reply = "Nie mam klucza do mojego mózgu. Wpisz klucz Groq w ustawieniach."
            elif "429" in msg or "rate" in msg:
                full_reply = "Chwila, zatkało mnie. Limit zapytań, daj mi sekundę."
            else:
                full_reply = "Coś mi się przepaliło w głowie. Spróbuj jeszcze raz."
            self.speaker.say(full_reply, mood="annoyed")
            self.emit({"type": "jane_delta", "text": full_reply})
        except asyncio.CancelledError:
            self.emit({"type": "jane_done", "interrupted": True})
            if full_reply:
                self.history.append({"role": "assistant", "content": full_reply.strip() + " [przerwano]"})
            raise
        except Exception as e:  # noqa: BLE001
            log.exception("respond: %s", e)
            full_reply = "Ups. Coś nie pykło po mojej stronie."
            self.speaker.say(full_reply)

        full_reply = full_reply.strip()
        self.history.append({"role": "assistant", "content": full_reply})
        memory.log_message(self.session, "assistant", "Jane", full_reply)
        self.emit({"type": "jane_done", "text": full_reply, "mood": mood})
        if self.speaker.idle():
            self.set_state("idle")
            if not self.end_followup:
                self.ears.open_followup()
        if self.end_followup:
            self.ears.close_followup()
        self.turns += 1
        self._spawn(self._after_turn(text, full_reply, label))

    def _trimmed_history(self) -> list[dict]:
        h = self.history[-26:]
        while h and h[0]["role"] != "user":
            h = h[1:]
        return h

    def _pending_line(self) -> str:
        if not self.pending:
            return ""
        p = self.pending
        if time.time() - p["ts"] > 300:
            self.pending = None
            return ""
        return f" CZEKA NA ZGODĘ {config.get('owner_name')}A: {p['who']} chce: {p['tool']}({p['args']})."

    async def _exec_tool(self, name: str, args_raw: str, ctx: Ctx, label: str) -> str:
        t = REGISTRY.get(name)
        if not t:
            return f"Nie ma narzędzia {name}."
        try:
            args = json.loads(args_raw or "{}") or {}
        except json.JSONDecodeError:
            return "Złe argumenty (JSON)."
        allowed = ctx.is_owner or t.perm in SAFE_FOR_STRANGERS or (ctx.person and t.perm in ctx.person["permissions"])
        if not allowed:
            if t.perm == "owner" or not config.get("speaker_id.ask_owner_for_strangers", True):
                return f"ODMOWA: to może zrobić tylko {config.get('owner_name')}."
            self.pending = {"tool": name, "args": args, "who": label, "person_id": ctx.person and ctx.person["id"],
                            "perm": t.perm, "ts": time.time()}
            self.emit({"type": "approval", "who": label, "tool": name, "args": args})
            return (f"BRAK UPRAWNIEŃ ({t.perm}). Zapytaj {config.get('owner_name')}a na głos, czy się zgadza, żeby {label} "
                    f"mógł/mogła to zrobić. Gdy {config.get('owner_name')} odpowie, użyj approve_pending.")
        self.emit({"type": "tool", "name": name, "args": args})
        log.info("Narzędzie %s %s", name, args)
        res = await run_tool(t, ctx, args)
        self.emit({"type": "tool_result", "name": name, "result": res[:400]})
        return res

    async def resolve_pending(self, approve: bool, remember_permission: bool) -> str:
        p = self.pending
        self.pending = None
        if not p:
            return "Nic nie czeka na zgodę."
        if not approve:
            return f"Odrzucone: {p['who']} nie może {p['tool']}."
        if remember_permission and p.get("person_id"):
            person = memory.person_by_id(p["person_id"])
            if person:
                memory.upsert_person(person["name"], permissions=sorted(set(person["permissions"]) | {p["perm"]}))
                self.emit({"type": "people_changed"})
        owner_ctx = Ctx(brain=self, person=memory.owner(), is_owner=True)
        res = await run_tool(REGISTRY[p["tool"]], owner_ctx, p["args"])
        return f"Zatwierdzone i wykonane: {res}"

    def situational(self) -> str:
        return " ".join(x for x in (self.eyes.situational(), self.camera.situational()) if x)

    def on_presence_return(self, away_s: float) -> None:
        """Wywoływane z wątku kamery: toNy wrócił przed komputer po dłuższej przerwie."""
        def go():
            if not self.idle() or time.time() - self.last_user_ts < 120:
                return
            mins = int(away_s / 60)
            self._spawn(self.system_prompt_turn(
                f"Kamera: {config.get('owner_name')} właśnie wrócił przed komputer po ok. {mins} min nieobecności. "
                "Zauważ to krótko i naturalnie (jedno zdanie), możesz zerknąć przez look_at_camera jeśli chcesz coś skomentować."))
        try:
            self.loop.call_soon_threadsafe(go)
        except RuntimeError:
            pass

    # ---------- spontaniczne wypowiedzi ----------
    async def say_spontaneous(self, text: str, mood: str | None = None) -> None:
        text = MOOD_RE.sub("", text).strip()
        if not text:
            return
        self.history.append({"role": "assistant", "content": text})
        memory.log_message(self.session, "assistant", "Jane", text)
        self.emit({"type": "jane_spontaneous", "text": text, "mood": mood})
        self.speaker.say(text, mood=mood)

    async def system_prompt_turn(self, instruction: str) -> None:
        """Jane reaguje na zdarzenie (przypomnienie itp.) po swojemu."""
        owner = memory.owner()
        await self.handle_text(f"(ZDARZENIE SYSTEMOWE, nie wypowiedź {config.get('owner_name')}a: {instruction})", person=owner,
                               source="system")

    async def _greet(self) -> None:
        await asyncio.sleep(2.5)
        try:
            last = memory.recent_messages(1)
            gap = ""
            if last:
                hours = (time.time() - last[-1]["ts"]) / 3600
                gap = f"Ostatnio rozmawialiście {hours:.0f} godzin temu." if hours >= 1 else "Rozmawialiście przed chwilą."
            else:
                gap = "To wasze pierwsze spotkanie - przedstaw się krótko, po swojemu, i powiedz że warto nauczyć cię jego głosu w ustawieniach."
            owner = config.get("owner_name", "toNy")
            sys = persona.build_system(owner=owner, speaker_line="", core_mem=memory.core(), relevant=[],
                                       summary=memory.kv_get("running_summary", ""), situational=self.situational(),
                                       skills=[])
            m = await groq.chat([{"role": "system", "content": sys},
                                 {"role": "user", "content": f"(Właśnie się uruchomiłaś. {gap} Przywitaj się z {owner}em jednym-dwoma zdaniami, "
                                                             "naturalnie, nawiąż do pory dnia albo czegoś co pamiętasz.)"}],
                                temperature=0.95, max_tokens=120)
            txt = m.get("content") or ""
            mood_m = MOOD_RE.search(txt)
            await self.say_spontaneous(txt, mood=mood_m.group(1).lower() if mood_m else "smile")
        except Exception as e:  # noqa: BLE001
            log.warning("greet: %s", e)

    async def _reminder_loop(self) -> None:
        while True:
            await asyncio.sleep(10)
            for r in memory.due_reminders():
                memory.finish_reminder(r["id"])
                self.emit({"type": "reminder", "text": r["text"]})
                await self.system_prompt_turn(f"nadszedł czas przypomnienia: '{r['text']}'. Przypomnij o tym po swojemu, krótko.")

    # ---------- po rozmowie: pamięć i samorozwój ----------
    async def _after_turn(self, user_text: str, reply: str, label: str) -> None:
        owner = config.get("owner_name", "toNy")
        try:
            existing = memory.search(user_text + " " + reply, limit=8)
            ex = "\n".join(f"{m['id']}: {m['content']}" for m in existing) or "(brak)"
            m = await groq.chat([
                {"role": "system", "content": persona.EXTRACT.format(owner=owner, existing=ex)},
                {"role": "user", "content": f"{label}: {user_text}\nJane: {reply}"},
            ], role="fast", temperature=0.2, json_mode=True, max_tokens=500)
            j = json.loads(m.get("content") or "{}")
            for a in j.get("add", [])[:5]:
                if a.get("content") and len(a["content"]) > 8:
                    memory.add(a["content"], kind=a.get("kind", "fact"), subject=a.get("subject", ""),
                               importance=float(a.get("importance", 0.5)), source="auto")
                    self.emit({"type": "memory", "op": "add", "content": a["content"]})
            for u in j.get("update", [])[:3]:
                if u.get("id") and u.get("content"):
                    memory.update(int(u["id"]), content=u["content"])
        except Exception as e:  # noqa: BLE001
            log.info("memory extract: %s", e)

        # skrót rozmowy gdy historia urośnie
        if len(self.history) > 40:
            old, self.history = self.history[:-24], self.history[-24:]
            try:
                dialog = "\n".join(f"{x['role']}: {x['content'][:300]}" for x in old if isinstance(x.get("content"), str))
                m = await groq.chat([{"role": "user", "content": persona.SUMMARY.format(
                    owner=owner, prev=memory.kv_get("running_summary", "") or "-", dialog=dialog)}],
                    role="fast", temperature=0.3, max_tokens=300)
                memory.kv_set("running_summary", m.get("content", ""))
            except Exception as e:  # noqa: BLE001
                log.info("summary: %s", e)

        # refleksja nad sobą co ~15 wymian
        if config.get("brain.self_improve", True) and self.turns % 15 == 0:
            await self.reflect()

    async def reflect(self) -> None:
        owner = config.get("owner_name", "toNy")
        notes = memory.all(kind="self")
        msgs = memory.recent_messages(60)
        dialog = "\n".join(f"{m['speaker']}: {m['content'][:250]}" for m in msgs)
        try:
            m = await groq.chat([{"role": "user", "content": persona.REFLECT.format(
                owner=owner, notes="\n".join(f"- {n['content']}" for n in notes) or "(brak)", dialog=dialog)}],
                role="chat", temperature=0.5, json_mode=True, max_tokens=700)
            j = json.loads(m.get("content") or "{}")
            new = [n for n in j.get("notes", []) if isinstance(n, str) and n.strip()][:12]
            if new:
                for n in notes:
                    memory.delete(n["id"])
                for n in new:
                    memory.add(n, kind="self", importance=0.8, source="reflection")
                self.emit({"type": "reflected", "notes": new})
                log.info("Refleksja: %d notatek", len(new))
        except Exception as e:  # noqa: BLE001
            log.info("reflect: %s", e)


def _sentence_cut(buf: str) -> int:
    """Pozycja końca pierwszego pełnego zdania (do TTS), albo 0."""
    m = re.search(r"[.!?…]+[\"')\]]*\s+|\n+", buf)
    if m and m.end() >= 12:
        return m.end()
    if m and m.end() < 12:
        # bardzo krótkie zdanie ("No.") - doklej do następnego
        m2 = re.search(r"[.!?…]+[\"')\]]*\s+|\n+", buf[m.end():])
        if m2:
            return m.end() + m2.end()
    if len(buf) > 220:
        c = buf.rfind(", ", 0, 200)
        if c > 60:
            return c + 2
    return 0
