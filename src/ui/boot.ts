// Animacja uruchomienia: rysowane okręgi SVG, dekodowanie nazwy, linie systemowe.
import { h } from "./dom";

const GLYPHS = "!<>-_\\/[]{}—=+*^?#ΛΞΣ01";

function decode(el: HTMLElement, text: string, dur = 900) {
  const t0 = performance.now();
  const tick = () => {
    const k = Math.min(1, (performance.now() - t0) / dur);
    const n = Math.floor(text.length * k);
    el.textContent = text.slice(0, n) + Array.from(text.slice(n)).map(c => c === " " ? " " : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]).join("");
    if (k < 1) requestAnimationFrame(tick);
  };
  tick();
}

export function boot(skip = false): Promise<void> {
  if (skip) return Promise.resolve();
  const circ = (r: number, w: number, delay: number, d = 1.2, dash = "") => {
    const len = 2 * Math.PI * r;
    return `<circle class="draw" cx="150" cy="150" r="${r}" stroke-width="${w}" style="--len:${len};--delay:${delay}s;--d:${d}s" ${dash ? `stroke-dasharray="${dash}"` : ""} transform="rotate(-90 150 150)"/>`;
  };
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const a = (i / 60) * Math.PI * 2, r1 = 138, r2 = i % 5 ? 132 : 126;
    return `<line x1="${150 + Math.cos(a) * r1}" y1="${150 + Math.sin(a) * r1}" x2="${150 + Math.cos(a) * r2}" y2="${150 + Math.sin(a) * r2}" stroke-width="1" opacity="0" style="animation: fadein .05s forwards ${0.4 + i * 0.012}s"/>`;
  }).join("");
  const root = h("div", { id: "boot", html: `
    <style>@keyframes fadein{to{opacity:.7}}</style>
    <svg viewBox="0 0 300 300">
      ${circ(145, 1, 0, 1.4)}${circ(118, 2.5, 0.25, 1.1)}${circ(100, 0.8, 0.5, 1)}${circ(60, 1.5, 0.7, 0.8)}
      <g opacity=".9" stroke="var(--accent)">${circ(80, 3, 0.9, 0.6)}</g>
      ${ticks}
    </svg>` });
  const title = h("div", { class: "title" }, "");
  const lines = h("div", { class: "lines" });
  root.append(title, lines);
  document.body.append(root);
  setTimeout(() => decode(title, "JANE", 1000), 600);
  const msgs = ["NEURAL CORE ........ ONLINE", "VOICE MATRIX ....... SYNCED", "MEMORY BANKS ....... MOUNTED", "HOLO PROJECTOR ..... ARMED"];
  msgs.forEach((m, i) => setTimeout(() => { const d = h("div"); lines.append(d); decode(d, m, 380); }, 1000 + i * 280));
  return new Promise(res => {
    setTimeout(() => { root.classList.add("out"); res(); }, 2600);
    setTimeout(() => root.remove(), 3600);
  });
}
