// Ustawienia Jane.
import { core, inTauri, restartCore } from "../core";
import { h, svg, I } from "./dom";

type S = any;
let S_: S = {};
let snap: any = {};

const get = (path: string) => path.split(".").reduce((o, k) => (o ? o[k] : undefined), S_);
function patchOf(path: string, value: any) {
  const keys = path.split("."); const root: any = {}; let cur = root;
  keys.forEach((k, i) => { if (i === keys.length - 1) cur[k] = value; else cur = cur[k] = {}; });
  return root;
}
const save = (path: string, value: any) => core.send("settings_update", { patch: patchOf(path, value) });

function field(label: string, control: HTMLElement, hint?: string) {
  return h("div", { class: "field" }, h("label", {}, label), control, hint ? h("div", { class: "hint" }, hint) : null);
}
function toggle(path: string, onChange?: (v: boolean) => void) {
  const t = h("button", { class: "toggle" + (get(path) ? " on" : "") });
  t.onclick = () => { const v = !t.classList.contains("on"); t.classList.toggle("on", v); save(path, v); onChange?.(v); };
  return t;
}
function range(path: string, min: number, max: number, step: number, fmt = (v: number) => v.toFixed(2), onInput?: (v: number) => void) {
  const out = h("output", {}, fmt(Number(get(path) ?? min)));
  const r = h("input", { type: "range", min, max, step, value: get(path) ?? min }) as HTMLInputElement;
  r.oninput = () => { out.textContent = fmt(Number(r.value)); onInput?.(Number(r.value)); };
  r.onchange = () => save(path, Number(r.value));
  return h("div", { class: "range" }, r, out);
}
function select(path: string, opts: [string, string][], onChange?: (v: string) => void) {
  const s = h("select", {}, ...opts.map(([v, l]) => h("option", { value: v, selected: String(get(path) ?? "") === v }, l))) as HTMLSelectElement;
  s.onchange = () => { const v = s.value === "" ? null : s.value; save(path, isNaN(Number(v)) || v === null ? v : Number(v)); onChange?.(s.value); };
  return s;
}
function text(path: string, placeholder = "") {
  const i = h("input", { type: "text", value: get(path) ?? "", placeholder }) as HTMLInputElement;
  i.onchange = () => save(path, i.value.trim());
  return i;
}
function secret(key: string, placeholder: string, after?: (r: any) => void) {
  const i = h("input", { type: "password", placeholder: snap.settings?._secrets?.[key] ? "•••••••• (zapisany)" : placeholder }) as HTMLInputElement;
  i.onchange = async () => {
    const r = await core.req("secret", { key, value: i.value.trim() });
    i.value = ""; i.placeholder = "•••••••• (zapisany)";
    after?.(r);
  };
  return i;
}
const sec = (title: string, ...kids: (HTMLElement | null)[]) => h("div", { class: "sec" }, h("h3", {}, title), ...kids);

// ---------------- zakładki ----------------
const TABS: [string, string, string, () => Promise<HTMLElement> | HTMLElement][] = [
  ["general", "Ogólne", I.power, tGeneral],
  ["brain", "Mózg i osobowość", I.brain, tBrain],
  ["voice", "Głos", I.voice, tVoice],
  ["mic", "Mikrofon", I.mic, tMic],
  ["people", "Ludzie i rozpoznawanie głosu", I.user, tPeople],
  ["screen", "Ekran", I.eye, tScreen],
  ["camera", "Kamera (oczy Jane)", I.cam, tCamera],
  ["memory", "Pamięć", I.memory, tMemory],
  ["skills", "Umiejętności", I.skill, tSkills],
  ["integrations", "Integracje", I.plug, tIntegrations],
  ["look", "Wygląd", I.palette, tLook],
  ["hotkeys", "Skróty", I.key, tHotkeys],
];

export class Settings {
  el: HTMLElement;
  private body = h("div", { class: "tabbody" });
  private tabs = h("div", { class: "tabs" });
  private cur = "general";
  hooks: { onHue?: (v: number) => void; onAvatar?: (f: File | null) => void; onHotkeys?: () => void; onAlwaysOnTop?: (v: boolean) => void;
    onAutostart?: (v: boolean) => void } = {};

  constructor() {
    for (const [id, label, icon] of TABS) {
      const b = h("button", { title: label, "data-id": id, onclick: () => this.show(id) }, svg(icon));
      this.tabs.append(b);
    }
    this.el = h("div", { class: "settings" }, this.tabs, this.body);
    core.on("settings", m => { S_ = m.settings; snap.settings = m.settings; });
    core.on("people_changed", () => { if (this.cur === "people") this.show("people"); });
  }

  setSnapshot(s: any) { snap = s; S_ = s.settings; }

  async show(id = this.cur) {
    this.cur = id;
    this.tabs.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.getAttribute("data-id") === id));
    const def = TABS.find(t => t[0] === id)!;
    try { snap = await core.req("hello"); S_ = snap.settings; } catch { /* offline */ }
    const content = await def[3].call(this);
    this.body.replaceChildren(h("div", { class: "tabin" }, h("div", { class: "tabtitle" }, def[1]), content));
  }
}

function tGeneral(this: Settings) {
  return h("div", {},
    sec("Ty",
      field("Jak Jane ma się do ciebie zwracać", text("owner_name"), "Tylko ta osoba (po głosie) ma pełny dostęp."),
      field("Język rozpoznawania mowy", select("language", [["auto", "Automatycznie (PL/EN)"], ["pl", "Polski"], ["en", "English"]]))),
    sec("Uruchamianie",
      field("Uruchamiaj z Windowsem", toggle("general.autostart", v => this.hooks.onAutostart?.(v))),
      field("Działanie w tle", toggle("general.run_in_background"), "Zamknięcie okna chowa Jane do zasobnika - dalej słucha."),
      field("Startuj schowana", toggle("general.start_hidden")),
      field("Przywitanie po starcie", toggle("general.greet_on_start")),
      field("Zawsze na wierzchu", toggle("general.always_on_top", v => this.hooks.onAlwaysOnTop?.(v)))),
    sec("Rdzeń",
      h("div", { class: "row" },
        h("button", { class: "btn", onclick: () => restartCore() }, "Restart rdzenia"),
        h("span", { class: "muted" }, `Narzędzi: ${snap.tools ?? "?"} · wspomnień: ${snap.stats?.memories ?? "?"} · wiadomości: ${snap.stats?.messages ?? "?"}`))),
  );
}

async function tBrain(this: Settings) {
  let models: string[] = snap.groq_models || [];
  const opts = (role: string, filter: (m: string) => boolean) =>
    [["auto", "Automatycznie"] as [string, string], ...models.filter(filter).map(m => [m, m] as [string, string])];
  const status = h("span", { class: "muted" }, snap.settings?._secrets?.groq_api_key ? `✓ połączono · ${models.length} modeli` : "brak klucza");
  const wrap = h("div", {});
  const render = () => wrap.replaceChildren(
    sec("Groq (silnik pod maską)",
      field("Klucz API Groq", secret("groq_api_key", "gsk_…", r => {
        if (r?.ok) { models = r.models; status.textContent = `✓ połączono · ${models.length} modeli`; render(); }
        else status.textContent = "✗ " + (r?.error || "błąd");
      }), "Darmowy klucz: console.groq.com → API Keys. Jane mówi sama za siebie - Groq tylko myśli."),
      h("div", { style: { padding: "6px 0" } }, status),
      field("Model rozmowy", select("brain.chat_model", opts("chat", m => !/whisper|guard|tts|orpheus|playai/.test(m)))),
      field("Model szybki (pamięć)", select("brain.fast_model", opts("fast", m => !/whisper|guard|tts/.test(m)))),
      field("Model wizji (ekran)", select("brain.vision_model", opts("vision", m => /llama-4|vision|scout|maverick/.test(m)))),
      field("Wyszukiwanie w sieci", select("brain.search_model", opts("search", m => /compound/.test(m)))),
      field("Rozpoznawanie mowy", select("brain.stt_model", opts("stt", m => /whisper/.test(m))))),
    sec("Osobowość",
      field("Czarny humor", range("brain.humor", 0, 1, 0.05)),
      field("Flirt", range("brain.flirt", 0, 1, 0.05)),
      field("Gadatliwość", range("brain.verbosity", 0, 1, 0.05)),
      field("Kreatywność (temperatura)", range("brain.temperature", 0.2, 1.3, 0.05)),
      field("Samorozwój", toggle("brain.self_improve"), "Co kilkanaście rozmów Jane przemyśla waszą relację i poprawia swoje notatki o sobie; może też pisać sobie nowe umiejętności."),
      field("Dostęp do PowerShell", toggle("brain.allow_shell"), "Pełna kontrola nad komputerem (tylko dla ciebie)."),
      h("div", { class: "row", style: { marginTop: "10px" } }, h("button", { class: "btn", onclick: async (e: any) => {
        e.target.textContent = "Myśli…"; await core.req("reflect", {}, 90000); e.target.textContent = "Gotowe ✓"; } }, "Refleksja teraz"))),
  );
  render();
  return wrap;
}

function tVoice(this: Settings) {
  const voices = snap.models || {};
  const vopts = (lang: string) => Object.entries<any>(voices).filter(([k]) => k.startsWith(`tts-${lang}`))
    .map(([k, v]) => [k, v.label + (v.ready ? "" : " (do pobrania)")] as [string, string]);
  const dl = (id: string) => voices[id]?.ready ? null : h("button", { class: "btn", onclick: async (e: any) => {
    e.target.textContent = "Pobieram…"; await core.req("download_model", { model: id }, 600000); this.show("voice"); } }, "Pobierz");
  const chirp = ["Leda", "Aoede", "Kore", "Zephyr", "Callirrhoe", "Despina", "Erinome", "Laomedeia", "Pulcherrima", "Achernar", "Autonoe", "Sulafat", "Vindemiatrix", "Gacrux"];
  const gopts = (loc: string) => chirp.map(n => [`${loc}-Chirp3-HD-${n}`, n + (n === "Leda" ? " (młodzieńczy)" : "")] as [string, string]);
  return h("div", {},
    sec("Silnik głosu",
      field("Źródło", select("voice.provider", [["piper", "Offline (Piper, darmowy, CPU)"], ["google", "Google Chirp 3 HD (najbardziej naturalny)"]], () => this.show("voice")),
        "Chirp 3 HD brzmi jak prawdziwa dziewczyna. Potrzebuje klucza Google Cloud (Text-to-Speech API, jest darmowy limit miesięczny). Bez internetu Jane wraca do głosu offline."),
      get("voice.provider") === "google" ? field("Klucz Google Cloud", secret("google_tts_key", "AIza…")) : null,
      get("voice.provider") === "google" ? field("Głos PL (Chirp 3 HD)", select("voice.google_pl", gopts("pl-PL"))) : null,
      get("voice.provider") === "google" ? field("Głos EN (Chirp 3 HD)", select("voice.google_en", gopts("en-US"))) : null),
    sec("Głos offline",
      field("Polski", select("voice.pl", vopts("pl"))),
      field("Angielski", select("voice.en", vopts("en"))),
      field("Wysokość (młodszy głos)", range("voice.pitch", -2, 4, 0.5, v => (v > 0 ? "+" : "") + v.toFixed(1)), "Półtony. +1…+2 brzmi na ok. 20 lat, wyżej robi się kreskówkowo.")),
    sec("Brzmienie",
      field("Tempo", range("voice.speed", 0.7, 1.5, 0.05)),
      field("Głośność", range("voice.volume", 0, 1, 0.05)),
      h("div", { class: "row", style: { marginTop: "10px" } },
        h("button", { class: "btn", onclick: () => core.send("test_voice", { lang: "pl" }) }, "▶ Test PL"),
        h("button", { class: "btn", onclick: () => core.send("test_voice", { lang: "en" }) }, "▶ Test EN"))),
    sec("Dostępne głosy",
      ...Object.entries<any>(voices).filter(([k]) => k.startsWith("tts")).map(([k, v]) =>
        field(v.label, dl(k) || h("span", { class: "muted" }, "✓ gotowy")))),
  );
}

async function tMic(this: Settings) {
  let devs: any = { inputs: [], outputs: [] };
  try { devs = await core.req("devices"); } catch { /* */ }
  const meter = h("div", { class: "meter" }, h("i"));
  const off = core.on("mic", m => { (meter.firstChild as HTMLElement).style.width = Math.round(m.level * 100) + "%"; });
  setTimeout(() => { if (!meter.isConnected) off(); }, 60000);
  const badge = h("span", { class: "wakebadge" }, h("i"), "powiedz „Jane”…");
  const offW = core.on("wake", () => {
    badge.classList.add("hit"); badge.lastChild!.textContent = "usłyszałam „Jane” ✓";
    setTimeout(() => { badge.classList.remove("hit"); badge.lastChild!.textContent = "powiedz „Jane”…"; }, 2500);
  });
  setTimeout(() => { if (!badge.isConnected) offW(); }, 60000);
  return h("div", {},
    sec("Wejście",
      field("Mikrofon", select("mic.device", [["", "Domyślny systemowy"], ...devs.inputs.map((d: any) => [String(d.id), d.name] as [string, string])])),
      field("Poziom", meter),
      field("Wyciszony", toggle("mic.muted"))),
    sec("Słowo budzące",
      field("Test „Jane” (czyt. dżejn)", badge, "Działa offline, cały czas. Możesz też: „Hey Jane”, „OK Jane”. Gdy reaguje za słabo, podnieś „Czułość na Jane” poniżej.")),
    sec("Responsywność",
      field("Czułość na „Jane”", range("mic.wake_sensitivity", 0, 1, 0.05), "Wyżej = łatwiej ją zawołać (ale więcej fałszywych pobudek)."),
      field("Cisza kończąca wypowiedź", range("mic.silence_ms", 300, 1600, 50, v => v + "ms"), "Krócej = szybsza reakcja, dłużej = możesz robić pauzy."),
      field("Rozmowa bez „Jane” przez", range("mic.followup_s", 0, 30, 1, v => v + "s"), "Po jej odpowiedzi możesz mówić dalej bez wołania jej po imieniu."),
      field("Przerywanie („Jane!” gdy mówi)", toggle("mic.barge_in"))),
    sec("Wyjście",
      field("Głośniki", select("voice.output_device", [["", "Domyślne"], ...devs.outputs.map((d: any) => [String(d.id), d.name] as [string, string])]))),
  );
}

async function tPeople(this: Settings) {
  const people: any[] = await core.req("people").catch(() => []);
  const perms: Record<string, string> = snap.perms || {};
  const wrap = h("div", {});
  const enrollBox = h("div");

  const startEnroll = async (name: string, reset: boolean) => {
    const r = await core.req("enroll_start", { name, reset });
    const phrases: string[] = r.phrases;
    const segs = h("div", { class: "segs" }, ...phrases.map(() => h("i")));
    const phrase = h("div", { class: "phrase" }, phrases[0]);
    const info = h("div", { class: "muted" }, "Przeczytaj zdanie na głos, normalnie jak do niej mówisz.");
    const box = h("div", { class: "card enroll" }, h("div", { class: "muted", style: { letterSpacing: ".2em", fontFamily: "var(--mono)", fontSize: "10px" } }, `TRENING GŁOSU · ${name.toUpperCase()}`),
      phrase, segs, info, h("button", { class: "btn danger", style: { marginTop: "10px" }, onclick: () => { core.send("enroll_stop"); off(); enrollBox.replaceChildren(); } }, "Przerwij"));
    enrollBox.replaceChildren(box);
    const off = core.on("enroll", m => {
      segs.querySelectorAll("i").forEach((el, i) => el.classList.toggle("ok", i < m.count));
      if (m.status === "too_short") info.textContent = "Za krótko - powiedz całe zdanie.";
      else if (m.status === "ok") { info.textContent = "Mam! Następne:"; phrase.textContent = phrases[m.count % phrases.length]; }
      if (m.done) { off(); phrase.textContent = `Gotowe. Znam już głos: ${m.person}.`; info.textContent = ""; setTimeout(() => this.show("people"), 2500); }
    });
  };

  const owner = people.find(p => p.role === "owner");
  wrap.append(sec("Rozpoznawanie głosu",
    field("Włączone", toggle("speaker_id.enabled"), "Jane rozpoznaje kto mówi. Pełny dostęp ma tylko właściciel."),
    field("Próg pewności", range("speaker_id.threshold", 0.3, 0.8, 0.01), "Wyżej = trudniej się podszyć, ale może cię czasem nie poznać."),
    field("Obcy → pytaj mnie o zgodę", toggle("speaker_id.ask_owner_for_strangers")),
    !snap.has_owner_voice ? h("div", { class: "card", style: { borderColor: "var(--accent)" } },
      h("div", {}, "Jane jeszcze nie zna twojego głosu - na razie każdy jest traktowany jak ty."),
      h("button", { class: "btn big primary", style: { marginTop: "10px" }, onclick: () => startEnroll(owner?.name || "toNy", true) }, "Naucz Jane mojego głosu")) : null,
    enrollBox));

  const list = h("div");
  for (const p of people) {
    const name = h("input", { type: "text", value: p.name, style: { width: "130px" } }) as HTMLInputElement;
    name.onchange = () => core.req("person_update", { pid: p.id, name: name.value.trim() });
    const chips = h("div", { class: "chips" });
    if (p.role !== "owner") {
      const cur = new Set<string>(p.permissions);
      for (const [k, d] of Object.entries(perms)) {
        if (k === "owner") continue;
        const c = h("span", { class: "chip" + (cur.has(k) ? " on" : ""), title: d }, k);
        c.onclick = () => { cur.has(k) ? cur.delete(k) : cur.add(k); c.classList.toggle("on"); core.req("person_update", { pid: p.id, permissions: [...cur] }); };
        chips.append(c);
      }
    } else chips.append(h("span", { class: "chip on" }, "pełny dostęp"));
    list.append(h("div", { class: "card" },
      h("div", { class: "top" }, name, h("span", { class: "role" }, p.role === "owner" ? "właściciel" : "gość"),
        h("span", { class: "muted", style: { marginLeft: "auto" } }, p.voice_samples ? `głos: ${p.voice_samples} próbek` : "brak głosu")),
      chips,
      h("div", { class: "row", style: { marginTop: "8px" } },
        h("button", { class: "btn", onclick: () => startEnroll(p.name, false) }, p.voice_samples ? "Dotrenuj głos" : "Nagraj głos"),
        p.voice_samples ? h("button", { class: "btn", onclick: async () => { await core.req("voice_reset", { pid: p.id }); this.show("people"); } }, "Zresetuj głos") : null,
        p.role !== "owner" ? h("button", { class: "btn danger", onclick: async () => { await core.req("person_delete", { pid: p.id }); this.show("people"); } }, "Usuń") : null)));
  }
  const newName = h("input", { type: "text", placeholder: "Imię nowej osoby" }) as HTMLInputElement;
  wrap.append(sec("Osoby", list,
    h("div", { class: "row" }, newName, h("button", { class: "btn", onclick: async () => {
      if (!newName.value.trim()) return; await core.req("person_add", { name: newName.value.trim() }); this.show("people"); } }, "Dodaj")),
    h("div", { class: "muted", style: { marginTop: "8px" } }, "Gdy ktoś obcy się Jane przedstawi („jestem Kasia”), sama zapamięta jego głos. Uprawnienia możesz też nadawać głosem: „Jane, pozwól Kasi puszczać muzykę”.")));
  return wrap;
}

function tScreen(this: Settings) {
  return h("div", {},
    sec("Świadomość ekranu",
      field("Jane widzi ekran", toggle("screen.aware"), "Wie, jakie okno masz aktywne. Obraz analizuje tylko gdy pytasz („co to jest?”) albo w trybie oglądania."),
      field("Odświeżanie", range("screen.interval_s", 1, 30, 1, v => v + "s"))),
    sec("Wspólne oglądanie",
      field("Co ile patrzy", range("screen.watch_interval_s", 5, 60, 1, v => v + "s")),
      field("Jak często komentuje", range("screen.watch_comment_rate", 0, 1, 0.05)),
      h("div", { class: "row" },
        h("button", { class: "btn", onclick: () => core.send("watch", { on: true }) }, "Włącz oglądanie"),
        h("button", { class: "btn", onclick: () => core.send("watch", { on: false }) }, "Wyłącz"))),
  );
}

async function tMemory(this: Settings) {
  const q = h("input", { type: "text", placeholder: "Szukaj w pamięci…", style: { width: "100%" } }) as HTMLInputElement;
  const list = h("div");
  const selfBox = h("div");
  const load = async () => {
    const items: any[] = await core.req("memories", q.value.trim() ? { query: q.value.trim() } : { limit: 300 });
    const self = items.filter(m => m.kind === "self"), rest = items.filter(m => m.kind !== "self");
    selfBox.replaceChildren(...(self.length ? self.map(row) : [h("div", { class: "muted" }, "Jeszcze nic - pojawi się po kilkunastu rozmowach.")]));
    list.replaceChildren(...(rest.length ? rest.map(row) : [h("div", { class: "muted" }, "Pusto.")]));
  };
  const row = (m: any) => h("div", { class: "mem" }, h("span", { class: "k" }, m.kind), h("span", { class: "c" }, m.content),
    h("button", { title: "Zapomnij", onclick: async (e: any) => { await core.req("memory_delete", { mid: m.id }); e.target.closest(".mem").remove(); } }, svg(I.trash)));
  let tm: any; q.oninput = () => { clearTimeout(tm); tm = setTimeout(load, 250); };
  const add = h("input", { type: "text", placeholder: "Dopisz coś, co Jane ma wiedzieć…", style: { flex: "1" } }) as HTMLInputElement;
  load();
  return h("div", {},
    sec("Jane o sobie i o was", selfBox),
    sec("Wspomnienia", q, h("div", { class: "row", style: { margin: "8px 0" } }, add,
      h("button", { class: "btn", onclick: async () => { if (!add.value.trim()) return; await core.req("memory_add", { content: add.value.trim(), importance: 0.8 }); add.value = ""; load(); } }, "Dodaj")), list));
}

async function tSkills(this: Settings) {
  const skills: any[] = await core.req("skills").catch(() => []);
  return h("div", {}, sec("Umiejętności napisane przez Jane",
    ...(skills.length ? skills.map(s => h("div", { class: "card" },
      h("div", { class: "top" }, h("span", { class: "name" }, s.name), h("span", { class: "role" }, s.perm),
        h("button", { class: "btn danger", style: { marginLeft: "auto" }, onclick: async () => { await core.req("skill_delete", { name: s.name }); this.show("skills"); } }, "Usuń")),
      h("div", { class: "muted", style: { marginTop: "6px" } }, s.description))) :
      [h("div", { class: "muted" }, "Na razie żadnych. Poproś ją o coś, czego nie umie - np. „Jane, naucz się sprawdzać kurs bitcoina” - a napisze sobie nowe narzędzie.")])));
}

function tIntegrations(this: Settings) {
  return h("div", {},
    sec("Poczta (IMAP/SMTP)",
      field("Włączona", toggle("email.enabled")),
      field("Adres / login", text("email.user", "ty@gmail.com")),
      field("Hasło aplikacji", secret("email_password", "hasło aplikacji"), "Gmail: Konto Google → Bezpieczeństwo → Hasła aplikacji. Przechowywane lokalnie w data/secrets.json."),
      field("Serwer IMAP", text("email.imap_host", "imap.gmail.com")),
      field("Serwer SMTP", text("email.smtp_host", "smtp.gmail.com"))),
    sec("Więcej", h("div", { class: "muted" }, "Jane może sama dopisać sobie integracje jako umiejętności (np. Spotify, Discord webhook, kalendarz). Wystarczy ją poprosić.")),
  );
}

function tLook(this: Settings) {
  const file = h("input", { type: "file", accept: ".vrm,.glb,.gltf", style: { display: "none" } }) as HTMLInputElement;
  file.onchange = () => { if (file.files?.[0]) this.hooks.onAvatar?.(file.files[0]); };
  return h("div", {},
    sec("Hologram",
      field("Kolor", range("general.hologram_hue", 0, 360, 1, v => v + "°", v => this.hooks.onHue?.(v))),
      field("Napisy pod hologramem", toggle("general.subtitles")),
      field("Animacja startu", toggle("general.boot_animation"))),
    sec("Model 3D",
      h("div", { class: "muted", style: { marginBottom: "10px" } },
        "Domyślnie Jane to hologram z cząsteczek. Możesz wczytać realistyczny model: .glb z blendshape'ami ARKit (np. avaturn.me - realistyczny awatar ze zdjęć, za darmo) albo .vrm (VRoid Studio). Usta, mruganie, oczy i głowa zostaną podpięte automatycznie."),
      h("div", { class: "row" }, h("button", { class: "btn", onclick: () => file.click() }, "Wczytaj model…"),
        h("button", { class: "btn danger", onclick: () => this.hooks.onAvatar?.(null) }, "Wróć do domyślnej"), file)),
  );
}

function tHotkeys(this: Settings) {
  return h("div", {}, sec("Skróty globalne",
    field("Pokaż / schowaj Jane", text("hotkeys.toggle_window")),
    field("Wycisz mikrofon", text("hotkeys.toggle_mic")),
    field("Mów bez „Jane” (przytrzymaj)", text("hotkeys.push_to_talk")),
    h("div", { class: "row", style: { marginTop: "10px" } }, h("button", { class: "btn", onclick: () => this.hooks.onHotkeys?.() }, "Zastosuj")),
    h("div", { class: "muted", style: { marginTop: "8px" } }, inTauri ? "Format: CommandOrControl+Alt+J, Shift+F9 itd." : "Skróty działają tylko w aplikacji.")));
}

async function tCamera(this: Settings) {
  let cams: { id: number; name: string }[] = [];
  try { cams = (await core.req("cameras", {}, 15000)).cameras || []; } catch { /* */ }
  return h("div", {},
    sec("Oczy Jane",
      field("Kamera włączona", toggle("camera.enabled"), "Jane widzi obraz z kamery: wie, czy jesteś, co trzymasz, jak wyglądasz. Obraz nie jest nigdzie zapisywany - tylko pojedyncze klatki idą do modelu wizji, gdy trzeba."),
      field("Kamera", select("camera.device", (cams.length ? cams : [{ id: 0, name: "Domyślna" }]).map(c => [String(c.id), c.name] as [string, string]))),
      field("Świadomość otoczenia", toggle("camera.aware"), "Co jakiś czas zerka i wie, co się dzieje (np. że pijesz kawę)."),
      field("Co ile zerka", range("camera.interval_s", 10, 180, 5, v => v + "s")),
      field("Patrzy na ciebie", toggle("camera.follow_face"), "Jej wzrok i głowa podążają za twoją twarzą."),
      field("Zauważa, gdy wracasz", toggle("camera.presence"))),
  );
}
