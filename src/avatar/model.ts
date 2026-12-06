// Realistyczny model (VRM z VRoid / GLB z blendshape'ami ARKit np. z Avaturn) w shaderze hologramu.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm";
import type { Pose } from "./animator";

const HOLO_VERT = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
varying vec3 vN; varying vec3 vV; varying vec2 vUv; varying float vY;
void main(){
  vUv = uv;
  #include <skinbase_vertex>
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vN = normalize(normalMatrix * objectNormal);
  vV = normalize(-mvPosition.xyz);
  vY = (modelMatrix * vec4(transformed, 1.0)).y;
}`;

const HOLO_FRAG = /* glsl */ `
uniform vec3 uColor, uAccent; uniform float uTime, uReveal, uGlitch, uHair, uOpacity; uniform sampler2D uMap; uniform float uHasMap;
varying vec3 vN; varying vec3 vV; varying vec2 vUv; varying float vY;
float h(float n){ return fract(sin(n)*43758.5453); }
void main(){
  if (vY > uReveal) discard;
  vec4 tex = uHasMap > 0.5 ? texture2D(uMap, vUv) : vec4(0.7);
  if (tex.a < 0.3) discard;
  float lum = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
  float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
  float scan = 0.98 + 0.02 * sin(vY * 700.0 - uTime * 6.0);
  float band = step(0.93, h(floor(vY * 60.0 + uTime * 9.0))) * uGlitch;
  vec3 col;
  float a;
  if (uHair > 0.5 || lum < 0.12) {
    // czarne włosy / ciemne elementy: ciemne, zasłaniają, z obrysem
    col = mix(vec3(0.015, 0.0, 0.035), uColor * 0.8, rim * 0.7);
    a = 0.82 + rim * 0.18;
  } else {
    vec3 base = uHasMap > 0.5 ? mix(tex.rgb, vec3(lum), 0.25) : vec3(0.9, 0.93, 1.0);
    col = base * mix(vec3(1.0), uColor, 0.18) * (0.55 + 0.45 * lum) + uColor * rim * 0.9;
    col = mix(col, uAccent, smoothstep(0.75, 1.0, rim) * 0.25);
    a = 0.94 + rim * 0.06;
  }
  col *= scan;
  col += uColor * band * 0.8;
  float edge = smoothstep(uReveal - 0.03, uReveal, vY);
  col += uColor * edge * 2.0;
  gl_FragColor = vec4(col, clamp(a + edge, 0.0, 1.0) * uOpacity);
}`;

function holoMaterial(orig: THREE.Material, color: THREE.Color, accent: THREE.Color, shared: { [k: string]: THREE.IUniform }) {
  const map = (orig as THREE.MeshStandardMaterial).map ?? null;
  const name = (orig.name || "").toLowerCase();
  const hair = /hair|włos|bangs|fringe/.test(name) ? 1 : 0;
  return new THREE.ShaderMaterial({
    vertexShader: HOLO_VERT, fragmentShader: HOLO_FRAG, transparent: true, depthWrite: true,
    side: THREE.FrontSide,
    uniforms: {
      ...shared, uColor: { value: color }, uAccent: { value: accent }, uMap: { value: map },
      uHasMap: { value: map ? 1 : 0 }, uHair: { value: hair },
    },
  });
}

// mapowanie póz na blendshape'y ARKit (Avaturn, RPM, itp.)
const ARKIT: Record<string, (p: Pose) => number> = {
  jawOpen: p => p.jaw * 0.75,
  mouthFunnel: p => p.jaw * (1 - p.wide) * 0.35,
  mouthPucker: p => p.jaw * (1 - p.wide) * 0.2,
  mouthStretchLeft: p => p.wide * p.jaw * 0.4, mouthStretchRight: p => p.wide * p.jaw * 0.4,
  mouthSmileLeft: p => p.smile * 0.7, mouthSmileRight: p => p.smile * 0.7 + p.smirk * 0.3,
  mouthFrownLeft: p => p.frown, mouthFrownRight: p => p.frown,
  eyeBlinkLeft: p => p.blinkL, eyeBlinkRight: p => p.blinkR,
  eyeSquintLeft: p => p.smile * 0.3, eyeSquintRight: p => p.smile * 0.3,
  browInnerUp: p => Math.max(0, p.brow) * 0.8 + p.frown * 0.3,
  browOuterUpLeft: p => Math.max(0, p.brow) * 0.6, browOuterUpRight: p => Math.max(0, p.brow) * 0.6 + p.browAsym * 0.4,
  browDownLeft: p => Math.max(0, -p.brow), browDownRight: p => Math.max(0, -p.brow),
  eyeLookOutLeft: p => Math.max(0, -p.lookX), eyeLookInRight: p => Math.max(0, -p.lookX),
  eyeLookInLeft: p => Math.max(0, p.lookX), eyeLookOutRight: p => Math.max(0, p.lookX),
  eyeLookUpLeft: p => Math.max(0, p.lookY), eyeLookUpRight: p => Math.max(0, p.lookY),
  eyeLookDownLeft: p => Math.max(0, -p.lookY), eyeLookDownRight: p => Math.max(0, -p.lookY),
  cheekSquintLeft: p => p.smile * 0.3, cheekSquintRight: p => p.smile * 0.3,
};

export class ModelJane {
  group = new THREE.Group();
  headY = 1.5;
  private vrm: VRM | null = null;
  private morphMeshes: THREE.Mesh[] = [];
  private bones: { head?: THREE.Object3D; neck?: THREE.Object3D; spine?: THREE.Object3D; chest?: THREE.Object3D } = {};
  private shared = { uTime: { value: 0 }, uReveal: { value: -10 }, uGlitch: { value: 0 }, uOpacity: { value: 1 } };
  private mats: THREE.ShaderMaterial[] = [];
  private base = new Map<THREE.Object3D, THREE.Quaternion>();

  static async load(buf: ArrayBuffer, color: THREE.Color, accent: THREE.Color): Promise<ModelJane> {
    const m = new ModelJane();
    const loader = new GLTFLoader();
    loader.register(parser => new VRMLoaderPlugin(parser));
    const gltf = await loader.parseAsync(buf, "");
    const vrm: VRM | undefined = gltf.userData.vrm;
    const root: THREE.Object3D = vrm ? vrm.scene : gltf.scene;
    if (vrm) {
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.rotateVRM0(vrm);
      m.vrm = vrm;
      const h = vrm.humanoid;
      m.bones = { head: h.getNormalizedBoneNode("head") ?? undefined, neck: h.getNormalizedBoneNode("neck") ?? undefined,
        spine: h.getNormalizedBoneNode("spine") ?? undefined, chest: h.getNormalizedBoneNode("chest") ?? undefined };
      // ręce w dół (z T-pose)
      h.getNormalizedBoneNode("leftUpperArm")?.rotation.set(0, 0, -1.2);
      h.getNormalizedBoneNode("rightUpperArm")?.rotation.set(0, 0, 1.2);
    } else {
      root.traverse(o => {
        const n = o.name.toLowerCase();
        if (!m.bones.head && /(^|[^a-z])head$|head$/.test(n) && !/end|top/.test(n)) m.bones.head = o;
        if (!m.bones.neck && /neck$/.test(n)) m.bones.neck = o;
        if (!m.bones.spine && /spine2?$/.test(n)) m.bones.spine = o;
        if (/leftarm$/.test(n)) o.rotation.z += 1.15;
        if (/rightarm$/.test(n)) o.rotation.z -= 1.15;
      });
    }
    root.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const ms = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const hm = ms.map(x => holoMaterial(x, color, accent, m.shared));
      m.mats.push(...hm);
      mesh.material = Array.isArray(mesh.material) ? hm : hm[0];
      mesh.frustumCulled = false;
      if (mesh.morphTargetDictionary) m.morphMeshes.push(mesh);
    });
    for (const b of Object.values(m.bones)) if (b) m.base.set(b, b.quaternion.clone());
    m.group.add(root);
    root.updateMatrixWorld(true);
    const hp = new THREE.Vector3();
    if (m.bones.head) { m.bones.head.getWorldPosition(hp); m.headY = hp.y + 0.07; }
    else { const box = new THREE.Box3().setFromObject(root); m.headY = box.max.y - 0.1; }
    // wycentruj
    root.position.x -= hp.x;
    return m;
  }

  setColors(color: THREE.Color, accent: THREE.Color) {
    for (const mt of this.mats) { mt.uniforms.uColor.value = color; mt.uniforms.uAccent.value = accent; }
  }
  setReveal(y: number) { this.shared.uReveal.value = y; }

  apply(p: Pose, t: number, dt: number) {
    this.shared.uTime.value = t;
    this.shared.uGlitch.value = p.glitch;
    const e = new THREE.Euler();
    const rot = (b: THREE.Object3D | undefined, k: number) => {
      if (!b) return;
      const base = this.base.get(b)!;
      e.set(-p.pitch * k, p.yaw * k, p.roll * k, "YXZ");
      b.quaternion.copy(base).multiply(new THREE.Quaternion().setFromEuler(e));
    };
    rot(this.bones.head, 0.6);
    rot(this.bones.neck, 0.4);
    if (this.bones.chest || this.bones.spine) {
      const b = (this.bones.chest || this.bones.spine)!;
      b.quaternion.copy(this.base.get(b)!).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(p.breath * 0.012, p.yaw * 0.1, 0)));
    }
    if (this.vrm) {
      const em = this.vrm.expressionManager;
      if (em) {
        em.setValue("aa", p.jaw * (0.6 + 0.4 * (1 - p.wide)));
        em.setValue("ih", p.jaw * p.wide * 0.6);
        em.setValue("ou", p.jaw * (1 - p.wide) * 0.3);
        em.setValue("blinkLeft", p.blinkL);
        em.setValue("blinkRight", p.blinkR);
        em.setValue("happy", Math.min(1, p.smile * 0.8));
        em.setValue("sad", p.frown);
        em.setValue("surprised", Math.max(0, p.brow - 0.5));
      }
      if (this.vrm.lookAt) {
        this.vrm.lookAt.yaw = p.lookX * 12;
        this.vrm.lookAt.pitch = p.lookY * 8;
      }
      this.vrm.update(dt);
    } else {
      for (const mesh of this.morphMeshes) {
        const dict = mesh.morphTargetDictionary!, inf = mesh.morphTargetInfluences!;
        for (const k in ARKIT) { const i = dict[k]; if (i !== undefined) inf[i] = Math.max(0, Math.min(1, ARKIT[k](p))); }
        const v = dict["viseme_aa"]; if (v !== undefined) inf[v] = p.jaw;
      }
    }
  }
}

// ---- przechowywanie modelu użytkownika (IndexedDB) ----
const DB = "jane-avatar";
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function saveAvatarFile(buf: ArrayBuffer | null) {
  const db = await idb();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction("files", "readwrite");
    if (buf) tx.objectStore("files").put(buf, "avatar"); else tx.objectStore("files").delete("avatar");
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
}
export async function loadAvatarFile(): Promise<ArrayBuffer | null> {
  try {
    const db = await idb();
    return await new Promise(res => {
      const r = db.transaction("files").objectStore("files").get("avatar");
      r.onsuccess = () => res((r.result as ArrayBuffer) ?? null);
      r.onerror = () => res(null);
    });
  } catch { return null; }
}
export async function bundledAvatar(): Promise<ArrayBuffer | null> {
  for (const f of ["/avatar/jane.vrm", "/avatar/jane.glb"]) {
    try {
      const r = await fetch(f);
      if (r.ok && !(r.headers.get("content-type") || "").includes("text/html")) return await r.arrayBuffer();
    } catch { /* brak */ }
  }
  return null;
}
