// Panel boczny: okno rozszerza się w lewo, hologram zostaje w miejscu.
import { tauriWindow } from "../core";
import { h, svg, I } from "./dom";

export const PANEL_W = 580;

export interface PaneDef { id: string; title: string; sub?: string; build: () => HTMLElement; onShow?: () => void; onHide?: () => void }

export class Panels {
  current: string | null = null;
  private defs = new Map<string, PaneDef>();
  private nodes = new Map<string, HTMLElement>();
  private busy = false;
  onChange: (id: string | null) => void = () => {};

  constructor(private app: HTMLElement, private host: HTMLElement) {}

  register(d: PaneDef) { this.defs.set(d.id, d); }

  private node(id: string) {
    if (!this.nodes.has(id)) {
      const d = this.defs.get(id)!;
      const pane = h("div", { class: "pane" },
        h("i", { class: "corner c1" }), h("i", { class: "corner c2" }),
        h("header", {}, h("h2", {}, d.title), d.sub ? h("span", { class: "sub" }, d.sub) : null,
          h("button", { class: "x", onclick: () => this.close() }, svg(I.close))),
      );
      pane.append(d.build());
      pane.style.display = "none";
      this.host.append(pane);
      this.nodes.set(id, pane);
    }
    return this.nodes.get(id)!;
  }

  async toggle(id: string) { this.current === id ? await this.close() : await this.open(id); }

  async open(id: string) {
    if (this.current === id || this.busy) return;
    const wasOpen = this.current !== null;
    if (this.current) { this.nodes.get(this.current)!.style.display = "none"; this.defs.get(this.current)?.onHide?.(); }
    this.current = id;
    const n = this.node(id);
    if (!wasOpen) await this.resize(true);
    n.style.display = "";
    n.classList.remove("glitch-in"); void n.offsetWidth; n.classList.add("glitch-in");
    this.defs.get(id)?.onShow?.();
    this.onChange(id);
  }

  async close() {
    if (!this.current || this.busy) return;
    this.nodes.get(this.current)!.style.display = "none";
    this.defs.get(this.current)?.onHide?.();
    this.current = null;
    await this.resize(false);
    this.onChange(null);
  }

  private async resize(open: boolean) {
    this.busy = true;
    try {
      const w = await tauriWindow();
      if (w) {
        const { LogicalSize, LogicalPosition } = await import("@tauri-apps/api/dpi");
        const sf = await w.scaleFactor();
        const pos = (await w.outerPosition()).toLogical(sf);
        const size = (await w.innerSize()).toLogical(sf);
        const dx = open ? PANEL_W : -PANEL_W;
        if (open) {
          await w.setPosition(new LogicalPosition(Math.max(0, pos.x - dx), pos.y));
          await w.setSize(new LogicalSize(size.width + dx, size.height));
        } else {
          await w.setSize(new LogicalSize(Math.max(440, size.width + dx), size.height));
          await w.setPosition(new LogicalPosition(pos.x - dx, pos.y));
        }
      }
      this.app.classList.toggle("panel-open", open);
    } finally { this.busy = false; }
  }
}
