"""Oczy Jane na świat: kamera (OpenCV). Podgląd na żywo w UI, wykrywanie twarzy (Jane patrzy na ciebie),
obecność (zauważa, że wróciłeś) i opis sceny przez model wizji, gdy trzeba."""
from __future__ import annotations

import asyncio
import base64
import subprocess
import threading
import time

from .config import config
from .llm import groq
from .log import log

try:
    import cv2  # type: ignore
except Exception:  # noqa: BLE001
    cv2 = None


class Camera:
    def __init__(self, brain) -> None:
        self.brain = brain
        self.preview = False
        self.frame = None              # ostatnia klatka BGR
        self.frame_ts = 0.0
        self.face: tuple[float, float, float] | None = None   # x,y w -1..1, rozmiar 0..1
        self.face_seen = 0.0           # kiedy ostatnio była twarz
        self.away_since = 0.0
        self.scene = ""                # ostatni opis sceny
        self.scene_ts = 0.0
        self._scene_busy = False
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._cascade = None
        self.error = ""

    # ---------- sterowanie ----------
    @property
    def available(self) -> bool:
        return cv2 is not None

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def sync(self) -> None:
        """Włącz/wyłącz zgodnie z ustawieniami."""
        want = bool(config.get("camera.enabled", False)) and self.available
        if want and not self.running:
            self._stop.clear()
            self._thread = threading.Thread(target=self._loop, daemon=True, name="camera")
            self._thread.start()
        elif not want and self.running:
            self._stop.set()
        self.brain.emit({"type": "camera", "on": want, "error": self.error})

    def restart(self) -> None:
        if self.running:
            self._stop.set()
            self._thread.join(timeout=3)  # type: ignore[union-attr]
        self.sync()

    # ---------- pętla kamery ----------
    def _loop(self) -> None:
        dev = int(config.get("camera.device", 0) or 0)
        cap = cv2.VideoCapture(dev, cv2.CAP_DSHOW)
        if not cap.isOpened():
            cap = cv2.VideoCapture(dev)
        if not cap.isOpened():
            self.error = "Nie mogę otworzyć kamery (zajęta albo brak dostępu w Ustawieniach prywatności Windows)."
            log.warning(self.error)
            self.brain.emit({"type": "camera", "on": False, "error": self.error})
            return
        self.error = ""
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 360)
        log.info("Kamera %s włączona", dev)
        last_prev = last_face_emit = 0.0
        sent_face = None
        try:
            if self._cascade is None and hasattr(cv2, "CascadeClassifier"):
                self._cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
            while not self._stop.is_set():
                ok, frame = cap.read()
                if not ok:
                    time.sleep(0.1)
                    continue
                now = time.time()
                with self._lock:
                    self.frame, self.frame_ts = frame, now
                self._detect(frame, now)
                if now - last_face_emit > 0.12 and config.get("camera.follow_face", True):
                    f = self.face
                    if f != sent_face:
                        sent_face = f
                        last_face_emit = now
                        self.brain.emit({"type": "face", "x": f[0], "y": f[1], "size": f[2]} if f else {"type": "face", "x": None})
                if self.preview and now - last_prev > 0.15:
                    last_prev = now
                    small = cv2.resize(frame, (384, 216))
                    ok2, jpg = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 62])
                    if ok2:
                        f = self.face
                        self.brain.emit({"type": "camera_frame", "jpeg": base64.b64encode(jpg.tobytes()).decode(),
                                         "face": list(f) if f else None})
                time.sleep(0.04)
        except Exception as e:  # noqa: BLE001
            log.exception("kamera: %s", e)
            self.error = f"Kamera padła: {e}"
            self.brain.emit({"type": "camera", "on": False, "error": self.error})
        finally:
            cap.release()
            with self._lock:
                self.frame = None
            self.face = None
            self.brain.emit({"type": "face", "x": None})
            log.info("Kamera wyłączona")

    def _detect(self, frame, now: float) -> None:
        if self._cascade is None:
            return
        h, w = frame.shape[:2]
        sc = 320 / w
        g = cv2.cvtColor(cv2.resize(frame, (320, int(h * sc))), cv2.COLOR_BGR2GRAY)
        faces = self._cascade.detectMultiScale(g, 1.15, 5, minSize=(28, 28))
        if len(faces):
            x, y, fw, fh = max(faces, key=lambda r: r[2] * r[3])
            gw, gh = g.shape[1], g.shape[0]
            # obraz kamery jest lustrzany względem tego, co widzi Jane -> odwracamy x
            fx = -((x + fw / 2) / gw * 2 - 1)
            fy = -((y + fh / 2) / gh * 2 - 1)
            prev = self.face
            if prev:  # wygładzenie
                fx, fy = prev[0] * 0.6 + fx * 0.4, prev[1] * 0.6 + fy * 0.4
            self.face = (round(fx, 3), round(fy, 3), round(fw / gw, 3))
            if self.away_since and now - self.away_since > 300 and config.get("camera.presence", True):
                self.brain.on_presence_return(now - self.away_since)
            self.away_since = 0.0
            self.face_seen = now
        else:
            if self.face and now - self.face_seen > 1.0:
                self.face = None
            if not self.away_since and self.face_seen and now - self.face_seen > 20:
                self.away_since = self.face_seen

    # ---------- wizja ----------
    def snapshot(self, max_w: int = 960, quality: int = 75) -> bytes | None:
        with self._lock:
            frame = None if self.frame is None else self.frame.copy()
        if frame is None or time.time() - self.frame_ts > 5:
            return None
        h, w = frame.shape[:2]
        if w > max_w:
            frame = cv2.resize(frame, (max_w, int(h * max_w / w)))
        ok, jpg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
        return jpg.tobytes() if ok else None

    async def describe(self, question: str | None = None) -> str:
        jpeg = await asyncio.to_thread(self.snapshot)
        if not jpeg:
            return "Kamera jest wyłączona albo nic nie widać." if not self.running else "Brak obrazu z kamery."
        owner = config.get("owner_name", "toNy")
        q = question or "Opisz krótko, co widać"
        return await groq.vision(
            f"To obraz z kamerki internetowej {owner}a (patrzy w ekran komputera, ty jesteś na tym ekranie). "
            f"Pytanie: {q}\nOdpowiedz po polsku, konkretnie: kto/co jest w kadrze, co robi, w co ubrany, emocje, przedmioty, otoczenie.",
            jpeg, max_tokens=400)

    def refresh_scene_soon(self) -> None:
        """Odśwież opis sceny w tle (do kontekstu rozmowy), nie częściej niż co interval_s."""
        if not (self.running and config.get("camera.aware", True)) or self._scene_busy:
            return
        if time.time() - self.scene_ts < float(config.get("camera.interval_s", 30)):
            return
        self._scene_busy = True

        async def go():
            try:
                jpeg = await asyncio.to_thread(self.snapshot, 640, 65)
                if jpeg:
                    self.scene = (await groq.vision(
                        "Obraz z kamerki. Jednym zdaniem (max 25 słów, po polsku): kto jest w kadrze, co robi, ważne przedmioty, nastrój.",
                        jpeg, max_tokens=80)).strip()
                    self.scene_ts = time.time()
            except Exception as e:  # noqa: BLE001
                log.warning("camera scene: %s", e)
            finally:
                self._scene_busy = False

        self.brain._spawn(go())

    def situational(self) -> str:
        if not self.running:
            return ""
        owner = config.get("owner_name", "toNy")
        parts = ["Kamera włączona (masz oczy - look_at_camera)."]
        if self.face:
            parts.append(f"{owner} siedzi przed kamerą.")
        elif self.face_seen and time.time() - self.face_seen > 20:
            parts.append(f"Nie widzisz nikogo przed kamerą od {int((time.time() - self.face_seen) / 60)} min.")
        if self.scene and time.time() - self.scene_ts < 600:
            parts.append(f"Ostatnio w kamerze: {self.scene}")
        return " ".join(parts)


def list_cameras(max_n: int = 5) -> list[dict]:
    """Kamery dostępne w systemie (indeksy OpenCV + nazwy z Windows, jeśli się da)."""
    names: list[str] = []
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             "Get-PnpDevice -PresentOnly -Class Camera,Image -Status OK | Select-Object -ExpandProperty FriendlyName"],
            capture_output=True, text=True, timeout=8, creationflags=0x08000000)
        names = [n.strip() for n in out.stdout.splitlines() if n.strip()]
    except Exception:  # noqa: BLE001
        pass
    res = []
    if cv2 is None:
        return res
    for i in range(max_n):
        cap = cv2.VideoCapture(i, cv2.CAP_DSHOW)
        ok = cap.isOpened()
        cap.release()
        if ok:
            res.append({"id": i, "name": names[i] if i < len(names) else f"Kamera {i}"})
        elif i > 0:
            break
    return res
