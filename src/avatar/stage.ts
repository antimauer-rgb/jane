// Scena hologramu: projektor, wiązka światła, pył, materializacja, kamera.
import * as THREE from "three";
import { Animator } from "./animator";
import { SculptJane } from "./sculpt";
import { ModelJane } from "./model";

const BEAM_V = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const BEAM_F = `uniform vec3 uColor; uniform float uTime, uPower; varying vec2 vUv;
void main(){
  float a = pow(1.0 - vUv.y, 1.6) * 0.16 * uPower;
  a *= 0.75 + 0.25 * sin(vUv.x * 80.0 + uTime * 2.0) * sin(vUv.x * 23.0 - uTime);
  vec3 c = uColor * a; gl_FragColor = vec4(c, max(c.r, max(c.g, c.b)));
}`;
const RING_F = `uniform vec3 uColor, uAccent; uniform float uTime, uPower, uLevel; varying vec2 vUv;
void main(){
  vec2 c = vUv - 0.5; float r = length(c) * 2.0; float ang = atan(c.y, c.x);
  float g = 0.0;
  g += smoothstep(0.012, 0.0, abs(r - 0.96)) * 1.2;
  g += smoothstep(0.008, 0.0, abs(r - 0.82)) * step(0.0, sin(ang * 24.0 + uTime * 1.5)) * 0.9;
  g += smoothstep(0.02, 0.0, abs(r - 0.66 - uLevel * 0.08)) * (0.6 + uLevel * 1.5);
  g += smoothstep(0.006, 0.0, abs(r - 0.5)) * step(0.6, sin(ang * 3.0 - uTime * 0.8)) * 0.8;
  g += smoothstep(0.55, 0.0, r) * 0.25;
  vec3 col = mix(uColor, uAccent, step(0.6, sin(ang * 3.0 - uTime * 0.8)) * smoothstep(0.006, 0.0, abs(r - 0.5)));
  vec3 o = col * g * uPower; gl_FragColor = vec4(o, clamp(max(o.r, max(o.g, o.b)), 0.0, 1.0));
}`;

const ADD = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor } as const;

export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(28, 1, 0.05, 20);
  anim = new Animator();
  color = new THREE.Color();
  accent = new THREE.Color("#ff3cbe");
  avatar: SculptJane | ModelJane;
  private avatarRoot = new THREE.Group();
  private beam: THREE.Mesh; private ring: THREE.Mesh; private dust: THREE.Points;
  private power = 0; private targetPower = 0;
  private reveal = 0; private revealing = false; private revealStart = 0;
  private clock = new THREE.Clock();
  private t = 0;
  private baseY = 1.2;
  private focusY = 1.47;
  private lookTarget = new THREE.Vector2();
  hue = 190;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0x000000, 0);
    this.setHue(this.hue);

    this.avatar = new SculptJane(this.color, this.accent);
    this.avatarRoot.add(this.avatar.group);
    this.scene.add(this.avatarRoot);

    const uni = { uColor: { value: this.color }, uAccent: { value: this.accent }, uTime: { value: 0 }, uPower: { value: 0 }, uLevel: { value: 0 } };
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.13, 0.55, 48, 1, true),
      new THREE.ShaderMaterial({ vertexShader: BEAM_V, fragmentShader: BEAM_F, uniforms: uni, transparent: true, depthWrite: false,
        ...ADD, side: THREE.DoubleSide }));
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42),
      new THREE.ShaderMaterial({ vertexShader: BEAM_V, fragmentShader: RING_F, uniforms: uni, transparent: true, depthWrite: false,
        ...ADD }));
    this.ring.rotation.x = -Math.PI / 2;
    const n = 260, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 0.16;
      pos.set([Math.cos(a) * r, Math.random() * 0.55, Math.sin(a) * r], i * 3);
    }
    const dg = new THREE.BufferGeometry(); dg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: this.color, size: 0.0028, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false }));
    this.scene.add(this.beam, this.ring, this.dust);
    this.beam.visible = false; this.ring.visible = false; this.dust.visible = false;   // czysty wygląd
    this.layout();
    window.addEventListener("resize", () => this.resize());
    new ResizeObserver(() => this.resize()).observe(canvas);
    window.addEventListener("mousemove", e => {
      this.lookTarget.set(e.clientX / window.innerWidth * 2 - 1, -(e.clientY / window.innerHeight * 2 - 1));
    });
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  setHue(h: number) {
    this.hue = h;
    this.color.setHSL(h / 360, 1, 0.58);
    document.documentElement.style.setProperty("--hue", String(h));
  }

  private layout() {
    const headY = this.avatar.headY;
    this.baseY = headY - (this.avatar instanceof SculptJane ? 0.47 : 0.43);
    this.focusY = headY - (this.avatar instanceof SculptJane ? 0.17 : 0.1);
    this.beam.position.y = this.baseY + 0.275;
    this.ring.position.y = this.baseY;
    this.dust.position.y = this.baseY;
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // dopasuj odległość tak, by popiersie mieściło się w pionie i poziomie
    const needH = this.avatar instanceof SculptJane ? 0.74 : 0.78, needW = 0.5;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const dH = needH / 2 / Math.tan(vfov / 2);
    const dW = needW / 2 / (Math.tan(vfov / 2) * this.camera.aspect);
    const d = Math.max(dH, dW);
    this.camera.position.set(0, this.focusY + 0.03, d);
    this.camera.lookAt(0, this.focusY, 0);
    this.camera.updateProjectionMatrix();
  }

  async useModel(buf: ArrayBuffer | null) {
    let next: SculptJane | ModelJane;
    if (buf) {
      try { next = await ModelJane.load(buf, this.color, this.accent); }
      catch (e) { console.error("Model nie wczytany", e); throw e; }
    } else next = new SculptJane(this.color, this.accent);
    this.avatarRoot.remove(this.avatar.group);
    this.avatar = next;
    this.avatarRoot.add(next.group);
    this.layout();
    this.materialize(1.6);
  }

  /** Projektor się włącza i Jane "drukuje się" od dołu */
  materialize(duration = 2.4) {
    this.targetPower = 1;
    this.revealing = true;
    this.revealStart = this.t;
    this.revealDur = duration;
    this.anim.kickGlitch(1.5);
  }
  private revealDur = 2.4;

  powerDown() { this.targetPower = 0.15; }

  private frame() {
    const dt = this.clock.getDelta();
    this.t += dt;
    const t = this.t;
    this.power += (this.targetPower - this.power) * Math.min(1, dt * 2.5);
    const top = this.avatar.headY + 0.2, bottom = this.baseY;
    if (this.revealing) {
      const k = Math.min(1, (t - this.revealStart) / this.revealDur);
      this.reveal = bottom + (top - bottom) * (1 - Math.pow(1 - k, 2));
      if (k >= 1) { this.revealing = false; this.reveal = 10; }
    } else if (this.power < 0.05) this.reveal = bottom;
    this.avatar.setReveal(this.reveal);

    this.anim.update(dt);
    const p = this.anim.pose;
    if (this.avatar instanceof SculptJane) this.avatar.apply(p, t);
    else this.avatar.apply(p, t, dt);
    // lekkie unoszenie
    this.avatarRoot.position.y = Math.sin(t * 0.9) * 0.004;

    const u = (this.ring.material as THREE.ShaderMaterial).uniforms;
    u.uTime.value = t; u.uPower.value = this.power;
    u.uLevel.value += ((this.anim.state === "listening" ? this.anim.micLevel : this.anim.state === "speaking" ? p.jaw : 0) - u.uLevel.value) * 0.3;
    (this.dust.material as THREE.PointsMaterial).opacity = 0.7 * this.power;
    const dp = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < dp.count; i++) {
      let y = dp.getY(i) + dt * 0.03 * (0.5 + (i % 7) / 7);
      if (y > 0.55) y = 0;
      dp.setY(i, y);
    }
    dp.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }
}
