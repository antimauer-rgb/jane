// Czat w stylu logu transmisji (nie dymki jak w ChatGPT).
import { core } from "../core";
import { h, svg, I } from "./dom";

const time = (ts?: number) => new Date(ts ? ts * 1000 : Date.now()).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });

export class Chat {
  el: HTMLElement;
  private log: HTMLElement;
  private body: HTMLElement;
  private input: HTMLTextAreaElement;
  private live: HTMLElement | null = null;
  private loaded = false;

  constructor() {
    this.log = h("div", { class: "log" });
    this.body = h("div", { class: "body" }, this.log);
    this.input = h("textarea", { rows: "1", placeholder: "> napisz do Jane…" }) as HTMLTextAreaElement;
    this.input.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); this.send(); }
    });
    this.input.addEventListener("input", () => { this.input.style.height = "auto"; this.input.style.height = this.input.scrollHeight + "px"; });
    this.el = h("div", { style: { display: "flex", flexDirection: "column", flex: "1", minHeight: "0" } },
      this.body, h("div", { class: "composer" }, this.input, h("button", { onclick: () => this.send(), title: "Wyślij" }, svg(I.send))));

    core.on("user_message", m => { if (m.source !== "system") this.add("user", m.text, m.speaker, m.speaker === "nieznany"); });
    core.on("jane_delta", m => this.delta(m.text));
    core.on("jane_done", () => { this.live = null; });
    core.on("jane_spontaneous", m => { this.add("jane", m.text); this.live = null; });
    core.on("tool", m => this.sys(toolLabel(m.name, m.args), iconFor(m.name)));
    core.on("memory", m => this.sys("zapamiętane: " + m.content, I.memory, "mem"));
    core.on("approval", m => this.sys(`${m.who} prosi o: ${m.tool}`, I.key, "mem"));
    core.on("reminder", m => this.sys("⏰ " + m.text, I.memory));
    core.on("reflected", () => this.sys("Jane przemyślała waszą relację i zaktualizowała notatki o sobie", I.brain, "mem"));
  }

  focus() { setTimeout(() => this.input.focus(), 60); }

  async loadHistory() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const hist: any[] = await core.req("history", { limit: 60 });
      for (const m of hist) {
        if (m.role === "user") this.add("user", m.content, m.speaker, m.speaker === "nieznany", m.ts, false);
        else this.add("jane", m.content, "Jane", false, m.ts, false);
      }
      if (hist.length) this.sys("— wcześniejsze rozmowy —", I.memory);
    } catch { this.loaded = false; }
  }

  private send() {
    const t = this.input.value.trim();
    if (!t) return;
    core.send("text", { text: t });
    this.input.value = "";
    this.input.style.height = "auto";
  }

  private scroll() { requestAnimationFrame(() => (this.body.scrollTop = this.body.scrollHeight)); }

  add(kind: "user" | "jane", text: string, who?: string, stranger = false, ts?: number, anim = true) {
    const m = h("div", { class: `msg ${kind}${stranger ? " stranger" : ""}` },
      h("div", { class: "who", style: kind === "user" ? { justifyContent: "flex-end" } : {} },
        h("span", {}, kind === "jane" ? "JANE" : (who || "toNy")), h("span", {}, time(ts))),
      h("div", { class: "txt" }, text));
    if (!anim) m.style.animation = "none";
    this.log.append(m);
    this.scroll();
    return m;
  }

  private delta(t: string) {
    if (!this.live) this.live = this.add("jane", "").querySelector(".txt") as HTMLElement;
    this.live.textContent += t;
    this.scroll();
  }

  sys(text: string, icon = I.app, cls = "") {
    this.log.append(h("div", { class: `msg sys ${cls}` }, svg(icon), h("span", {}, text)));
    this.scroll();
  }
}

export function iconFor(name: string) {
  if (/search|web|url|page|weather/.test(name)) return I.web;
  if (/screen|look|selected|watch/.test(name)) return I.eye;
  if (/powershell/.test(name)) return I.shell;
  if (/memory|remember|recall|forget/.test(name)) return I.memory;
  if (/map/.test(name)) return I.map;
  if (/skill/.test(name)) return I.skill;
  if (/person|permission|approve/.test(name)) return I.user;
  return I.app;
}

function toolLabel(name: string, args: any) {
  const a = args || {};
  const v = a.name || a.query || a.url || a.place || a.command || a.question || a.action || a.text || a.content || "";
  return `▸ ${name}${v ? ": " + String(v).slice(0, 80) : ""}`;
}
