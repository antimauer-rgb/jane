"""WebSocket między rdzeniem Jane a interfejsem (Tauri). Tylko localhost + token."""
from __future__ import annotations

import asyncio
import json
import time
from urllib.parse import parse_qs, urlparse

import numpy as np
import websockets

from . import modelstore
from .brain import Brain
from .config import config
from .ears import list_devices
from .llm import groq
from .log import log
from .memory import memory
from .tools import PERMS, REGISTRY
from .voiceid import voiceid

ENROLL_PHRASES = [
    "Hej Jane, to ja, toNy. Zapamiętaj dobrze mój głos.",
    "Dzisiaj jest całkiem niezły dzień, żeby zrobić coś szalonego.",
    "Odpal mi muzykę, zrób kawę i nie oceniaj mojego gustu.",
    "The quick brown fox jumps over the lazy dog, and I am still talking.",
    "Raz, dwa, trzy, sprawdzam czy mnie słyszysz i czy wiesz, że to ja.",
    "Jak ktoś inny będzie chciał coś zrobić, zawsze najpierw zapytaj mnie.",
]


class Server:
    def __init__(self, port: int, token: str) -> None:
        self.port = port
        self.token = token
        self.clients: set = set()
        self.loop = asyncio.get_event_loop()
        self.brain = Brain(self.broadcast, self.loop)
        self.enroll: dict | None = None

    def broadcast(self, msg: dict) -> None:
        if not self.clients:
            return
        data = json.dumps(msg, ensure_ascii=False, default=str)
        for c in list(self.clients):
            asyncio.ensure_future(self._send(c, data))

    @staticmethod
    async def _send(c, data: str) -> None:
        try:
            await c.send(data)
        except Exception:
            pass

    async def handler(self, ws) -> None:
        q = parse_qs(urlparse(ws.request.path).query)
        if q.get("token", [""])[0] != self.token:
            await ws.close(4001, "unauthorized")
            return
        self.clients.add(ws)
        log.info("UI połączone")
        try:
            async for raw in ws:
                try:
                    msg = json.loads(raw)
                    res = await self.dispatch(msg)
                    if msg.get("id") is not None:
                        await ws.send(json.dumps({"re": msg["id"], "data": res}, ensure_ascii=False, default=str))
                except Exception as e:  # noqa: BLE001
                    log.exception("dispatch: %s", e)
                    if isinstance(raw, str) and '"id"' in raw:
                        try:
                            await ws.send(json.dumps({"re": json.loads(raw).get("id"), "error": str(e)}))
                        except Exception:
                            pass
        finally:
            self.clients.discard(ws)

    def snapshot(self) -> dict:
        b = self.brain
        return {
            "state": b.state, "settings": config.public(), "models": modelstore.status(),
            "people": memory.people(), "stats": memory.stats(), "perms": PERMS,
            "has_owner_voice": voiceid.has_owner_voice(), "watch": b.eyes.watch_on,
            "camera": b.camera.running,
            "groq_models": groq.models, "enroll_phrases": ENROLL_PHRASES,
            "tools": len(REGISTRY),
        }

    async def dispatch(self, m: dict):
        cmd = m.get("cmd")
        b = self.brain
        if cmd == "hello":
            return self.snapshot()
        if cmd == "text":
            asyncio.ensure_future(b.handle_text(m["text"], person=memory.owner(), source="text"))
            return True
        if cmd == "mute":
            config.update({"mic": {"muted": bool(m["value"])}})
            self.broadcast({"type": "settings", "settings": config.public()})
            return True
        if cmd == "ptt":
            b.ears.ptt = bool(m["value"])
            if m["value"]:
                b.speaker.stop()
                self.broadcast({"type": "wake"})
            return True
        if cmd == "stop":
            b.speaker.stop()
            if b.current_task and not b.current_task.done():
                b.current_task.cancel()
            return True
        if cmd == "settings_update":
            config.update(m["patch"])
            self.broadcast({"type": "settings", "settings": config.public()})
            return config.public()
        if cmd == "secret":
            config.set_secret(m["key"], m["value"])
            if m["key"] == "groq_api_key":
                try:
                    await groq.refresh_models(force=True)
                    return {"ok": True, "models": groq.models}
                except Exception as e:  # noqa: BLE001
                    return {"ok": False, "error": str(e)}
            return {"ok": True}
        if cmd == "groq_models":
            try:
                return await groq.refresh_models(force=True)
            except Exception as e:  # noqa: BLE001
                return {"error": str(e)}
        if cmd == "devices":
            return list_devices()
        if cmd == "download_model":
            mid = m["model"]

            def prog(i, f):
                self.broadcast({"type": "download", "model": i, "progress": round(f, 3)})
            await asyncio.to_thread(modelstore.download, mid, prog)
            self.broadcast({"type": "download", "model": mid, "progress": 1, "done": True})
            return modelstore.status()
        if cmd == "test_voice":
            lang = m.get("lang", "pl")
            b.speaker.say(m.get("text") or ("Hej, tak teraz brzmię. Ładnie, co nie?" if lang == "pl" else
                                             "Hey, this is how I sound now. Not bad, huh?"), lang=lang, mood="smile")
            return True
        # ---- głos / enrollment ----
        if cmd == "enroll_start":
            name = m.get("name") or config.get("owner_name", "toNy")
            person = memory.person(name) or memory.upsert_person(name, role="guest")
            if m.get("reset"):
                memory.clear_voice(person["id"])
            self.enroll = {"person": person, "count": 0, "target": int(m.get("target", 6))}
            b.ears.enroll_sink = self._enroll_sample
            if config.get("mic.muted"):
                config.update({"mic": {"muted": False}})
            return {"person": person, "phrases": ENROLL_PHRASES}
        if cmd == "enroll_stop":
            b.ears.enroll_sink = None
            self.enroll = None
            return True
        # ---- ludzie ----
        if cmd == "people":
            return memory.people()
        if cmd == "person_update":
            p = memory.person_by_id(int(m["pid"]))
            if not p:
                return False
            if m.get("name") and m["name"] != p["name"]:
                memory.rename_person(p["id"], m["name"])
                if p["role"] == "owner":
                    config.update({"owner_name": m["name"]})
                p = memory.person_by_id(p["id"])
            if "permissions" in m and p["role"] != "owner":
                memory.upsert_person(p["name"], permissions=[x for x in m["permissions"] if x in PERMS and x != "owner"])
            return memory.people()
        if cmd == "person_add":
            memory.upsert_person(m["name"], role="guest", permissions=m.get("permissions", []))
            return memory.people()
        if cmd == "person_delete":
            p = memory.person_by_id(int(m["pid"]))
            if p and p["role"] != "owner":
                memory.delete_person(p["id"])
            return memory.people()
        if cmd == "voice_reset":
            memory.clear_voice(int(m["pid"]))
            return memory.people()
        # ---- pamięć ----
        if cmd == "memories":
            if m.get("query"):
                return memory.search(m["query"], limit=50)
            return memory.all(kind=m.get("kind"), limit=int(m.get("limit", 300)))
        if cmd == "memory_delete":
            memory.delete(int(m["mid"]))
            return True
        if cmd == "memory_add":
            return memory.add(m["content"], kind=m.get("kind", "fact"), importance=float(m.get("importance", 0.6)), source="ui")
        if cmd == "memory_update":
            memory.update(int(m["mid"]), content=m.get("content"), importance=m.get("importance"))
            return True
        if cmd == "history":
            return memory.recent_messages(int(m.get("limit", 60)))
        if cmd == "reflect":
            await b.reflect()
            return memory.all(kind="self")
        # ---- umiejętności ----
        if cmd == "skills":
            return [{"name": t.name, "description": t.description, "file": t.source, "perm": t.perm}
                    for t in REGISTRY.values() if t.source != "builtin"]
        if cmd == "skill_delete":
            from pathlib import Path
            t = REGISTRY.get(m["name"])
            if t and t.source != "builtin":
                Path(t.source).unlink(missing_ok=True)
                del REGISTRY[m["name"]]
            return True
        if cmd == "watch":
            b.eyes.set_watch(bool(m["on"]), m.get("what", ""))
            return True
        if cmd == "camera":
            config.update({"camera": {"enabled": bool(m["on"])}})
            self.broadcast({"type": "settings", "settings": config.public()})
            return {"ok": b.camera.available, "error": b.camera.error}
        if cmd == "camera_preview":
            b.camera.preview = bool(m["on"])
            return True
        if cmd == "cameras":
            from .camera import list_cameras
            cams = await asyncio.to_thread(list_cameras) if not b.camera.running else []
            if b.camera.running:
                dev = int(config.get("camera.device", 0) or 0)
                cams = [{"id": dev, "name": f"Kamera {dev} (w użyciu)"}]
            return {"cameras": cams}
        if cmd == "reminders":
            return memory.pending_reminders()
        return {"error": f"unknown cmd {cmd}"}

    def _enroll_sample(self, samples: np.ndarray) -> None:
        e = self.enroll
        if not e:
            return
        dur = len(samples) / 16000
        if dur < 1.2:
            self.broadcast({"type": "enroll", "status": "too_short", "count": e["count"], "target": e["target"]})
            return
        ok = voiceid.enroll(e["person"]["id"], samples)
        if ok:
            e["count"] += 1
        done = e["count"] >= e["target"]
        self.broadcast({"type": "enroll", "status": "ok" if ok else "fail", "count": e["count"], "target": e["target"],
                        "done": done, "person": e["person"]["name"]})
        if done:
            self.brain.ears.enroll_sink = None
            self.enroll = None
            self.broadcast({"type": "people_changed"})

    async def run(self) -> None:
        async with websockets.serve(self.handler, "127.0.0.1", self.port, max_size=8 * 1024 * 1024):
            log.info("Jane core nasłuchuje na 127.0.0.1:%d", self.port)
            print(f"JANE_READY {self.port}", flush=True)
            await self.brain.start()
            while True:
                await asyncio.sleep(3600)
                _ = time.time()
