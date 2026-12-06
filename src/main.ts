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
const panelHost = h("div", { id: "panel" });
const canvas = h("canvas");
const stageEl = h("div", { id: "stage" }, canvas, h("div", { id: "drag", "data-tauri-drag-region": "" }));
app.append(panelHost, stageEl);

const STATE_LABEL: Record<string, string> = {
  booting: "inicjalizacja", idle: "online", listening: "słucham", transcribing: "rozumiem", thinking: "myślę",
  working: "działam", speaking: "mówię",
};

// ---------- HUD ----------
const status = h("div", { id: "status" }, h("i", { class: "dot" }), h("span", {}, "JANE"), h("span", { class: "lbl" }, "…"));
const subs = h("div", { id: "subs" });
const heard = h("div", { id: "heard" });
const toasts = h("div", { id: "toasts" });
const offline = h("div", { id: "offline" }, "ŁĄCZĘ Z RDZENIEM…");
const ring = h("div", { html: `<svg id="hudring" viewBox="0 0 200 200">
  <circle cx="100" cy="100" r="96" stroke-width=".6" opacity=".5"/>
  <circle class="spin" cx="100" cy="100" r="88" stroke-width="1.2" stroke-dasharray="2 6"/>
  <circle class="spin2" cx="100" cy="100" r="80" stroke-width="2" stroke-dasharray="60 190" stroke="var(--accent)"/>
  <circle id="lvl" cx="100" cy="100" r="72" stroke-width="2.5" stroke-dasharray="452" stroke-dashoffset="452" transform="rotate(-90 100 100)"/>
</svg>` });
stageEl.append(ring.firstElementChild!, status, subs, heard, toasts, offline);
const lvl = stageEl.querySelector("#lvl") as SVGCircleElement;

const stage = new Stage(canvas);
(window as any).jane = { stage, core };

// ---------- panele ----------
const panels = new Panels(app, panelHost);
const chat = new Chat();
const mapView = new MapView();
const settings = new Settings();
panels.register({ id: "chat", title: "Transmisja", sub: "// jane ⇄ toNy", build: () => chat.el, onShow: () => { chat.loadHistory(); chat.focus(); } });
panels.register({ id: "map", title: "Mapa", sub: "// geo", build: () => mapView.el, onShow: () => mapView.ensure() });
panels.register({ id: "settings", title: "Konfiguracja", sub: "// system", build: () => settings.el, onShow: () => settings.show() });

// ---------- dock ----------
const mk = (icon: string, tip: string, fn: () => void) => h("button", { "data-tip": tip, onclick: fn }, svg(icon));
const bMic = mk(I.mic, "Mikrofon", () => core.send("mute", { value: !muted }));
const bChat = mk(I.chat, "Czat", () => panels.toggle("chat"));
const bMap = mk(I.map, "Mapa", () => panels.toggle("map"));
const bWatch = mk(I.film, "Oglądaj ze mną", () => core.send("watch", { on: !watching }));
const bSet = mk(I.gear, "Ustawienia", () => panels.toggle("settings"));
const bHide = mk(I.min, "Schowaj", () => hideWindow());
const dock = h("div", { id: "dock" }, bMic, bChat, bMap, bWatch, h("div", { class: "sep" }), bSet, bHide);
stageEl.append(dock);
panels.onChange = id => {
  bChat.classList.toggle("on", id === "chat"); bMap.classList.toggle("on", id === "map"); bSet.classList.toggle("on", id === "settings");
  dock.classList.toggle("pinned", !!id);
};

let muted = false, watching = false, subsOn = true;
let settingsCache: any = {};

function setMuted(v: boolean) {
  muted = v;
  bMic.replaceChildren(svg(v ? I.micOff : I.mic));
  bMic.classList.toggle("warn", v);
  status.classList.toggle("muted", v);
  updateStatus();
}
function updateStatus() {
  const st = stage.anim.state;
  (status.querySelector(".lbl") as HTMLElement).textContent = muted ? "wyciszona" : STATE_LABEL[st] || st;
  status.classList.toggle("listening", st === "listening");
  status.classList.toggle("show", st !== "idle" || muted);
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
core.on("wake", () => { stage.anim.setState("listening"); stage.anim.kickGlitch(0.5); updateStatus(); });
core.on("mic", m => {
  stage.anim.micLevel = m.level;
  const lv = stage.anim.state === "listening" || m.speech ? m.level : 0;
  lvl.style.strokeDashoffset = String(452 - 452 * Math.min(1, lv * 1.4));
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
  else if (m.action === "close_panel") panels.close(); else if (["chat", "map", "settings"].includes(m.action)) panels.open(m.action);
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
async function showWindow() { const w = await tauriWindow(); await w?.show(); await w?.setFocus(); }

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
    listen("close-requested", async () => {
      if (settingsCache.general?.run_in_background !== false) hideWindow(); else quitApp();
    });
  }
  let s: any = null;
  for (let i = 0; i < 60 && !core.connected; i++) await new Promise(r => setTimeout(r, 250));
  if (core.connected) { s = await core.req("hello").catch(() => null); if (s) applySettings(s.settings); }
  else offline.classList.add("show");

  const w = await tauriWindow();
  const hidden = s?.settings?.general?.start_hidden;
  if (w && !hidden) await w.show();
  registerHotkeys();

  const custom = (await loadAvatarFile()) || (await bundledAvatar());
  if (custom) { try { await stage.useModel(custom); } catch { /* zostaje proceduralna */ } }

  await boot(s?.settings?.general?.boot_animation === false);
  stage.materialize(2.4);
  updateStatus();
})();
