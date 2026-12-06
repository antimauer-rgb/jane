// Domyślna Jane: holograficzne popiersie z ~45k cząsteczek (bez zewnętrznych assetów).
// Długie czarne włosy z emo grzywką na jedno oko, eyeliner, choker.
import * as THREE from "three";
import type { Pose } from "./animator";

// części: 0 skóra, 1 oczy (jasne), 2 brwi, 3 usta, 4 włosy (ciemne), 5 ubranie, 6 choker/eyeliner (ciemne)
type Pt = { p: THREE.Vector3; n: THREE.Vector3; part: number; w: [number, number, number, number]; eye: number; seed: number };

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const gauss = (d2: number, r: number) => Math.exp(-d2 / (r * r));

// kształt głowy: promień w kierunku dir (od środka głowy)
function headPoint(dir: THREE.Vector3): THREE.Vector3 {
  const p = V(dir.x * 0.074, dir.y * 0.104, dir.z * 0.09);
  if (p.z < 0) p.z *= 1.1;                                   // potylica
  const y = p.y;
  // żuchwa i podbródek
  const jaw = sm(-0.015, -0.104, y);
  p.x *= 1 - 0.42 * jaw;
  if (p.z > 0) p.z *= 1 - 0.12 * jaw;
  if (y < -0.07 && p.z > 0) p.z += 0.01 * sm(-0.07, -0.1, y);
  // policzki / kości policzkowe
  p.x *= 1 + 0.05 * gauss((y + 0.005) ** 2, 0.025);
  if (p.z > 0) {
    const fx = p.x, front = sm(0.03, 0.08, p.z);
    // oczodoły
    for (const s of [-1, 1]) p.z -= 0.009 * front * gauss((fx - s * 0.031) ** 2 + (y - 0.012) ** 2, 0.016);
    // nos
    const noseY = sm(0.02, -0.035, y) * (1 - sm(-0.035, -0.045, y));
    p.z += 0.024 * front * noseY * gauss(fx * fx, 0.011);
    // usta
    p.z += 0.006 * front * gauss(fx * fx + (y + 0.057) ** 2 * 3, 0.022);
    // czoło lekko płaskie
    if (y > 0.04) p.z *= 0.97;
  }
  return p;
}

function buildPoints(): Pt[] {
  const pts: Pt[] = [];
  const add = (p: THREE.Vector3, n: THREE.Vector3, part: number, w: [number, number, number, number] = [0, 0, 0, 0], eye = 0) =>
    pts.push({ p, n: n.clone().normalize(), part, w, eye, seed: Math.random() });

  // ---- głowa ----
  for (let i = 0; i < 16000; i++) {
    const d = V(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
    if (d.lengthSq() > 1 || d.lengthSq() < 0.01) { i--; continue; }
    d.normalize();
    if (Math.random() < 0.45 && d.z < 0) d.z = -d.z; // gęściej z przodu (twarz)
    const p = headPoint(d);
    // dziura na usta i oczy
    const mouthHole = Math.abs(p.x) < 0.021 && p.y < -0.051 && p.y > -0.063 && p.z > 0.06;
    const eyeHole = p.z > 0.05 && [-1, 1].some(s => ((p.x - s * 0.031) / 0.014) ** 2 + ((p.y - 0.012) / 0.0065) ** 2 < 1);
    if (mouthHole || eyeHole) continue;
    // waga żuchwy: wszystko z przodu/boków poniżej linii ust
    const jw = p.y < -0.057 ? sm(-0.057, -0.075, p.y) * sm(-0.06, 0.02, p.z) : 0;
    add(p, d.clone().multiply(V(1 / 0.074, 1 / 0.104, 1 / 0.09)), 0, [jw, 0, 0, 0]);
  }

  // ---- oczy (powieki, tęczówki, eyeliner) ----
  for (const s of [-1, 1]) {
    const cx = s * 0.031, cy = 0.012, cz = headPoint(V(cx / 0.074, cy / 0.104, 0.9).normalize()).z - 0.002;
    for (let i = 0; i < 260; i++) {
      const a = (i / 260) * Math.PI;
      const x = cx + Math.cos(a) * 0.014 * -s * -1, yu = cy + Math.sin(a) * 0.0068;
      const xx = cx - Math.cos(a) * 0.014;
      add(V(xx, yu + 0.0006, cz), V(0, 0.2, 1), 6, [0, 1, 0, 0], 0);           // górna powieka (eyeliner)
      add(V(xx, cy - Math.sin(a) * 0.0055, cz), V(0, -0.2, 1), 1, [0, 0.15, 0, 0], 0); // dolna
      void x;
    }
    // skrzydełko eyelinera (emo!)
    for (let i = 0; i < 70; i++) {
      const t = i / 70;
      add(V(cx + s * (0.014 + t * 0.008), cy + 0.001 + t * 0.005, cz - t * 0.004), V(s, 0, 1), 6, [0, 0.6, 0, 0], 0);
    }
    // tęczówka + źrenica
    for (let i = 0; i < 420; i++) {
      const r = Math.sqrt(Math.random()) * 0.0058, a = Math.random() * Math.PI * 2;
      const ring = r > 0.0042 ? 1 : 0;
      add(V(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.95, cz + 0.001), V(0, 0, 1), r < 0.002 ? 6 : 1, [0, 0, 0, 0], s * (ring ? 1 : 1));
    }
    // brwi
    for (let i = 0; i < 260; i++) {
      const t = i / 260, x = cx + (t - 0.4) * 0.03 * -s * -1;
      const xx = cx + (t - 0.45) * 0.032;
      const arch = Math.sin(t * Math.PI) * 0.004;
      const y = cy + 0.019 + arch + (s * (xx - cx) > 0 ? -0.002 : 0) + (Math.random() - 0.5) * 0.0018;
      const z = headPoint(V(xx / 0.074, y / 0.104, 0.85).normalize()).z + 0.002;
      add(V(xx, y, z), V(0, 0.3, 1), 2, [0, 0, 1, 0], 0);
      void x;
    }
  }

  // ---- usta ----
  for (let i = 0; i < 900; i++) {
    const t = Math.random() * 2 - 1, x = t * 0.021;
    const upper = Math.random() < 0.5;
    const bow = upper ? 0.0035 * (1 - t * t) + 0.0012 * Math.cos(t * Math.PI * 2) : -0.0045 * (1 - t * t);
    const y = -0.057 + bow * Math.random() + (upper ? 0.0008 : -0.0008);
    const z = headPoint(V(x / 0.074, y / 0.104, 0.9).normalize()).z + 0.003;
    add(V(x, y, z), V(0, 0, 1), 3, [upper ? 0 : 1, 0, 0, 0], 0);
  }
  // kolczyk w wardze
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    add(V(0.011 + Math.cos(a) * 0.002, -0.063 + Math.sin(a) * 0.002, 0.083), V(0, 0, 1), 1, [1, 0, 0, 0], 0);
  }

  // ---- szyja i choker ----
  for (let i = 0; i < 3000; i++) {
    const a = Math.random() * Math.PI * 2, y = -0.07 - Math.random() * 0.1;
    const r = 0.04 + 0.008 * sm(-0.13, -0.17, y);
    add(V(Math.sin(a) * r, y, Math.cos(a) * r * 0.95 - 0.008), V(Math.sin(a), 0, Math.cos(a)), 0, [0, 0, 0, 0]);
  }
  for (let i = 0; i < 1400; i++) {
    const a = Math.random() * Math.PI * 2, y = -0.128 + (Math.random() - 0.5) * 0.012;
    add(V(Math.sin(a) * 0.0445, y, Math.cos(a) * 0.043 - 0.008), V(Math.sin(a), 0, Math.cos(a)), 6);
  }
  for (let i = 0; i < 80; i++) { // kółko na chokerze
    const a = (i / 80) * Math.PI * 2;
    add(V(Math.cos(a) * 0.006, -0.141 + Math.sin(a) * 0.006, 0.037), V(0, 0, 1), 1);
  }

  // ---- ramiona / tors ----
  for (let i = 0; i < 9000; i++) {
    const y = -0.16 - Math.random() * 0.3, a = Math.random() * Math.PI * 2;
    const sh = sm(-0.15, -0.215, y);
    let rx = 0.05 + 0.125 * sh - 0.02 * sm(-0.26, -0.46, y);
    const rz = 0.055 + 0.045 * sh;
    let x = Math.sin(a) * rx, z = Math.cos(a) * rz;
    // zaokrąglenie barków
    const yy = y + 0.012 * (1 - Math.abs(Math.sin(a))) * sh - 0.025 * Math.abs(Math.sin(a)) ** 6 * sh;
    // biust (lekko)
    if (z > 0) for (const s of [-1, 1]) z += 0.025 * gauss((x - s * 0.055) ** 2 + (yy + 0.33) ** 2, 0.045);
    const neckline = -0.26 - 0.06 * Math.max(0, Math.cos(a)) ** 2;
    const strap = Math.abs(Math.abs(x) - 0.085) < 0.012 && yy > neckline;
    const part = yy < neckline || strap ? 5 : 0;
    add(V(x, yy, z - 0.01), V(Math.sin(a), 0.15 * sh, Math.cos(a)), part);
    rx = rx;
  }

  // ---- włosy ----
  const strands: THREE.Vector3[][] = [];
  const scalp = (dir: THREE.Vector3) => headPoint(dir).multiplyScalar(1.07);
  // tył i boki - długie, do ramion i niżej
  for (let i = 0; i < 520; i++) {
    const az = (Math.random() * 0.58 + 0.42) * Math.PI * (Math.random() < 0.5 ? 1 : -1); // od skroni do tyłu
    const el = 0.25 + Math.random() * 0.95;
    const dir = V(Math.sin(az) * Math.cos(el * 0.9), Math.sin(el * 0.9) * 0.9 + 0.15, Math.cos(az) * Math.cos(el * 0.9)).normalize();
    const p0 = scalp(dir);
    const side = Math.sign(p0.x) || 1;
    const out = V(p0.x * 1.25, 0, p0.z * 1.2);
    const len = 0.3 + Math.random() * 0.1;
    const c = new THREE.CatmullRomCurve3([
      p0,
      V(p0.x * 1.15 + side * 0.006, p0.y - 0.03, p0.z * 1.1),
      V(out.x + side * 0.012, -0.06, out.z),
      V(out.x * 1.08 + side * 0.03, -0.17, out.z * 0.95 + (p0.z > 0 ? 0.02 : 0)),
      V(out.x * 1.1 + side * 0.045 + (Math.random() - 0.5) * 0.03, -0.07 - len, out.z * 0.9 + (Math.random() - 0.5) * 0.02),
    ]);
    strands.push(c.getPoints(70));
  }
  // grzywka emo: przedziałek z prawej, zaczesana na lewe oko
  for (let i = 0; i < 170; i++) {
    const t = Math.random();
    const start = scalp(V(0.25 + (Math.random() - 0.5) * 0.25, 0.95, 0.15 + Math.random() * 0.35).normalize());
    const endX = -0.035 - t * 0.045, endY = 0.03 - t * 0.05 - Math.random() * 0.02;
    const zEnd = headPoint(V(endX / 0.074, endY / 0.104, 0.75).normalize()).z + 0.014;
    const c = new THREE.CatmullRomCurve3([
      start,
      V(start.x * 0.4 + 0.01, 0.1, 0.075),
      V(-0.01 - t * 0.02, 0.07 - t * 0.02, 0.096),
      V(endX + 0.01, endY + 0.025, zEnd + 0.004),
      V(endX, endY, zEnd),
    ]);
    strands.push(c.getPoints(55));
  }
  // czubek - objętość
  for (let i = 0; i < 2200; i++) {
    const d = V(Math.random() * 2 - 1, Math.random() * 0.9 + 0.1, Math.random() * 2 - 1.2).normalize();
    if (d.y < 0.35 || (d.z > 0.25 && d.y < 0.72)) { i--; continue; }
    add(scalp(d).multiplyScalar(1 + Math.random() * 0.03), d, 4, [0, 0, 0, 0.15]);
  }
  for (const s of strands) {
    for (let j = 0; j < s.length; j++) {
      const t = j / (s.length - 1);
      const jitter = V((Math.random() - 0.5) * 0.002, 0, (Math.random() - 0.5) * 0.002);
      const p = s[j].clone().add(jitter);
      add(p, V(p.x, 0.2, p.z), 4, [0, 0, 0, Math.pow(t, 1.4)]);
    }
  }
  return pts;
}

const VERT = /* glsl */ `
attribute vec3 aNormal; attribute float aPart; attribute vec4 aW; attribute float aEye; attribute float aSeed;
uniform float uTime, uJaw, uWide, uSmile, uSmirk, uFrown, uBlinkL, uBlinkR, uBrow, uBrowAsym, uSize, uGlitch, uReveal, uDark;
uniform vec2 uLook; uniform float uSwayX;
varying float vPart; varying float vRim; varying float vY; varying float vSeed; varying float vFade;
float h(float n){ return fract(sin(n)*43758.5453); }
void main(){
  vec3 p = position;
  float side = sign(p.x + 1e-5);
  // usta / żuchwa
  p.y -= aW.x * uJaw * 0.017;
  p.z -= aW.x * uJaw * 0.004;
  if (aPart == 3.0) {
    float cx = abs(p.x) / 0.021;
    p.x *= 1.0 + uWide * 0.12 + uSmile * 0.1 - uJaw * 0.08;
    p.y += (uSmile * 0.004 + uSmirk * 0.003 * step(0.0, p.x) - uFrown * 0.003) * cx * cx;
  }
  // mruganie: powieki opadają do linii oka
  float blink = side < 0.0 ? uBlinkL : uBlinkR;
  if (aW.y > 0.0) p.y = mix(p.y, 0.0115, blink * aW.y);
  // tęczówki - kierunek patrzenia, chowają się przy mrugnięciu
  float hide = 0.0;
  if (aEye != 0.0) { p.x += uLook.x * 0.0045; p.y += uLook.y * 0.003; p.y = mix(p.y, 0.012, blink); hide = blink; }
  // brwi
  p.y += aW.z * (uBrow * 0.004 + uBrowAsym * 0.003 * step(0.0, p.x));
  // włosy falują
  p.x += aW.w * (sin(uTime * 1.3 + aSeed * 6.28 + p.y * 9.0) * 0.003 + uSwayX * 0.02);
  p.z += aW.w * cos(uTime * 0.9 + aSeed * 3.1) * 0.002;
  // glitch
  float band = floor(p.y * 70.0 + uTime * 13.0);
  p.x += uGlitch * (h(band) - 0.5) * 0.03 * step(0.82, h(band + 3.0));
  vec4 world = modelMatrix * vec4(p, 1.0);
  vec4 mv = viewMatrix * world;
  gl_Position = projectionMatrix * mv;
  vec3 n = normalize(normalMatrix * aNormal);
  vRim = 1.0 - abs(dot(n, normalize(-mv.xyz)));
  vPart = aPart; vY = world.y; vSeed = aSeed;
  vFade = (1.0 - smoothstep(uReveal - 0.12, uReveal - 0.02, world.y)) * (1.0 - hide);
  float sz = uSize * (aPart == 1.0 ? 1.15 : aPart == 4.0 ? 1.2 : 1.0) * (0.75 + aSeed * 0.5);
  gl_PointSize = sz / -mv.z;
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor, uAccent; uniform float uTime, uDark, uOpacity, uReveal;
varying float vPart; varying float vRim; varying float vY; varying float vSeed; varying float vFade;
void main(){
  vec2 c = gl_PointCoord - 0.5; float d = dot(c, c);
  if (d > 0.25) discard;
  float soft = smoothstep(0.25, 0.0, d);
  float scan = 0.78 + 0.22 * sin(vY * 900.0 - uTime * 7.0);
  float flick = 0.94 + 0.06 * sin(uTime * 41.0 + vSeed * 20.0);
  float edge = smoothstep(uReveal - 0.035, uReveal - 0.005, vY) * (1.0 - step(uReveal, vY));
  if (vFade <= 0.001 && edge <= 0.0) discard;
  if (uDark > 0.5) {
    // włosy/choker: ciemne, z delikatnym obrysem
    vec3 col = mix(vec3(0.02, 0.0, 0.05), mix(uColor, uAccent, 0.35) * 0.6, pow(vRim, 1.6) * 0.55 + 0.07);
    col = mix(col, uAccent * 0.4, step(0.985, fract(vSeed * 91.0)) * 0.5);
    gl_FragColor = vec4(col, soft * 0.8 * vFade * uOpacity);
    return;
  }
  vec3 col = uColor;
  float b = 0.22 + 1.5 * pow(vRim, 1.8);
  if (vPart == 1.0) { col = mix(uColor, vec3(1.0), 0.55); b = 1.4; }
  if (vPart == 2.0) { col = uColor * 0.6; b = 0.6; }
  if (vPart == 3.0) { col = mix(uColor, uAccent, 0.7); b = 0.95; }
  if (vPart == 5.0) { col = mix(uColor, uAccent, 0.35) * 0.7; b *= 0.8; }
  col *= b * scan * flick;
  col += uColor * edge * 2.5;
  col *= soft * (vFade + edge) * uOpacity;
  gl_FragColor = vec4(col, clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0));
}`;

export class ProceduralJane {
  group = new THREE.Group();
  body = new THREE.Group();
  neck = new THREE.Group();
  head = new THREE.Group();
  private mats: THREE.ShaderMaterial[] = [];
  readonly headY = 1.55;

  constructor(color: THREE.Color, accent: THREE.Color) {
    const pts = buildPoints();
    // ciało (tors+szyja) vs głowa - osobne grupy dla ruchów
    const isHead = (pt: Pt) => pt.p.y > -0.09 && pt.part !== 5 && !(pt.part === 4 && pt.p.y < -0.09 && pt.w[3] > 0.6 && false);
    const bright = { head: [] as Pt[], body: [] as Pt[] }, dark = { head: [] as Pt[], body: [] as Pt[] };
    for (const pt of pts) {
      const tgt = pt.part === 4 || pt.part === 6 ? dark : bright;
      (pt.part === 4 || isHead(pt) ? tgt.head : tgt.body).push(pt);
    }
    const uniforms = () => ({
      uTime: { value: 0 }, uJaw: { value: 0 }, uWide: { value: 0 }, uSmile: { value: 0 }, uSmirk: { value: 0 }, uFrown: { value: 0 },
      uBlinkL: { value: 0 }, uBlinkR: { value: 0 }, uBrow: { value: 0 }, uBrowAsym: { value: 0 }, uLook: { value: new THREE.Vector2() },
      uSize: { value: 6.0 * Math.min(2, window.devicePixelRatio || 1) }, uGlitch: { value: 0 }, uReveal: { value: -10 },
      uSwayX: { value: 0 }, uColor: { value: color }, uAccent: { value: accent }, uDark: { value: 0 }, uOpacity: { value: 1 },
    });
    const mk = (list: Pt[], darkMode: boolean, offsetY: number) => {
      const g = new THREE.BufferGeometry();
      const n = list.length;
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), part = new Float32Array(n), w = new Float32Array(n * 4),
        eye = new Float32Array(n), seed = new Float32Array(n);
      list.forEach((pt, i) => {
        pos.set([pt.p.x, pt.p.y - offsetY, pt.p.z], i * 3); nor.set([pt.n.x, pt.n.y, pt.n.z], i * 3);
        part[i] = pt.part; w.set(pt.w, i * 4); eye[i] = pt.eye; seed[i] = pt.seed;
      });
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("aNormal", new THREE.BufferAttribute(nor, 3));
      g.setAttribute("aPart", new THREE.BufferAttribute(part, 1));
      g.setAttribute("aW", new THREE.BufferAttribute(w, 4));
      g.setAttribute("aEye", new THREE.BufferAttribute(eye, 1));
      g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
      const m = new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, uniforms: uniforms(), transparent: true, depthWrite: false,
        blending: darkMode ? THREE.NormalBlending : THREE.CustomBlending,
        blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
      });
      m.uniforms.uDark.value = darkMode ? 1 : 0;
      this.mats.push(m);
      const o = new THREE.Points(g, m);
      o.frustumCulled = false;
      o.renderOrder = darkMode ? 2 : 1;
      return o;
    };
    // pivot szyi w (0,-0.09) przestrzeni głowy
    this.group.add(this.body);
    this.body.position.y = this.headY;
    this.body.add(mk(bright.body, false, 0), mk(dark.body, true, 0));
    this.neck.position.y = -0.09;
    this.body.add(this.neck);
    this.neck.add(this.head);
    this.head.position.y = 0.09;
    this.head.add(mk(dark.head, true, 0), mk(bright.head, false, 0));

    // niewidzialne bryły zapisujące głębię - żeby nie prześwitywał tył głowy i włosy z tyłu
    const occ = new THREE.MeshBasicMaterial({ colorWrite: false });
    const hg = new THREE.SphereGeometry(1, 48, 32);
    const hp = hg.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < hp.count; i++) {
      const v = headPoint(V(hp.getX(i), hp.getY(i), hp.getZ(i)).normalize()).multiplyScalar(0.95);
      hp.setXYZ(i, v.x, v.y, v.z);
    }
    const ho = new THREE.Mesh(hg, occ); ho.renderOrder = 0;
    this.head.add(ho);
    const neckO = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.11, 24), occ);
    neckO.position.set(0, -0.12, -0.008);
    const torsoO = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.15, 0.3, 32), occ);
    torsoO.position.set(0, -0.32, -0.01); torsoO.scale.z = 0.62;
    this.body.add(neckO, torsoO);
  }

  setColors(color: THREE.Color, accent: THREE.Color) {
    for (const m of this.mats) { m.uniforms.uColor.value = color; m.uniforms.uAccent.value = accent; }
  }

  setReveal(worldY: number) { for (const m of this.mats) m.uniforms.uReveal.value = worldY; }

  apply(p: Pose, t: number) {
    this.neck.rotation.set(-p.pitch * 0.9, p.yaw * 0.9, p.roll * 0.9, "YXZ");
    this.body.position.y = this.headY + p.breath * 0.0018;
    this.body.scale.set(1 + p.breath * 0.004, 1, 1 + p.breath * 0.006);
    this.body.rotation.y = p.yaw * 0.12;
    for (const m of this.mats) {
      const u = m.uniforms;
      u.uTime.value = t; u.uJaw.value = p.jaw; u.uWide.value = p.wide; u.uSmile.value = p.smile; u.uSmirk.value = p.smirk;
      u.uFrown.value = p.frown; u.uBlinkL.value = p.blinkL; u.uBlinkR.value = p.blinkR; u.uBrow.value = p.brow;
      u.uBrowAsym.value = p.browAsym; u.uLook.value.set(p.lookX, p.lookY); u.uGlitch.value = p.glitch;
      u.uSwayX.value = -p.yaw * 0.25;
    }
  }
}
