// Domyślna Jane: gładka, holograficzna "porcelanowa" rzeźba popiersia.
// Bez włosów, duże wyraziste oczy (gałki + powieki + rzęsy), usta z ruchomą żuchwą, kobiece kształty.
import * as THREE from "three";
import type { Pose } from "./animator";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const g2 = (d2: number, r: number) => Math.exp(-d2 / (r * r));

const EYE_X = 0.029, EYE_Y = 0.008, MOUTH_Y = -0.05;

/** Kształt głowy: kierunek od środka -> punkt na powierzchni. Styl: gładka, ładna androidka. */
export function headShape(dir: THREE.Vector3): THREE.Vector3 {
  const p = V(dir.x * 0.073, dir.y * 0.094, dir.z * 0.087);
  if (p.z < 0) p.z *= 1.13;                                    // potylica
  if (p.y > 0) { p.y *= 1.02; p.x *= 1 + 0.04 * dir.y; }        // okrągłe sklepienie
  if (p.y > 0 && p.z < 0) p.y *= 1 + 0.06 * -dir.z;             // tył czaszki wyżej
  const y = p.y;
  // żuchwa - delikatna, kobieca, wąski zaokrąglony podbródek
  const jaw = sm(-0.005, -0.094, y);
  p.x *= 1 - 0.42 * jaw * jaw;
  if (p.z > 0) p.z *= 1 - 0.07 * jaw;
  if (p.z > 0) p.z += 0.006 * g2(p.x * p.x * 0.6 + (y + 0.085) ** 2, 0.016);
  // kości policzkowe
  p.x *= 1 + 0.03 * g2((y + 0.008) ** 2, 0.025);
  if (p.z > 0) {
    const fx = p.x, front = sm(0.035, 0.078, p.z);
    p.z *= 0.97;
    p.z += 0.004 * front * g2(((Math.abs(fx) - 0.038) ** 2) + (y + 0.018) ** 2, 0.016);  // policzki
    // oczodoły
    for (const s of [-1, 1]) p.z -= 0.009 * front * g2((fx - s * EYE_X) ** 2 * 0.8 + ((y - EYE_Y) * 1.5) ** 2, 0.016);
    // mały zadarty nosek
    const ridge = sm(0.012, -0.01, y) * (1 - sm(-0.022, -0.03, y));
    p.z += 0.0085 * front * ridge * g2(fx * fx, 0.0075);
    p.z += 0.0075 * front * g2(fx * fx * 0.7 + ((y + 0.023) * 1.2) ** 2, 0.0085);       // czubek
    p.z -= 0.002 * front * g2((Math.abs(fx) - 0.0085) ** 2 + (y + 0.027) ** 2, 0.004);  // skrzydełka
    // usta: łuk kupidyna + pełniejsza dolna warga
    const bow = 0.0018 * g2((Math.abs(fx) - 0.004) ** 2, 0.004);
    p.z += 0.0045 * front * g2(fx * fx * 0.5 + ((y - (MOUTH_Y + 0.0055 + bow)) * 2.4) ** 2, 0.013);
    p.z += 0.006 * front * g2(fx * fx * 0.6 + ((y - (MOUTH_Y - 0.0065)) * 2.2) ** 2, 0.013);
    p.z -= 0.0022 * front * g2(fx * fx * 0.25 + ((y - MOUTH_Y) * 6.5) ** 2, 0.016);
    p.z -= 0.0015 * front * g2(fx * fx + ((y + 0.034) * 1.5) ** 2, 0.004);  // rynienka
    p.z -= 0.0025 * front * g2(fx * fx * 0.6 + ((y + 0.068) * 2) ** 2, 0.012); // pod wargą
  }
  return p;
}

/** Punkt na przodzie powierzchni głowy o danych (x,y) – iteracyjnie. */
function surfaceAt(x: number, y: number): THREE.Vector3 {
  const d = V(x / 0.073, y / 0.094, 0);
  for (let k = 0; k < 60; k++) {
    d.x = Math.max(-0.95, Math.min(0.95, d.x)); d.y = Math.max(-0.95, Math.min(0.95, d.y));
    d.z = Math.sqrt(Math.max(0.01, 1 - d.x * d.x - d.y * d.y));
    const p = headShape(d.clone().normalize());
    d.x += (x - p.x) / 0.073 * 0.8; d.y += (y - p.y) / 0.094 * 0.8;
  }
  d.z = Math.sqrt(Math.max(0.01, 1 - d.x * d.x - d.y * d.y));
  return headShape(d.normalize());
}

const SKIN_V = /* glsl */ `
attribute float aJaw; attribute float aLip; attribute float aCorner; attribute float aCloth;
uniform float uJaw, uWide, uSmile, uFrown, uSmirk, uTime;
varying vec3 vN; varying vec3 vV; varying float vY; varying float vLip; varying float vCloth; varying vec3 vP;
void main(){
  vec3 p = position;
  // żuchwa + usta
  p.y -= aJaw * uJaw * 0.016;
  p.z -= aJaw * uJaw * 0.004;
  float side = sign(p.x);
  p.y += aCorner * (uSmile * 0.0035 + uSmirk * 0.003 * step(0.0, p.x) - uFrown * 0.003);
  p.x += aCorner * side * (uSmile * 0.002 + uWide * uJaw * 0.003 - (1.0 - uWide) * uJaw * 0.002);
  vec4 w = modelMatrix * vec4(p, 1.0);
  vec4 mv = viewMatrix * w;
  gl_Position = projectionMatrix * mv;
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vY = w.y; vLip = aLip; vCloth = aCloth; vP = p;
}`;

const SKIN_F = /* glsl */ `
uniform vec3 uColor, uAccent; uniform float uTime, uReveal, uOpacity, uBottom;
varying vec3 vN; varying vec3 vV; varying float vY; varying float vLip; varying float vCloth; varying vec3 vP;
void main(){
  if (vY > uReveal) discard;
  vec3 n = normalize(vN), v = normalize(vV);
  vec3 L = normalize(vec3(0.35, 0.55, 0.9));
  float dif = max(dot(n, L), 0.0) * 0.75 + 0.25;
  float fill = max(dot(n, normalize(vec3(-0.6, 0.1, 0.5))), 0.0) * 0.25;
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.2);
  vec3 h = normalize(L + v);
  float spec = pow(max(dot(n, h), 0.0), 48.0) * 0.35;
  vec3 porcelain = mix(vec3(0.97, 0.92, 0.93), uColor, 0.12);
  vec3 col = porcelain * (dif + fill);
  // lekki rumieniec
  col = mix(col, mix(col, vec3(0.95, 0.45, 0.62), 0.55), vLip);
  // ubranie (tylko tułów): top z dekoltem w serduszko i cienkimi ramiączkami
  float cl = 0.0, trim = 0.0;
  if (vCloth > 0.5) {
    float ax = abs(vP.x);
    float front = smoothstep(-0.01, 0.03, vP.z);
    float neck = -0.252 - 0.03 * front * exp(-ax * ax / 0.0012) + 0.012 * front * exp(-pow(ax - 0.05, 2.0) / 0.0006) + 0.03 * (1.0 - front);
    float aa = fwidth(vP.y) * 1.5;
    cl = smoothstep(neck + aa, neck - aa, vP.y) * smoothstep(0.142, 0.134, ax);
    float strap = smoothstep(0.0062, 0.0048, abs(ax - 0.086)) * step(vP.y, -0.17) * step(neck - 0.01, vP.y);
    cl = max(cl, strap);
    // delikatna złota lamówka przy dekolcie
    trim = smoothstep(aa * 2.0, 0.0, abs(vP.y - neck)) * step(ax, 0.134);
  }
  vec3 cloth = mix(vec3(0.13, 0.12, 0.2), uAccent * 0.5, 0.3) * (dif * 1.3 + fill) + uAccent * rim * 0.45 + spec * 0.6;
  col = mix(col, cloth, cl);
  col += uAccent * 0.5 * trim;
  col += mix(vec3(1.0), uColor, 0.55) * rim * 0.5 + spec;
  float edge = smoothstep(uReveal - 0.025, uReveal, vY);
  col += uColor * edge * 1.6;
  float a = uOpacity * smoothstep(uBottom, uBottom + 0.09, vY);
  gl_FragColor = vec4(col, a);
}`;

const EYE_F = /* glsl */ `
uniform vec3 uColor, uAccent; uniform float uReveal, uTime;
varying vec3 vN; varying vec3 vV; varying float vY; varying float vLip; varying float vCloth; varying vec3 vP;
void main(){
  if (vY > uReveal) discard;
  vec3 p = normalize(vP);
  float ang = acos(clamp(p.z, -1.0, 1.0));
  vec3 sclera = vec3(0.96, 0.97, 1.0) * (0.75 + 0.25 * p.z);
  float ir = 0.5, pr = 0.2;
  vec3 iris = mix(uColor * 1.25, mix(uAccent, uColor, 0.4) * 0.55, smoothstep(pr, ir, ang));
  float fib = 0.85 + 0.15 * sin(atan(p.y, p.x) * 40.0);
  iris *= fib;
  vec3 col = sclera;
  col = mix(col, iris, smoothstep(ir + 0.03, ir - 0.01, ang));
  col = mix(col, vec3(0.06, 0.06, 0.1), smoothstep(ir - 0.06, ir, ang) * smoothstep(ir + 0.03, ir, ang) * 0.8); // obwódka
  col = mix(col, vec3(0.01, 0.01, 0.03), smoothstep(pr + 0.02, pr - 0.02, ang));
  // odblaski
  vec2 q = p.xy - vec2(-0.16, 0.2); col += vec3(1.0) * smoothstep(0.09, 0.03, length(q));
  vec2 q2 = p.xy - vec2(0.14, -0.12); col += vec3(0.7) * smoothstep(0.05, 0.015, length(q2));
  gl_FragColor = vec4(col, 1.0);
}`;

const FLAT_F = /* glsl */ `
uniform vec3 uTint; uniform float uReveal;
varying vec3 vN; varying vec3 vV; varying float vY; varying float vLip; varying float vCloth; varying vec3 vP;
void main(){ if (vY > uReveal) discard; float rim = pow(1.0 - max(dot(normalize(vN), normalize(vV)), 0.0), 2.0);
  gl_FragColor = vec4(uTint * (0.6 + 0.6 * rim), 1.0); }`;

function addAttrs(g: THREE.BufferGeometry, fn?: (p: THREE.Vector3) => [number, number, number, number]) {
  const pos = g.attributes.position as THREE.BufferAttribute, n = pos.count;
  const jaw = new Float32Array(n), lip = new Float32Array(n), cor = new Float32Array(n), cl = new Float32Array(n);
  const v = V();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i);
    const [a, b, c, d] = fn ? fn(v) : [0, 0, 0, 0];
    jaw[i] = a; lip[i] = b; cor[i] = c; cl[i] = d;
  }
  g.setAttribute("aJaw", new THREE.BufferAttribute(jaw, 1));
  g.setAttribute("aLip", new THREE.BufferAttribute(lip, 1));
  g.setAttribute("aCorner", new THREE.BufferAttribute(cor, 1));
  g.setAttribute("aCloth", new THREE.BufferAttribute(cl, 1));
}

// ---- SDF tułowia ----
const smin = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
function sdCapsule(x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number) {
  const px = x - ax, py = y - ay, pz = z - az, bax = bx - ax, bay = by - ay, baz = bz - az;
  const h = Math.min(1, Math.max(0, (px * bax + py * bay + pz * baz) / (bax * bax + bay * bay + baz * baz)));
  return Math.hypot(px - bax * h, py - bay * h, pz - baz * h) - r;
}
function sdEllipsoid(x: number, y: number, z: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number) {
  const qx = (x - cx) / rx, qy = (y - cy) / ry, qz = (z - cz) / rz;
  const k0 = Math.hypot(qx, qy, qz), k1 = Math.hypot(qx / rx, qy / ry, qz / rz);
  return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
}
export function torsoSDF(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  // szyja (lekko owalna)
  let d = sdEllipsoid(x, y, z, 0, -0.13, -0.014, 0.043, 0.09, 0.041);
  // klatka piersiowa i talia
  const chest = sdEllipsoid(x, y, z, 0, -0.33, -0.016, 0.118, 0.155, 0.074);
  d = smin(d, chest, 0.06);
  // obręcz barkowa (obojczyki / mięśnie czworoboczne)
  const girdle = sdCapsule(ax, y, z, 0.02, -0.2, -0.022, 0.13, -0.218, -0.02, 0.036);
  d = smin(d, girdle, 0.05);
  // barki i ramiona
  d = smin(d, sdEllipsoid(ax, y, z, 0.142, -0.238, -0.018, 0.044, 0.046, 0.042), 0.035);
  d = smin(d, sdCapsule(ax, y, z, 0.15, -0.25, -0.02, 0.162, -0.5, -0.025, 0.037), 0.03);
  // biust
  const by = -0.302, bz = 0.042, bx = 0.05;
  const breast = sdEllipsoid(ax, y, z, bx, by, bz, 0.05, 0.047, 0.045);
  d = smin(d, breast, 0.03);
  return d;
}

export class SculptJane {
  group = new THREE.Group();
  body = new THREE.Group();
  neck = new THREE.Group();
  head = new THREE.Group();
  readonly headY = 1.55;
  private uni: Record<string, THREE.IUniform>;
  private eyes: THREE.Group[] = [];
  private upperLids: THREE.Group[] = [];
  private lowerLids: THREE.Mesh[] = [];
  private brows: THREE.Mesh[] = [];
  private mouthIn: THREE.Mesh;

  constructor(color: THREE.Color, accent: THREE.Color) {
    this.uni = {
      uColor: { value: color }, uAccent: { value: accent }, uTime: { value: 0 }, uReveal: { value: -10 }, uOpacity: { value: 0.97 },
      uJaw: { value: 0 }, uWide: { value: 0 }, uSmile: { value: 0 }, uFrown: { value: 0 }, uSmirk: { value: 0 },
      uBottom: { value: 1.08 }, uTint: { value: new THREE.Color(0.08, 0.06, 0.12) },
    };
    const skinMat = new THREE.ShaderMaterial({ vertexShader: SKIN_V, fragmentShader: SKIN_F, uniforms: this.uni, transparent: true, extensions: { derivatives: true } as never });
    const eyeMat = new THREE.ShaderMaterial({ vertexShader: SKIN_V, fragmentShader: EYE_F, uniforms: this.uni });
    const darkMat = new THREE.ShaderMaterial({ vertexShader: SKIN_V, fragmentShader: FLAT_F, uniforms: this.uni });

    // ---------- głowa ----------
    const hg = new THREE.SphereGeometry(1, 180, 140);
    const hp = hg.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < hp.count; i++) {
      const p = headShape(V(hp.getX(i), hp.getY(i), hp.getZ(i)).normalize());
      hp.setXYZ(i, p.x, p.y, p.z);
    }
    hg.computeVertexNormals();
    addAttrs(hg, p => {
      const front = sm(0.02, 0.07, p.z);
      const jaw = p.y < MOUTH_Y ? sm(MOUTH_Y, MOUTH_Y - 0.02, p.y) * sm(-0.01, 0.05, p.z) * (1 - sm(0.045, 0.065, Math.abs(p.x))) : 0;
      const lip = front * g2(p.x * p.x * 0.5 + (p.y - MOUTH_Y) ** 2 * 3.5, 0.014) * 0.9
        + front * 0.18 * g2((Math.abs(p.x) - 0.042) ** 2 + (p.y + 0.02) ** 2, 0.016);  // rumieńce
      const corner = front * g2((Math.abs(p.x) - 0.021) ** 2 + (p.y - MOUTH_Y) ** 2, 0.012);
      return [jaw, Math.min(1, lip), corner, 0];
    });
    this.head.add(new THREE.Mesh(hg, skinMat));

    // wnętrze ust
    this.mouthIn = new THREE.Mesh(new THREE.SphereGeometry(0.02, 24, 12), darkMat);
    const mpos = surfaceAt(0, MOUTH_Y);
    this.mouthIn.position.set(0, MOUTH_Y - 0.002, mpos.z - 0.012);
    this.mouthIn.scale.set(1, 0.12, 0.5);
    addAttrs(this.mouthIn.geometry);
    this.head.add(this.mouthIn);

    // uszy
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), skinMat);
      addAttrs(e.geometry);
      e.scale.set(0.006, 0.022, 0.013);
      e.position.set(s * 0.069, 0.0, -0.006);
      e.rotation.y = s * 0.35;
      this.head.add(e);
    }

    // ---------- oczy ----------
    for (const s of [-1, 1]) {
      const sp = surfaceAt(s * EYE_X, EYE_Y);
      const r = 0.0128;
      const c = V(s * EYE_X, EYE_Y, sp.z - r * 0.62);
      const ball = new THREE.Group(); ball.position.copy(c);
      const bm = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 30), eyeMat);
      addAttrs(bm.geometry);
      ball.add(bm);
      this.head.add(ball);
      this.eyes.push(ball);

      // górna powieka (+ rzęsy i eyeliner)
      const lid = new THREE.Group(); lid.position.copy(c);
      const lg = new THREE.SphereGeometry(r * 1.07, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2);
      addAttrs(lg);
      lid.add(new THREE.Mesh(lg, skinMat));
      const lashPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * Math.PI;
        lashPts.push(V(Math.cos(a) * r * 1.09 * -1, 0.0004, Math.sin(a) * r * 1.09));
      }
      // skrzydełko na zewnątrz
      const outer = lashPts[s < 0 ? 0 : 24].clone();
      const wing = [outer, outer.clone().add(V(s * 0.0035, 0.0018, -0.0012)), outer.clone().add(V(s * 0.0065, 0.0035, -0.003))];
      const lashCurve = new THREE.CatmullRomCurve3(s < 0 ? [...wing.reverse(), ...lashPts.slice(1)] : [...lashPts.slice(0, -1), ...wing]);
      const lash = new THREE.Mesh(new THREE.TubeGeometry(lashCurve, 60, 0.0011, 6), darkMat);
      addAttrs(lash.geometry);
      lid.add(lash);
      this.head.add(lid);
      this.upperLids.push(lid);

      const low = new THREE.Mesh(new THREE.SphereGeometry(r * 1.05, 40, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), skinMat);
      addAttrs(low.geometry);
      low.position.copy(c);
      low.rotation.x = 0.62;
      this.head.add(low);
      this.lowerLids.push(low);

      // brew
      const bp: THREE.Vector3[] = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12, x = s * (EYE_X - 0.012 + t * 0.028);
        const y = EYE_Y + 0.019 + Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.62) * 0.004 - t * 0.0015;
        const q = surfaceAt(x, y);
        bp.push(V(q.x, q.y, q.z + 0.0008));
      }
      const brow = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(bp), 40, 0.0008, 6), darkMat);
      brow.scale.set(1, 1.4, 1);
      addAttrs(brow.geometry);
      this.head.add(brow);
      this.brows.push(brow);
    }

    // ---------- szyja + tors: gładka suma brył (SDF), siatka z promieni od osi ----------
    const seg = 180, rows = 170, y0 = -0.075, y1 = -0.47, AXZ = -0.012;
    const pos: number[] = [], idx: number[] = [];
    for (let j = 0; j <= rows; j++) {
      const y = y0 + (y1 - y0) * (j / rows);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
        let r = 0.32;
        for (let k = 0; k < 90; k++) {                 // sphere tracing do środka
          const d = torsoSDF(dx * r, y, AXZ + dz * r);
          if (d < 0.00015) break;
          r -= Math.max(d, 0.0004);
          if (r <= 0.001) { r = 0.001; break; }
        }
        pos.push(dx * r, y, AXZ + dz * r);
      }
    }
    // wygładzenie siatki (usuwa "zmarszczki" z łączeń brył)
    const W = seg + 1, tmp = new Float32Array(pos.length);
    for (let pass = 0; pass < 3; pass++) {
      tmp.set(pos);
      for (let j = 1; j < rows; j++) for (let i = 0; i <= seg; i++) {
        const c = j * W + i, l = j * W + (i === 0 ? seg - 1 : i - 1), r = j * W + (i === seg ? 1 : i + 1), u = c - W, d = c + W;
        for (let k = 0; k < 3; k += 2) pos[c * 3 + k] = tmp[c * 3 + k] * 0.4 + (tmp[l * 3 + k] + tmp[r * 3 + k] + tmp[u * 3 + k] + tmp[d * 3 + k]) * 0.15;
      }
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + seg + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    tg.setIndex(idx);
    tg.computeVertexNormals();
    addAttrs(tg, () => [0, 0, 0, 1]);
    const torso = new THREE.Mesh(tg, skinMat);
    torso.scale.set(0.93, 1, 0.95);
    this.body.add(torso);

    // choker
    const ch = new THREE.Mesh(new THREE.TorusGeometry(0.0425, 0.0026, 10, 72), darkMat);
    addAttrs(ch.geometry);
    ch.rotation.x = Math.PI / 2; ch.position.set(0, -0.118, -0.014); ch.scale.set(0.95, 0.95, 1);
    this.body.add(ch);

    this.group.add(this.body);
    this.body.position.y = this.headY;
    this.neck.position.y = -0.075;
    this.body.add(this.neck);
    this.neck.add(this.head);
    this.head.position.y = 0.075 + 0.006;
    this.head.scale.setScalar(1.13);
    this.group.traverse(o => { if ((o as THREE.Mesh).isMesh) o.frustumCulled = false; });
  }

  setColors(color: THREE.Color, accent: THREE.Color) { this.uni.uColor.value = color; this.uni.uAccent.value = accent; }
  setReveal(y: number) { this.uni.uReveal.value = y; }

  apply(p: Pose, t: number) {
    const u = this.uni;
    u.uTime.value = t; u.uJaw.value = p.jaw; u.uWide.value = p.wide; u.uSmile.value = p.smile;
    u.uFrown.value = p.frown; u.uSmirk.value = p.smirk;
    this.neck.rotation.set(-p.pitch * 0.85, p.yaw * 0.85, p.roll * 0.8, "YXZ");
    this.body.position.y = this.headY + p.breath * 0.0015;
    this.body.scale.set(1 + p.breath * 0.003, 1, 1 + p.breath * 0.006);
    this.body.rotation.y = p.yaw * 0.1;
    this.eyes.forEach(e => e.rotation.set(-p.lookY * 0.28, p.lookX * 0.38, 0));
    const blinks = [p.blinkL, p.blinkR];
    this.upperLids.forEach((l, i) => {
      const open = -0.42 - p.lookY * 0.2, closed = Math.PI / 2 - 0.05;
      l.rotation.x = open + (closed - open) * blinks[i];
    });
    this.lowerLids.forEach(l => (l.rotation.x = 0.62 - p.smile * 0.12));
    this.brows.forEach((b, i) => { b.position.y = p.brow * 0.003 + (i === 1 ? p.browAsym * 0.002 : 0) - p.frown * 0.001; });
    this.mouthIn.scale.y = 0.12 + p.jaw * 0.75;
    this.mouthIn.position.y = MOUTH_Y - 0.002 - p.jaw * 0.007;
  }
}
