"""Pamięć Jane: rozmowy, fakty, historie, ludzie, odciski głosu, przypomnienia.

SQLite + FTS5 (tokenizer trigram -> dobrze radzi sobie z polską odmianą słów).
"""
from __future__ import annotations

import json
import math
import re
import sqlite3
import threading
import time
from typing import Any

import numpy as np

from .paths import DATA_DIR

DB_FILE = DATA_DIR / "jane.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, ts REAL, session TEXT, role TEXT, speaker TEXT, content TEXT
);
CREATE TABLE IF NOT EXISTS memories(
  id INTEGER PRIMARY KEY, ts REAL, updated REAL, kind TEXT, subject TEXT, content TEXT,
  importance REAL DEFAULT 0.5, hits INTEGER DEFAULT 0, last_hit REAL, source TEXT
);
CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
  content, subject, kind UNINDEXED, content='memories', content_rowid='id', tokenize='trigram'
);
CREATE TRIGGER IF NOT EXISTS mem_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, content, subject, kind) VALUES (new.id, new.content, new.subject, new.kind);
END;
CREATE TRIGGER IF NOT EXISTS mem_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content, subject, kind) VALUES('delete', old.id, old.content, old.subject, old.kind);
END;
CREATE TRIGGER IF NOT EXISTS mem_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content, subject, kind) VALUES('delete', old.id, old.content, old.subject, old.kind);
  INSERT INTO memories_fts(rowid, content, subject, kind) VALUES (new.id, new.content, new.subject, new.kind);
END;
CREATE TABLE IF NOT EXISTS people(
  id INTEGER PRIMARY KEY, name TEXT UNIQUE, role TEXT, permissions TEXT, created REAL, notes TEXT
);
CREATE TABLE IF NOT EXISTS voiceprints(
  id INTEGER PRIMARY KEY, person_id INTEGER, embedding BLOB, samples INTEGER, updated REAL
);
CREATE TABLE IF NOT EXISTS reminders(
  id INTEGER PRIMARY KEY, due REAL, text TEXT, done INTEGER DEFAULT 0, created REAL
);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
"""

STOP = set("""
i a o u w z że to jest się na do nie tak jak co ten ta te mi mnie mój moja moje jej jego ich by być był była było
the and to of is it in that you i me my for on with this be are was what how
""".split())


class Memory:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.db = sqlite3.connect(DB_FILE, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(SCHEMA)
        self.db.commit()

    # ---------- kv ----------
    def kv_get(self, k: str, default=None):
        r = self.db.execute("SELECT v FROM kv WHERE k=?", (k,)).fetchone()
        return json.loads(r["v"]) if r else default

    def kv_set(self, k: str, v) -> None:
        with self._lock:
            self.db.execute("INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)", (k, json.dumps(v, ensure_ascii=False)))
            self.db.commit()

    # ---------- rozmowy ----------
    def log_message(self, session: str, role: str, speaker: str, content: str) -> None:
        with self._lock:
            self.db.execute(
                "INSERT INTO messages(ts,session,role,speaker,content) VALUES(?,?,?,?,?)",
                (time.time(), session, role, speaker, content),
            )
            self.db.commit()

    def recent_messages(self, limit: int = 30) -> list[dict]:
        rows = self.db.execute("SELECT * FROM messages ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [dict(r) for r in reversed(rows)]

    def messages_since(self, ts: float) -> list[dict]:
        rows = self.db.execute("SELECT * FROM messages WHERE ts>? ORDER BY id", (ts,)).fetchall()
        return [dict(r) for r in rows]

    def search_messages(self, query: str, limit: int = 10) -> list[dict]:
        words = [w for w in re.findall(r"\w{4,}", query.lower()) if w not in STOP][:6]
        if not words:
            return []
        cond = " OR ".join(["lower(content) LIKE ?"] * len(words))
        rows = self.db.execute(
            f"SELECT * FROM messages WHERE {cond} ORDER BY id DESC LIMIT ?",
            [f"%{w[:6]}%" for w in words] + [limit],
        ).fetchall()
        return [dict(r) for r in rows]

    # ---------- wspomnienia ----------
    def add(self, content: str, kind: str = "fact", subject: str = "", importance: float = 0.5, source: str = "") -> int:
        now = time.time()
        with self._lock:
            cur = self.db.execute(
                "INSERT INTO memories(ts,updated,kind,subject,content,importance,source) VALUES(?,?,?,?,?,?,?)",
                (now, now, kind, subject, content.strip(), float(importance), source),
            )
            self.db.commit()
            return int(cur.lastrowid)

    def update(self, mid: int, content: str | None = None, importance: float | None = None, kind: str | None = None) -> None:
        with self._lock:
            row = self.db.execute("SELECT * FROM memories WHERE id=?", (mid,)).fetchone()
            if not row:
                return
            self.db.execute(
                "UPDATE memories SET content=?, importance=?, kind=?, updated=? WHERE id=?",
                (content or row["content"], importance if importance is not None else row["importance"],
                 kind or row["kind"], time.time(), mid),
            )
            self.db.commit()

    def delete(self, mid: int) -> None:
        with self._lock:
            self.db.execute("DELETE FROM memories WHERE id=?", (mid,))
            self.db.commit()

    def all(self, kind: str | None = None, limit: int = 500) -> list[dict]:
        if kind:
            rows = self.db.execute("SELECT * FROM memories WHERE kind=? ORDER BY updated DESC LIMIT ?", (kind, limit))
        else:
            rows = self.db.execute("SELECT * FROM memories ORDER BY updated DESC LIMIT ?", (limit,))
        return [dict(r) for r in rows.fetchall()]

    def count(self) -> int:
        return self.db.execute("SELECT count(*) c FROM memories").fetchone()["c"]

    @staticmethod
    def _fts_query(text: str) -> str:
        words = [w for w in re.findall(r"\w+", text.lower()) if len(w) >= 3 and w not in STOP]
        # rdzeń słowa (pierwsze 5 znaków) łapie odmianę: "psem"/"psa" nie, ale "Kasią"/"Kasia" tak
        terms = sorted({(w[:5] if len(w) > 5 else w) for w in words})[:12]
        return " OR ".join(f'"{t}"' for t in terms)

    def search(self, text: str, limit: int = 8, kinds: list[str] | None = None) -> list[dict]:
        q = self._fts_query(text)
        if not q:
            return []
        try:
            rows = self.db.execute(
                "SELECT m.*, bm25(memories_fts) AS score FROM memories_fts JOIN memories m ON m.id=memories_fts.rowid "
                "WHERE memories_fts MATCH ? ORDER BY score LIMIT 60",
                (q,),
            ).fetchall()
        except sqlite3.OperationalError:
            return []
        now = time.time()
        scored = []
        for r in rows:
            if kinds and r["kind"] not in kinds:
                continue
            age_days = (now - (r["updated"] or r["ts"])) / 86400
            recency = math.exp(-age_days / 60)
            s = -r["score"] + 2.0 * r["importance"] + 0.6 * recency + 0.05 * min(r["hits"], 20)
            scored.append((s, dict(r)))
        scored.sort(key=lambda x: -x[0])
        out = [d for _, d in scored[:limit]]
        if out:
            with self._lock:
                self.db.executemany(
                    "UPDATE memories SET hits=hits+1, last_hit=? WHERE id=?", [(now, d["id"]) for d in out]
                )
                self.db.commit()
        return out

    def core(self, limit: int = 18) -> list[dict]:
        """Najważniejsze, zawsze obecne w kontekście (profil toNy'ego, relacja, notatki Jane o sobie)."""
        rows = self.db.execute(
            "SELECT * FROM memories WHERE importance>=0.75 OR kind IN ('profile','self') "
            "ORDER BY importance DESC, updated DESC LIMIT ?",
            (limit,),
        ).fetchall()
        return [dict(r) for r in rows]

    # ---------- ludzie ----------
    def person(self, name: str) -> dict | None:
        r = self.db.execute("SELECT * FROM people WHERE lower(name)=lower(?)", (name,)).fetchone()
        return self._p(r)

    def person_by_id(self, pid: int) -> dict | None:
        return self._p(self.db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone())

    @staticmethod
    def _p(r) -> dict | None:
        if not r:
            return None
        d = dict(r)
        d["permissions"] = json.loads(d["permissions"] or "[]")
        return d

    def people(self) -> list[dict]:
        out = []
        for r in self.db.execute("SELECT * FROM people ORDER BY id").fetchall():
            d = self._p(r)
            d["voice_samples"] = (self.db.execute(
                "SELECT coalesce(sum(samples),0) s FROM voiceprints WHERE person_id=?", (d["id"],)
            ).fetchone()["s"])
            out.append(d)
        return out

    def upsert_person(self, name: str, role: str = "guest", permissions: list[str] | None = None, notes: str = "") -> dict:
        with self._lock:
            p = self.person(name)
            if p:
                self.db.execute(
                    "UPDATE people SET role=?, permissions=?, notes=? WHERE id=?",
                    (role or p["role"], json.dumps(permissions if permissions is not None else p["permissions"]),
                     notes or p["notes"], p["id"]),
                )
            else:
                self.db.execute(
                    "INSERT INTO people(name,role,permissions,created,notes) VALUES(?,?,?,?,?)",
                    (name, role, json.dumps(permissions or []), time.time(), notes),
                )
            self.db.commit()
            return self.person(name)  # type: ignore[return-value]

    def rename_person(self, pid: int, new_name: str) -> None:
        with self._lock:
            self.db.execute("UPDATE people SET name=? WHERE id=?", (new_name, pid))
            self.db.commit()

    def delete_person(self, pid: int) -> None:
        with self._lock:
            self.db.execute("DELETE FROM voiceprints WHERE person_id=?", (pid,))
            self.db.execute("DELETE FROM people WHERE id=?", (pid,))
            self.db.commit()

    def owner(self) -> dict | None:
        return self._p(self.db.execute("SELECT * FROM people WHERE role='owner' LIMIT 1").fetchone())

    # ---------- głosy ----------
    def add_voice_sample(self, pid: int, emb: np.ndarray, alpha: float | None = None) -> None:
        emb = (emb / (np.linalg.norm(emb) + 1e-9)).astype(np.float32)
        with self._lock:
            r = self.db.execute("SELECT * FROM voiceprints WHERE person_id=?", (pid,)).fetchone()
            if r:
                old = np.frombuffer(r["embedding"], dtype=np.float32)
                n = r["samples"]
                a = alpha if alpha is not None else 1.0 / (n + 1)
                new = (1 - a) * old + a * emb
                new = new / (np.linalg.norm(new) + 1e-9)
                self.db.execute(
                    "UPDATE voiceprints SET embedding=?, samples=?, updated=? WHERE id=?",
                    (new.astype(np.float32).tobytes(), n + 1, time.time(), r["id"]),
                )
            else:
                self.db.execute(
                    "INSERT INTO voiceprints(person_id,embedding,samples,updated) VALUES(?,?,?,?)",
                    (pid, emb.tobytes(), 1, time.time()),
                )
            self.db.commit()

    def clear_voice(self, pid: int) -> None:
        with self._lock:
            self.db.execute("DELETE FROM voiceprints WHERE person_id=?", (pid,))
            self.db.commit()

    def voiceprints(self) -> list[tuple[dict, np.ndarray]]:
        out = []
        for r in self.db.execute("SELECT * FROM voiceprints").fetchall():
            p = self.person_by_id(r["person_id"])
            if p:
                out.append((p, np.frombuffer(r["embedding"], dtype=np.float32)))
        return out

    # ---------- przypomnienia ----------
    def add_reminder(self, due: float, text: str) -> int:
        with self._lock:
            c = self.db.execute("INSERT INTO reminders(due,text,created) VALUES(?,?,?)", (due, text, time.time()))
            self.db.commit()
            return int(c.lastrowid)

    def due_reminders(self) -> list[dict]:
        rows = self.db.execute("SELECT * FROM reminders WHERE done=0 AND due<=?", (time.time(),)).fetchall()
        return [dict(r) for r in rows]

    def pending_reminders(self) -> list[dict]:
        rows = self.db.execute("SELECT * FROM reminders WHERE done=0 ORDER BY due").fetchall()
        return [dict(r) for r in rows]

    def finish_reminder(self, rid: int) -> None:
        with self._lock:
            self.db.execute("UPDATE reminders SET done=1 WHERE id=?", (rid,))
            self.db.commit()

    def stats(self) -> dict[str, Any]:
        return {
            "memories": self.count(),
            "messages": self.db.execute("SELECT count(*) c FROM messages").fetchone()["c"],
            "people": self.db.execute("SELECT count(*) c FROM people").fetchone()["c"],
        }


memory = Memory()
