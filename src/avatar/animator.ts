// Zachowanie twarzy Jane: mruganie, sakkady, ruchy głowy, oddech, lip-sync, nastroje.
// Wynik to "Pose", który każdy awatar (proceduralny / VRM / GLB) nakłada po swojemu.

export interface Pose {
  yaw: number; pitch: number; roll: number;
  jaw: number; wide: number; smile: number; smirk: number; frown: number;
  blinkL: number; blinkR: number; brow: number; browAsym: number;
  lookX: number; lookY: number; breath: number; glitch: number;
}

export type JaneState = "booting" | "idle" | "listening" | "transcribing" | "thinking" | "working" | "speaking";

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));

// gładki szum 1D (value noise)
function hash(n: number) { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); }
function noise(x: number) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return (hash(i) * (1 - u) + hash(i + 1) * u) * 2 - 1;
}

class Spring {
  v = 0; x = 0;
  constructor(public k = 60, public d = 12) {}
  step(target: number, dt: number) {
    const a = this.k * (target - this.x) - this.d * this.v;
    this.v += a * dt; this.x += this.v * dt; return this.x;
  }
}

export class Animator {
  state: JaneState = "booting";
  mood = "neutral";
  moodUntil = 0;
  pose: Pose = { yaw: 0, pitch: 0, roll: 0, jaw: 0, wide: 0, smile: 0.1, smirk: 0, frown: 0, blinkL: 0, blinkR: 0,
    brow: 0, browAsym: 0, lookX: 0, lookY: 0, breath: 0, glitch: 0 };
  micLevel = 0;

  private speech: { open: number[]; wide: number[]; fps: number; t0: number; dur: number } | null = null;
  private nextBlink = 1.5; private blinkT = -1; private doubleBlink = false;
  private nextSaccade = 0.5; private gaze = { x: 0, y: 0 };
  /** pozycja twarzy toNy'ego z kamery (-1..1), null gdy nie widać */
  face: { x: number; y: number } | null = null;
  private glance: { until: number; yaw: number; pitch: number } | null = null; private nextGlance = 6;
  private nextGlitch = 10; private glitchT = 0;
  private sYaw = new Spring(28, 10); private sPitch = new Spring(28, 10); private sRoll = new Spring(20, 9);
  private sLX = new Spring(240, 28); private sLY = new Spring(240, 28);
  private sJaw = new Spring(420, 30); private sWide = new Spring(200, 24);
  private sSmile = new Spring(30, 10); private sBrow = new Spring(60, 14); private sFrown = new Spring(30, 10);
  private nod = 0; private lastOpen = 0; private browKick = 0;
  private t = 0;
  // kierunek "gdzie jest toNy" - kamera (0,0); okazjonalnie patrzy na ekran obok
  screenSide = -1;

  setState(s: JaneState) {
    if (s !== this.state) { this.state = s; this.kickGlitch(0.35); }
  }
  setMood(m: string | null | undefined, seconds = 6) {
    if (!m) return;
    this.mood = m; this.moodUntil = this.t + seconds;
  }
  speak(open: number[], wide: number[], fps: number, dur: number) {
    this.speech = { open, wide, fps, t0: performance.now() / 1000, dur };
  }
  stopSpeaking() { this.speech = null; }
  kickGlitch(amount = 1) { this.glitchT = Math.max(this.glitchT, 0.12 * amount + 0.05); }

  update(dt: number) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    const t = this.t, p = this.pose, st = this.state;
    if (this.mood !== "neutral" && t > this.moodUntil) this.mood = "neutral";

    // ---- mruganie ----
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.blinkT < 0) {
      this.blinkT = 0;
      this.doubleBlink = Math.random() < 0.15;
      const base = st === "thinking" ? rnd(1.2, 3) : st === "listening" ? rnd(3, 6) : rnd(2, 5.5);
      this.nextBlink = base;
    }
    let blink = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const bt = this.blinkT, close = 0.07, open = 0.11;
      blink = bt < close ? bt / close : bt < close + open ? 1 - (bt - close) / open : 0;
      if (bt > close + open) {
        if (this.doubleBlink) { this.doubleBlink = false; this.blinkT = -0.0001; this.nextBlink = 0.09; }
        this.blinkT = -1;
      }
    }
    const squint = this.mood === "smirk" || this.mood === "flirty" ? 0.25 : this.mood === "laugh" ? 0.45 : this.mood === "annoyed" ? 0.2 : 0;
    p.blinkL = clamp(Math.max(blink, squint));
    p.blinkR = clamp(Math.max(blink, squint * (this.mood === "flirty" ? 0.6 : 1)));
    if (this.mood === "flirty" && Math.sin(t * 0.7) > 0.995) p.blinkR = 1; // mrugnięcie

    // ---- sakkady oczu ----
    this.nextSaccade -= dt;
    if (this.nextSaccade <= 0) {
      if (st === "listening" || st === "speaking") {
        this.gaze = { x: rnd(-0.15, 0.15), y: rnd(-0.1, 0.1) };
        this.nextSaccade = rnd(0.6, 2.2);
      } else if (st === "thinking" || st === "transcribing") {
        this.gaze = { x: rnd(-0.9, -0.4), y: rnd(0.3, 0.8) };
        this.nextSaccade = rnd(0.4, 1.4);
      } else {
        this.gaze = Math.random() < 0.6 ? { x: rnd(-0.25, 0.25), y: rnd(-0.2, 0.15) } : { x: rnd(-0.8, 0.8), y: rnd(-0.4, 0.3) };
        this.nextSaccade = rnd(0.5, 3);
      }
    }

    // kontakt wzrokowy: gdy kamera widzi twarz, Jane patrzy na ciebie (poza myśleniem)
    const eyeContact = this.face && st !== "thinking" && st !== "transcribing" && st !== "working" && !this.glance;
    if (eyeContact && this.face) {
      this.gaze.x = this.gaze.x * 0.25 + this.face.x * 0.55;
      this.gaze.y = this.gaze.y * 0.25 + this.face.y * 0.35;
    }

    // ---- głowa ----
    let ty = 0, tp = 0, tr = 0;
    if (eyeContact && this.face) { ty += this.face.x * 0.28; tp += this.face.y * 0.12; }
    const wander = st === "idle" ? 1 : 0.4;
    ty += noise(t * 0.13) * 0.16 * wander + noise(t * 0.71 + 9) * 0.02;
    tp += noise(t * 0.11 + 4) * 0.07 * wander + noise(t * 0.63 + 2) * 0.015;
    tr += noise(t * 0.09 + 7) * 0.05 * wander;
    if (st === "idle") {
      this.nextGlance -= dt;
      if (this.nextGlance <= 0 && !this.glance) {
        this.glance = { until: t + rnd(1.2, 3.2), yaw: this.screenSide * rnd(0.35, 0.6) * (Math.random() < 0.3 ? -1 : 1), pitch: rnd(-0.12, 0.05) };
        this.nextGlance = rnd(7, 16);
      }
    } else this.glance = null;
    if (this.glance) {
      if (t > this.glance.until) this.glance = null;
      else { ty += this.glance.yaw; tp += this.glance.pitch; this.gaze.x = Math.sign(this.glance.yaw) * 0.6; }
    }
    if (st === "listening") { tr += 0.1; tp -= 0.04; ty *= 0.4; }
    if (st === "thinking" || st === "transcribing") { ty -= 0.12; tp += 0.1; tr -= 0.04; }
    if (st === "working") { ty += this.screenSide * 0.3; tp -= 0.05; }

    // ---- mowa ----
    let open = 0, wide = 0;
    if (this.speech) {
      const s = this.speech, el = performance.now() / 1000 - s.t0, i = Math.floor(el * s.fps);
      if (el > s.dur + 0.2) this.speech = null;
      else if (i >= 0 && i < s.open.length) { open = s.open[i] / 100; wide = s.wide[i] / 100; }
    }
    if (open - this.lastOpen > 0.35 && open > 0.6) { this.nod = 1; if (Math.random() < 0.35) this.browKick = 1; }
    this.lastOpen = open;
    this.nod = Math.max(0, this.nod - dt * 4);
    this.browKick = Math.max(0, this.browKick - dt * 3);
    if (st === "speaking") {
      tp += -this.nod * 0.05 + Math.sin(t * 2.1) * 0.015;
      ty += Math.sin(t * 0.8) * 0.05;
    }
    if (this.mood === "laugh") { tp += Math.abs(Math.sin(t * 9)) * 0.03 + 0.05; }

    ty += this.gaze.x * 0.06;
    p.yaw = this.sYaw.step(ty, dt);
    p.pitch = this.sPitch.step(tp, dt);
    p.roll = this.sRoll.step(tr, dt);
    p.lookX = this.sLX.step(this.gaze.x, dt);
    p.lookY = this.sLY.step(this.gaze.y, dt);
    p.jaw = clamp(this.sJaw.step(open * 0.9, dt));
    p.wide = clamp(this.sWide.step(wide, dt));

    // ---- nastrój ----
    const m = this.mood;
    const smileT = m === "smile" || m === "happy" ? 0.7 : m === "laugh" ? 1 : m === "flirty" ? 0.55 : m === "smirk" ? 0.35 : m === "sad" ? 0 : 0.12;
    p.smile = this.sSmile.step(smileT, dt);
    p.smirk = m === "smirk" || m === "flirty" ? 0.6 : 0;
    p.frown = this.sFrown.step(m === "sad" ? 0.7 : m === "annoyed" || m === "angry" ? 0.4 : 0, dt);
    const browT = (m === "surprised" ? 1 : m === "sad" ? 0.5 : m === "annoyed" || m === "angry" ? -0.7 : st === "listening" ? 0.25 : 0) + this.browKick * 0.5;
    p.brow = this.sBrow.step(browT, dt);
    p.browAsym = m === "smirk" || m === "flirty" ? 0.5 : m === "thinking" ? 0.3 : 0;

    p.breath = Math.sin(t * Math.PI * 2 / 4.3);

    // ---- glitch hologramu ----
    this.nextGlitch -= dt;
    if (this.nextGlitch <= 0) { this.kickGlitch(rnd(0.3, 1)); this.nextGlitch = rnd(7, 22); }
    this.glitchT = Math.max(0, this.glitchT - dt);
    p.glitch = this.glitchT > 0 ? 1 : 0;
  }
}
