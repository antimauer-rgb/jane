// Połączenie z rdzeniem Jane (Python) przez WebSocket + mostek do Tauri.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export const inTauri = "__TAURI_INTERNALS__" in window;

type Handler = (m: any) => void;

export class Core {
  private ws: WebSocket | null = null;
  private seq = 0;
  private waiting = new Map<number, { res: (v: any) => void; rej: (e: any) => void }>();
  private handlers = new Map<string, Set<Handler>>();
  connected = false;
  private info: { port: number; token: string } | null = null;

  on(type: string, h: Handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(h);
    return () => this.handlers.get(type)!.delete(h);
  }
  private fire(type: string, m: any) {
    this.handlers.get(type)?.forEach(h => { try { h(m); } catch (e) { console.error(e); } });
    this.handlers.get("*")?.forEach(h => h(m));
  }

  async start() {
    if (inTauri) {
      await listen<any>("core-ready", e => { this.info = e.payload; this.connect(); });
      await listen("core-down", () => this.fire("core_down", {}));
      await listen<string>("core-log", e => this.fire("core_log", { line: e.payload }));
      await listen<string>("core-setup", e => this.fire("core_setup", { message: e.payload }));
      const info = await invoke<any>("core_info");
      this.info = info;
      if (info.ready) this.connect();
    } else {
      const q = new URLSearchParams(location.search);
      this.info = { port: Number(q.get("port") || 47899), token: q.get("token") || "dev" };
      this.connect();
    }
  }

  private connect() {
    if (!this.info) return;
    try { this.ws?.close(); } catch { /* */ }
    const ws = new WebSocket(`ws://127.0.0.1:${this.info.port}/?token=${this.info.token}`);
    this.ws = ws;
    ws.onopen = () => { this.connected = true; this.fire("connected", {}); };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.connected = false;
      this.fire("disconnected", {});
      setTimeout(() => this.connect(), 1500);
    };
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.re !== undefined) {
        const w = this.waiting.get(m.re);
        if (w) { this.waiting.delete(m.re); m.error ? w.rej(new Error(m.error)) : w.res(m.data); }
        return;
      }
      this.fire(m.type, m);
    };
  }

  send(cmd: string, args: Record<string, any> = {}) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ cmd, ...args }));
  }

  req<T = any>(cmd: string, args: Record<string, any> = {}, timeout = 30000): Promise<T> {
    return new Promise((res, rej) => {
      if (this.ws?.readyState !== WebSocket.OPEN) return rej(new Error("Rdzeń niepołączony"));
      const id = ++this.seq;
      this.waiting.set(id, { res, rej });
      this.ws.send(JSON.stringify({ cmd, id, ...args }));
      setTimeout(() => { if (this.waiting.delete(id)) rej(new Error("timeout")); }, timeout);
    });
  }
}

export const core = new Core();

export async function tauriWindow() {
  if (!inTauri) return null;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

export async function quitApp() { if (inTauri) await invoke("quit_app"); }
export async function restartCore() { if (inTauri) await invoke("restart_core"); }
