import "./styles.css";
import { core, inTauri, tauriWindow, quitApp } from "./core";
import { Stage } from "./avatar/stage";
import { bundledAvatar, loadAvatarFile, saveAvatarFile } from "./avatar/model";
import { boot } from "./ui/boot";
import { h, svg, I } from "./ui/dom";
import { Panels } from "./ui/panels";
import { Chat } from "./ui/chat";
import { MapView } from "./ui/map";
import { Settings } from "./ui/settings";

if (!inTauri) document.documentElement.classList.add("browser");
const app = document.getElementById("app")!;

const STATE_LABEL: Record<string, string> = {
  booting: "budzę się", idle: "jestem", listening: "słucham", transcribing: "łapię", thinking: "myślę",
  working: "ogarniam", speaking: "mówię",
};

// ---------- pasek tytułu (własne okno) ----------
const status = h("div", { id: "status" }, h("i", { class: "dot" }), h("span", { class: "lbl" }, "…"));
const bMaxW = h("button", { class: "wb", title: "Maksymalizuj", onclick: async () => { const w = await tauriWindow(); await w?.toggleMaximize(); syncMax(); } }, svg(I.max));
const titlebar = h("div", { id: "titlebar", "data-tauri-drag-region": "" },
  h("div", { class: "brand", "data-tauri-drag-region": "" }, h("i", { class: "orb" }), h("b", {}, "Jane"), status),
  h("div", { class: "wbtns" },
    h("button", { class: "wb", title: "Do zasobnika", onclick: () => hideWindow() }, svg(I.tray)),
    h("button", { class: "wb", title: "Minimalizuj", onclick: async () => (await tauriWindow())?.minimize() }, svg(I.min)),
    bMaxW,
    h("button", { class: "wb close", title: "Zamknij", onclick: () => closeWindow() }, svg(I.close))));
async function syncMax() {
  const w = await tauriWindow(); if (!w) return;
  const m = await w.isMaximized();
  bMaxW.replaceChildren(svg(m ? I.restore : I.max));
  document.documentElement.classList.toggle("maximized", m);
}
titlebar.addEventListener("dblclick", e => { if ((e.target as HTMLElement).closest(".wbtns")) return; tauriWindow().then(w => w?.toggleMaximize()).then(syncMax); });

const panelHost = h("div", { id: "panel" });
const canvas = h("canvas");
const stageEl = h("div", { id: "stage" }, h("div", { class: "glow" }), canvas);
app.append(titlebar, h("main", {}, stageEl, panelHost));

// ---------- HUD ----------
const subs = h("div", { id: "subs" });
const heard = h("div", { id: "heard" });
const toasts = h("div", { id: "toasts" });
const offline = h("div", { id: "offline" }, "łączę się z rdzeniem…");
stageEl.append(subs, heard, toasts, offline);

const stage = new Stage(canvas);
(window as any).jane = { stage, core };

// ---------- panele ----------
const panels = new Panels(app, panelHost);
const chat = new Chat();
const mapView = new MapView();
const settings = new Settings();
panels.register({ id: "chat", title: "Rozmowa", sub: "ty i Jane", build: () => chat.el, onShow: () => { chat.loadHistory(); chat.focus(); } });
panels.register({ id: "map", title: "Mapa", sub: "gdzie, co, jak daleko", build: () => mapView.el, onShow: () => mapView.ensure() });
panels.register({ id: "settings", title: "Ustawienia", sub: "jak ma działać Jane", build: () => settings.el, onShow: () => settings.show() });

// ---------- dock ----------
const mk = (icon: string, tip: string, fn: () => void) => h("button", { "data-tip": tip, onclick: fn }, svg(icon));
const bChat = mk(I.chat, "Czat", () => panels.toggle("chat"));
const bMap = mk(I.map, "Mapa", () => panels.toggle("map"));
const bCam = mk(I.cam, "Oczy (kamera)", () => toggleCamera());
const bWatch = mk(I.film, "Oglądaj ze mną", () => core.send("watch", { on: !watching }));
const bSet = mk(I.gear, "Ustawienia", () => panels.toggle("settings"));
const micRing = h("div", { html: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29"/><circle id="lvl" cx="32" cy="32" r="29" stroke-dasharray="182" stroke-dashoffset="182" transform="rotate(-90 32 32)"/></svg>` });
const bMic = h("button", { class: "mic", "data-tip": "Mikrofon", onclick: () => core.send("mute", { value: !muted }) }, micRing.firstElementChild!, h("span", { class: "mi" }, svg(I.mic)));
const dock = h("div", { id: "dock" }, bChat, bMap, bCam, bMic, bWatch, bSet);
stageEl.append(dock);
const lvl = dock.querySelector("#lvl") as SVGCircleElement;
panels.onChange = id => {
  bChat.classList.toggle("on", id === "chat"); bMap.classList.toggle("on", id === "map"); bSet.classList.toggle("on", id === "settings");
};
// ---------- oczy (kamera) ----------
let cameraOn = false;
const eyesImg = h("img", { alt: "" }) as HTMLImageElement;
const eyesFace = h("div", { class: "face" });
const eyesCap = h("div", { class: "cap" }, "Widzę cię");
const eyesBox = h("div", { id: "eyes" }, eyesImg, eyesFace, h("div", { class: "rec" }, h("i"), "oczy Jane"), eyesCap,
  h("button", { class: "x", title: "Schowaj podgląd (kamera dalej działa)", onclick: () => showEyes(false) }, svg(I.close)));
stageEl.append(eyesBox);
function showEyes(v: boolean) {
  eyesBox.classList.toggle("on", v);
  core.send("camera_preview", { on: v });
}
async function toggleCamera() {
  if (cameraOn && !eyesBox.classList.contains("on")) { showEyes(true); return; }
  const r = await core.req("camera", { on: !cameraOn }).catch(() => null);
  if (r && !r.ok) toast("Kamera", "Brakuje modułu kamery w rdzeniu.", { err: true });
}
function setCamera(on: boolean, err?: string) {
  cameraOn = on;
  bCam.classList.toggle("on", on);
  showEyes(on);
  if (!on) { stage.anim.face = null; eyesFace.style.display = "none"; }
  if (err) toast("Kamera", err, { err: true, ms: 8000 });
}
core.on("camera", m => setCamera(!!m.on, m.error));
core.on("camera_frame", m => {
  eyesImg.src = "data:image/jpeg;base64," + m.jpeg;
  if (m.face) {
    // face: x,y w -1..1 (z perspektywy Jane), size 0..1 - podgląd jest lustrzany jak w lusterku
    const [fx, fy, fs] = m.face;
    const w = fs * 100, hh = fs * 100 * 16 / 9;
    Object.assign(eyesFace.style, { display: "block", width: w + "%", height: hh + "%",
      left: (50 + fx * 50 - w / 2) + "%", top: (50 - fy * 50 - hh / 2) + "%" });
    eyesCap.textContent = "Widzę cię";
  } else { eyesFace.style.display = "none"; eyesCap.textContent = "Gdzie jesteś?"; }
});
core.on("face", m => { stage.anim.face = m.x === null || m.x === undefined ? null : { x: m.x, y: m.y }; });

let muted = false, watching = false, subsOn = true;
let settingsCache: any = {};

function setMuted(v: boolean) {
  muted = v;
  bMic.querySelector(".mi")!.replaceChildren(svg(v ? I.micOff : I.mic));
  bMic.classList.toggle("warn", v);
  status.classList.toggle("muted", v);
  updateStatus();
}
function updateStatus() {
  const st = stage.anim.state;
  (status.querySelector(".lbl") as HTMLElement).textContent = muted ? "wyciszona" : STATE_LABEL[st] || st;
  status.classList.toggle("listening", st === "listening");
  document.body.dataset.state = st;
}

function toast(title: string, body: string | HTMLElement, opts: { err?: boolean; ms?: number; buttons?: [string, () => void, string?][] } = {}) {
  const t = h("div", { class: "toast" + (opts.err ? " err" : "") }, h("div", { class: "t" }, title), typeof body === "string" ? h("div", {}, body) : body);
  if (opts.buttons) t.append(h("div", { class: "row" }, ...opts.buttons.map(([l, fn, c]) => h("button", { class: c || "", onclick: () => { fn(); close(); } }, l))));
  const close = () => { t.classList.add("out"); setTimeout(() => t.remove(), 350); };
  toasts.append(t);
  if (opts.ms !== 0) setTimeout(close, opts.ms || 5000);
  return close;
}

// ---------- napisy ----------
let subsTimer: any;
function showSubs(text: string) {
  if (!subsOn) return;
  clearTimeout(subsTimer);
  subs.classList.remove("fade");
  const words = text.split(/(\s+)/);
  subs.replaceChildren(...words.map((w, i) => h("span", { class: "w", style: { animationDelay: `${i * 0.035}s` } }, w)));
  subsTimer = setTimeout(() => subs.classList.add("fade"), Math.max(2500, text.length * 70));
}

// ---------- zdarzenia z rdzenia ----------
core.on("connected", async () => {
  offline.classList.remove("show");
  const s = await core.req("hello");
  settings.setSnapshot(s);
  applySettings(s.settings);
  stage.anim.setState(s.state);
  updateStatus();
  watching = s.watch; bWatch.classList.toggle("on", watching);
  if (s.camera) setCamera(true);
  if (!s.settings._secrets.groq_api_key) {
    toast("Pierwsze uruchomienie", "Wklej darmowy klucz Groq w Ustawieniach → Mózg, żebym mogła myśleć.", { ms: 0, buttons: [["Otwórz ustawienia", () => { panels.open("settings").then(() => settings.show("brain")); }]] });
  } else if (!s.has_owner_voice) {
    toast("Poznajmy się", "Naucz mnie swojego głosu - wtedy tylko ty masz pełny dostęp.", { ms: 12000, buttons: [["Trening głosu", () => { panels.open("settings").then(() => settings.show("people")); }]] });
  }
});
core.on("disconnected", () => offline.classList.add("show"));
core.on("core_down", () => { offline.textContent = "RDZEŃ SIĘ RESTARTUJE…"; offline.classList.add("show"); });
core.on("core_log", m => { console.warn("[core]", m.line); if (!core.connected) { offline.textContent = m.line; offline.classList.add("show"); } });
core.on("core_setup", m => { offline.textContent = m.message.toUpperCase(); offline.classList.add("show"); });
core.on("state", m => { stage.anim.setState(m.state); updateStatus(); });
core.on("wake", () => {
  stage.anim.setState("listening"); updateStatus();
  bMic.classList.remove("woke"); void bMic.offsetWidth; bMic.classList.add("woke");
});
core.on("mic", m => {
  stage.anim.micLevel = m.level;
  const lv = stage.anim.state === "listening" || m.speech ? m.level : 0;
  lvl.style.strokeDashoffset = String(182 - 182 * Math.min(1, lv * 1.4));
});
core.on("speak_start", m => { stage.anim.speak(m.open, m.wide, m.fps, m.dur); if (m.mood) stage.anim.setMood(m.mood); showSubs(m.text); });
core.on("speak_end", m => { if (m.interrupted) stage.anim.stopSpeaking(); });
core.on("mood", m => stage.anim.setMood(m.mood));
core.on("heard", m => {
  heard.replaceChildren(h("b", { class: m.known ? "" : "stranger" }, (m.speaker || "nieznany") + ": "), m.text);
  heard.style.opacity = "1";
  setTimeout(() => (heard.style.opacity = "0"), 4000);
});
core.on("map", m => { panels.open("map").then(() => { mapView.ensure(); mapView.show(m); }); });
core.on("ui", m => {
  if (m.action === "show") showWindow(); else if (m.action === "hide") hideWindow();
  else if (m.action === "close_panel") panels.close(); else if (m.action === "camera") showEyes(true); else if (["chat", "map", "settings"].includes(m.action)) panels.open(m.action);
});
core.on("watch", m => { watching = m.on; bWatch.classList.toggle("on", m.on); toast("Tryb oglądania", m.on ? "Siedzę obok. Popcorn?" : "Koniec seansu.", { ms: 2500 }); });
core.on("settings", m => applySettings(m.settings));
core.on("error", m => toast("Błąd · " + m.where, m.message, { err: true, ms: 7000 }));
core.on("approval", m => toast("Prośba o zgodę", `${m.who} chce: ${m.tool} ${JSON.stringify(m.args)}`, { ms: 30000, buttons: [
  ["Zgoda", () => core.send("text", { text: "Tak, zgadzam się." })], ["Nie", () => core.send("text", { text: "Nie, nie zgadzam się." }), "no"]] }));
core.on("reminder", m => toast("Przypomnienie", m.text, { ms: 15000 }));
core.on("download", m => { if (m.done) toast("Pobrano", m.model, { ms: 2500 }); });

function applySettings(s: any) {
  settingsCache = s;
  setMuted(!!s.mic?.muted);
  subsOn = s.general?.subtitles !== false;
  if (typeof s.general?.hologram_hue === "number" && s.general.hologram_hue !== stage.hue) stage.setHue(s.general.hologram_hue);
  tauriWindow().then(w => w?.setAlwaysOnTop(!!s.general?.always_on_top));
}

// ---------- okno ----------
async function hideWindow() { const w = await tauriWindow(); await w?.hide(); }
async function showWindow() { const w = await tauriWindow(); if (!w) return; await w.unminimize(); await w.show(); await w.setFocus(); }
async function closeWindow() { if (settingsCache.general?.run_in_background !== false) hideWindow(); else quitApp(); }
window.addEventListener("resize", () => syncMax());

settings.hooks.onHue = v => stage.setHue(v);
settings.hooks.onAlwaysOnTop = v => tauriWindow().then(w => w?.setAlwaysOnTop(v));
settings.hooks.onAvatar = async f => {
  try {
    const buf = f ? await f.arrayBuffer() : null;
    await stage.useModel(buf);
    await saveAvatarFile(buf);
    toast("Wygląd", f ? "Nowe ciało, kto to?" : "Wróciłam do siebie.", { ms: 3000 });
  } catch (e: any) { toast("Model 3D", "Nie udało się wczytać: " + e.message, { err: true }); }
};
settings.hooks.onAutostart = async v => {
  if (!inTauri) return;
  const a = await import("@tauri-apps/plugin-autostart");
  v ? await a.enable() : await a.disable();
};

let registered: string[] = [];
async function registerHotkeys() {
  if (!inTauri) return;
  const gs = await import("@tauri-apps/plugin-global-shortcut");
  for (const k of registered) { try { await gs.unregister(k); } catch { /* */ } }
  registered = [];
  const hk = settingsCache.hotkeys || {};
  const reg = async (key: string, fn: (state: "Pressed" | "Released") => void) => {
    if (!key) return;
    try { await gs.register(key, e => fn(e.state)); registered.push(key); }
    catch (e) { toast("Skrót", `Nie mogę zarejestrować ${key}`, { err: true }); }
  };
  await reg(hk.toggle_window, async st => {
    if (st !== "Pressed") return;
    const w = await tauriWindow(); if (!w) return;
    (await w.isVisible()) ? w.hide() : showWindow();
  });
  await reg(hk.toggle_mic, st => { if (st === "Pressed") core.send("mute", { value: !muted }); });
  await reg(hk.push_to_talk, st => core.send("ptt", { value: st === "Pressed" }));
}
settings.hooks.onHotkeys = () => registerHotkeys();

// ---------- start ----------
(async () => {
  await core.start();
  if (inTauri) {
    const { listen } = await import("@tauri-apps/api/event");
    listen<string>("tray", e => {
      if (e.payload === "mute") core.send("mute", { value: !muted });
      if (e.payload === "chat") panels.open("chat");
    });
    listen("close-requested", () => closeWindow());
  }
  let s: any = null;
  for (let i = 0; i < 60 && !core.connected; i++) await new Promise(r => setTimeout(r, 250));
  if (core.connected) { s = await core.req("hello").catch(() => null); if (s) applySettings(s.settings); }
  else offline.classList.add("show");

  const w = await tauriWindow();
  syncMax();
  const hidden = s?.settings?.general?.start_hidden;
  if (w && !hidden) await w.show();
  registerHotkeys();

  const custom = (await loadAvatarFile()) || (await bundledAvatar());
  if (custom) { try { await stage.useModel(custom); } catch { /* zostaje proceduralna */ } }

  await boot(s?.settings?.general?.boot_animation === false);
  stage.materialize(2.4);
  updateStatus();
})();
