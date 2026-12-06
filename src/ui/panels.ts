// Panel boczny wewnątrz okna (wysuwa się z prawej, Jane przesuwa się w lewo).
import { h, svg, I } from "./dom";

export interface PaneDef { id: string; title: string; sub?: string; build: () => HTMLElement; onShow?: () => void; onHide?: () => void }

export class Panels {
  current: string | null = null;
  private defs = new Map<string, PaneDef>();
  private nodes = new Map<string, HTMLElement>();
  onChange: (id: string | null) => void = () => {};

  constructor(private app: HTMLElement, private host: HTMLElement) {}

  register(d: PaneDef) { this.defs.set(d.id, d); }

  private node(id: string) {
    if (!this.nodes.has(id)) {
      const d = this.defs.get(id)!;
      const pane = h("section", { class: "pane" },
        h("header", {}, h("div", {}, h("h2", {}, d.title), d.sub ? h("span", { class: "sub" }, d.sub) : null),
          h("button", { class: "x", title: "Zamknij", onclick: () => this.close() }, svg(I.close))),
      );
      pane.append(d.build());
      this.host.append(pane);
      this.nodes.set(id, pane);
    }
    return this.nodes.get(id)!;
  }

  async toggle(id: string) { this.current === id ? await this.close() : await this.open(id); }

  async open(id: string) {
    if (this.current === id) return;
    if (this.current) { this.nodes.get(this.current)!.classList.remove("on"); this.defs.get(this.current)?.onHide?.(); }
    this.current = id;
    const n = this.node(id);
    this.app.classList.add("panel-open");
    void n.offsetWidth;
    n.classList.add("on");
    this.defs.get(id)?.onShow?.();
    this.onChange(id);
    window.dispatchEvent(new Event("resize"));
  }

  async close() {
    if (!this.current) return;
    this.nodes.get(this.current)!.classList.remove("on");
    this.defs.get(this.current)?.onHide?.();
    this.current = null;
    this.app.classList.remove("panel-open");
    this.onChange(null);
  }
}
