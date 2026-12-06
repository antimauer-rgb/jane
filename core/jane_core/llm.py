"""Groq - silnik pod maską. Jane mówi swoim głosem, Groq tylko 'myśli'.

OpenAI-kompatybilne API: czat (stream + narzędzia), wizja, Whisper STT, compound (wyszukiwanie w sieci).
"""
from __future__ import annotations

import base64
import io
import json
import time
import wave
from typing import Any, AsyncIterator

import httpx
import numpy as np

from .config import config
from .log import log

API = "https://api.groq.com/openai/v1"

PREFS = {
    "chat": ["moonshotai/kimi-k2-instruct-0905", "moonshotai/kimi-k2-instruct", "openai/gpt-oss-120b",
             "llama-3.3-70b-versatile", "qwen/qwen3-32b"],
    "fast": ["llama-3.1-8b-instant", "openai/gpt-oss-20b", "llama-3.3-70b-versatile"],
    "vision": ["meta-llama/llama-4-maverick-17b-128e-instruct", "meta-llama/llama-4-scout-17b-16e-instruct"],
    "search": ["groq/compound", "groq/compound-mini", "compound-beta", "compound-beta-mini"],
    "stt": ["whisper-large-v3-turbo", "whisper-large-v3"],
}


class GroqError(Exception):
    pass


class Groq:
    def __init__(self) -> None:
        self.models: list[str] = []
        self._models_t = 0.0
        self.client = httpx.AsyncClient(timeout=httpx.Timeout(60, connect=10))

    @property
    def key(self) -> str:
        return (config.secrets.get("groq_api_key") or "").strip()

    def _h(self) -> dict:
        if not self.key:
            raise GroqError("NO_KEY")
        return {"Authorization": f"Bearer {self.key}"}

    async def refresh_models(self, force: bool = False) -> list[str]:
        if self.models and not force and time.time() - self._models_t < 3600:
            return self.models
        try:
            r = await self.client.get(f"{API}/models", headers=self._h())
            r.raise_for_status()
            self.models = sorted(m["id"] for m in r.json().get("data", []) if m.get("active", True))
            self._models_t = time.time()
        except GroqError:
            raise
        except Exception as e:  # noqa: BLE001
            log.warning("Nie mogę pobrać listy modeli: %s", e)
        return self.models

    def pick(self, role: str) -> str:
        chosen = config.get(f"brain.{role}_model", "auto")
        if chosen and chosen != "auto":
            return chosen
        for m in PREFS[role]:
            if not self.models or m in self.models:
                return m
        return PREFS[role][-1]

    # ---------- czat ----------
    async def chat(self, messages: list[dict], *, role: str = "chat", tools: list | None = None,
                   temperature: float | None = None, json_mode: bool = False, max_tokens: int = 1024,
                   model: str | None = None) -> dict:
        body: dict[str, Any] = {
            "model": model or self.pick(role),
            "messages": messages,
            "temperature": temperature if temperature is not None else 0.7,
            "max_tokens": max_tokens,
        }
        if tools:
            body["tools"] = tools
            body["tool_choice"] = "auto"
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        r = await self._post("/chat/completions", body)
        return r["choices"][0]["message"]

    async def _post(self, path: str, body: dict, retries: int = 2) -> dict:
        for attempt in range(retries + 1):
            r = await self.client.post(f"{API}{path}", headers=self._h(), json=body)
            if r.status_code == 429 and attempt < retries:
                wait = float(r.headers.get("retry-after", "2"))
                await _sleep(min(wait, 8))
                continue
            if r.status_code >= 400:
                raise GroqError(f"{r.status_code}: {r.text[:300]}")
            return r.json()
        raise GroqError("rate limit")

    async def stream_chat(self, messages: list[dict], tools: list | None = None,
                          temperature: float = 0.8, max_tokens: int = 900) -> AsyncIterator[dict]:
        """Yield: {"text": str} kawałki tekstu, na końcu {"tool_calls": [...]} albo {"done": True}."""
        body: dict[str, Any] = {
            "model": self.pick("chat"), "messages": messages, "temperature": temperature,
            "max_tokens": max_tokens, "stream": True,
        }
        if tools:
            body["tools"] = tools
            body["tool_choice"] = "auto"
        calls: dict[int, dict] = {}
        for attempt in range(3):
            async with self.client.stream("POST", f"{API}/chat/completions", headers=self._h(), json=body) as r:
                if r.status_code == 429 and attempt < 2:
                    await r.aread()
                    await _sleep(min(float(r.headers.get("retry-after", "2")), 8))
                    continue
                if r.status_code >= 400:
                    txt = (await r.aread()).decode("utf-8", "ignore")
                    # niektóre modele źle generują tool calle -> spróbuj jeszcze raz bez streamu
                    if "tool_use_failed" in txt and attempt < 2:
                        body["temperature"] = 0.4
                        continue
                    raise GroqError(f"{r.status_code}: {txt[:300]}")
                async for line in r.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        ch = json.loads(data)["choices"][0]
                    except Exception:
                        continue
                    d = ch.get("delta", {})
                    if d.get("content"):
                        yield {"text": d["content"]}
                    for tc in d.get("tool_calls") or []:
                        c = calls.setdefault(tc.get("index", 0), {"id": "", "name": "", "args": ""})
                        if tc.get("id"):
                            c["id"] = tc["id"]
                        fn = tc.get("function") or {}
                        if fn.get("name"):
                            c["name"] += fn["name"]
                        if fn.get("arguments"):
                            c["args"] += fn["arguments"]
                break
        if calls:
            yield {"tool_calls": [calls[k] for k in sorted(calls)]}
        else:
            yield {"done": True}

    # ---------- wizja ----------
    async def vision(self, prompt: str, jpeg: bytes, system: str | None = None, max_tokens: int = 500,
                     json_mode: bool = False) -> str:
        b64 = base64.b64encode(jpeg).decode()
        msgs = []
        if system:
            msgs.append({"role": "system", "content": system})
        msgs.append({"role": "user", "content": [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
        ]})
        m = await self.chat(msgs, role="vision", temperature=0.4, max_tokens=max_tokens, json_mode=json_mode)
        return m.get("content") or ""

    # ---------- wyszukiwanie ----------
    async def search(self, query: str) -> str:
        m = await self.chat(
            [{"role": "user", "content": f"Wyszukaj w internecie i podaj zwięzłe, aktualne fakty (z datami i źródłami) na temat: {query}"}],
            role="search", temperature=0.2, max_tokens=900,
        )
        return m.get("content") or ""

    # ---------- STT ----------
    async def transcribe(self, samples: np.ndarray, sr: int = 16000, prompt: str = "") -> dict:
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes((np.clip(samples, -1, 1) * 32767).astype(np.int16).tobytes())
        data = {"model": self.pick("stt"), "response_format": "verbose_json", "temperature": "0"}
        lang = config.get("language", "auto")
        if lang in ("pl", "en"):
            data["language"] = lang
        if prompt:
            data["prompt"] = prompt
        for attempt in range(3):
            r = await self.client.post(
                f"{API}/audio/transcriptions", headers=self._h(), data=data,
                files={"file": ("audio.wav", buf.getvalue(), "audio/wav")},
            )
            if r.status_code == 429 and attempt < 2:
                await _sleep(1.5)
                continue
            if r.status_code >= 400:
                raise GroqError(f"STT {r.status_code}: {r.text[:200]}")
            j = r.json()
            segs = j.get("segments") or []
            # odfiltruj halucynacje whispera na ciszy
            nsp = np.mean([s.get("no_speech_prob", 0) for s in segs]) if segs else 0
            return {"text": (j.get("text") or "").strip(), "language": j.get("language", ""), "no_speech": float(nsp)}
        raise GroqError("STT rate limit")


async def _sleep(s: float) -> None:
    import asyncio
    await asyncio.sleep(s)


groq = Groq()
