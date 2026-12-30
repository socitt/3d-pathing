// Drawing shared by both pages: the voxel world and any creature shape.
import * as THREE from 'three';
import { VOX, NX, NY, NZ, SOLID, index } from '../src/world.js';

export const INK = 0x17130a, RED = 0xd3222a, BLUE = 0x1b3fd6, BG = 0xf5b31d;
export const standard = (color, o = {}) => new THREE.MeshLambertMaterial({ color, ...o });
export const flat = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity });
export const capsule = new THREE.CylinderGeometry(1, 1, 1, 10), ball = new THREE.SphereGeometry(1, 14, 10), disc = new THREE.CylinderGeometry(1, 1, 1, 12);
const hoop = new THREE.TorusGeometry(1, 0.07, 6, 20);

export function stage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setClearColor(BG);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, 0.1, 80);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8a040, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-3, 8, 4); scene.add(sun);
  const resize = () => { renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(innerWidth, innerHeight, false); };
  addEventListener('resize', resize); resize();
  return { renderer, scene, camera };
}

// ---- world: every exposed face, hidden until the creature has seen it ----
export const worldMaterial = new THREE.ShaderMaterial({
  uniforms: { now: { value: 0 }, ghost: { value: 0 }, body: { value: new THREE.Vector3() }, screen: { value: new THREE.Vector3() }, aspect: { value: 1 }, bg: { value: new THREE.Color(BG) } },
  vertexShader: `attribute float seen; attribute vec2 corner; uniform float now; varying vec3 at; varying vec3 n; varying vec2 uvw; varying float shown; varying vec4 clip;
    void main(){ at = position; n = normal; uvw = corner; shown = seen < 0. ? 0. : clamp((now - seen) * 3., 0., 1.);
    vec3 p = position; p.y -= (1. - shown) * step(0.001, shown) * .12; clip = projectionMatrix * modelViewMatrix * vec4(p, 1.); gl_Position = clip; }`,
  fragmentShader: `uniform vec3 body; uniform vec3 screen; uniform float ghost; uniform float aspect; uniform vec3 bg; varying vec3 at; varying vec3 n; varying vec2 uvw; varying float shown; varying vec4 clip;
    void main(){
      vec2 s = clip.xy / clip.w - screen.xy; s.x *= aspect;
      if (at.y > body.y - .1 && clip.w < screen.z - .3 && length(s) < .3 && mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.) < 1.) discard;
      if (at.y > body.y + .3 && clip.w < screen.z - .3 && length(s) < .17) discard;
      vec2 e = min(uvw, 1. - uvw); float line = 1. - smoothstep(0., .07, min(e.x, e.y));
      float tone = n.y > .5 ? 1. : abs(n.x) > .5 ? .74 : .86;
      vec3 c = vec3(1., .992, .965) * tone;
      if (n.y > .5) { c = mix(c, vec3(.99, .93, .78), clamp(1. - (at.y - .9) / 1.6, 0., 1.) * .55);
        float d = length(at.xz - body.xz); c *= 1. - .38 * smoothstep(.62, .12, d) * step(at.y, body.y); }
      c *= 1. - .07 * line;
      if (shown <= 0.) { if (ghost < .5) discard; c = mix(bg, bg * .82, line * .9 + (1. - tone) * .8); }
      else c = mix(bg, c, shown);
      gl_FragColor = vec4(c, 1.);
      #include <colorspace_fragment>
    }`,
});
let mesh;
export function buildWorld(scene, world) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); }
  const pos = [], nor = [], cor = [], own = [];
  const sides = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
  for (let y = 0; y < NY; y++) for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) {
    const i = index(x, y, z); if (world.state[i] !== SOLID) continue;
    for (const [a, b, c] of sides) {
      if (world.solid(x + a, y + b, z + c)) continue;
      const u = b ? [1, 0, 0] : [0, 1, 0], v = b ? [0, 0, -1] : [c, 0, -a].map((k) => k);
      const o = [x + 0.5 + a / 2, y + 0.5 + b / 2, z + 0.5 + c / 2];
      const quad = b ? [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] : [[-1, -1], [-1, 1], [1, 1], [-1, -1], [1, 1], [1, -1]];
      for (const [s, t] of quad) {
        for (let k = 0; k < 3; k++) pos.push((o[k] + (u[k] * s + v[k] * t) / 2) * VOX);
        nor.push(a, b, c); cor.push((s + 1) / 2, (t + 1) / 2);
      }
      own.push(i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('corner', new THREE.Float32BufferAttribute(cor, 2));
  const seenAttr = new THREE.Float32BufferAttribute(new Float32Array(own.length * 6).fill(-1), 1); seenAttr.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('seen', seenAttr);
  worldMaterial.side = THREE.DoubleSide;
  mesh = new THREE.Mesh(g, worldMaterial); mesh.frustumCulled = false; scene.add(mesh);
  const faces = new Map(); own.forEach((i, f) => { if (!faces.has(i)) faces.set(i, []); faces.get(i).push(f); });
  return { faces, seenAttr };
}

// ---- creature ----
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), A = new THREE.Vector3(), D = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1), C = new THREE.Color();
const between = (m, i, a, b, r, stretch = 1) => { D.subVectors(b, a); const len = D.length() || 1e-6; Q.setFromUnitVectors(UP, D.divideScalar(len)); M.compose(A.addVectors(a, b).multiplyScalar(0.5), Q, S.set(r, len * stretch, r)); m.setMatrixAt(i, M); };

export class Creature {
  constructor(scene, shape, { bone = INK, relaxed = 0xf0a08c, tense = RED } = {}) {
    this.scene = scene; this.shape = shape; this.relaxed = new THREE.Color(relaxed); this.tense = new THREE.Color(tense);
    const { legs, knee, foot, tail, count, muscles } = shape, L = legs.length;
    const dark = standard(bone), many = (g, mat, n) => { const m = new THREE.InstancedMesh(g, mat, n); m.frustumCulled = false; scene.add(m); return m; };
    const heavy = 0.55 + 0.45 * shape.scale;
    this.lines = []; // bones: [a, b, radius]
    for (let k = 0; k < shape.pairs; k++) this.lines.push([2 * k, 2 * k + 1, 0.017], [2 * k, L + 2 * k, 0.017], [2 * k + 1, L + 2 * k + 1, 0.017], [L + 2 * k, L + 2 * k + 1, 0.017]);
    for (let l = 0; l < L; l++) this.lines.push([l, knee + l, 0.024 * heavy], [knee + l, foot + l, 0.024 * heavy]);
    this.lines.push([tail, tail + 1, 0.013], [tail + 1, tail + 2, 0.013]);
    this.cords = []; // the ligaments that brace the trunk
    for (let k = 0; k < shape.pairs; k++) this.cords.push([2 * k, L + 2 * k + 1], [2 * k + 1, L + 2 * k]);
    for (let k = 0; k + 1 < shape.pairs; k++) for (const s of [0, 1]) this.cords.push([2 * k + s, L + 2 * k + 2 + s], [L + 2 * k + s, 2 * k + 2 + s]);
    if (shape.kneeSprings > 150) for (let l = 0; l < L; l++) this.cords.push([l, foot + l]);
    this.ribCount = Math.max(3, Math.round(shape.hx / 0.09));
    this.bones = many(capsule, dark, this.lines.length + 5); this.joints = many(ball, dark, count + 1); this.ribs = many(hoop, dark, this.ribCount);
    this.muscles = many(ball, standard(0xffffff), muscles.length); this.ligaments = many(capsule, standard(0xfffdf6), this.cords.length);
    this.eye = new THREE.Mesh(ball, standard(0xffffff)); this.pupil = new THREE.Mesh(ball, standard(BLUE)); scene.add(this.eye, this.pupil);
    this.nodes = Array.from({ length: count }, () => new THREE.Vector3());
    this.parts = [this.bones, this.joints, this.ribs, this.muscles, this.ligaments, this.eye, this.pupil];
  }
  remove() { for (const p of this.parts) { this.scene.remove(p); p.dispose?.(); } }
  draw(body) {
    const { shape, nodes, bones, joints, ribs, muscles, ligaments } = this, { hx, hy, hz } = shape, { knee, foot, tail, count } = shape;
    nodes.forEach((n, i) => n.fromArray(body.p, 3 * i));
    const pose = body.pose(), P = new THREE.Vector3(...pose.pos), F = new THREE.Vector3(...pose.fwd), U = new THREE.Vector3(...pose.up);
    const at = (f, u) => P.clone().addScaledVector(F, f).addScaledVector(U, u), h = Math.max(0.6, Math.min(1.4, 0.4 + 0.6 * hz / 0.16)); // head size
    this.lines.forEach(([a, b, r], i) => between(bones, i, nodes[a], nodes[b], r));
    const line = [at(-hx - 0.01, hy + 0.01), at(-hx * 0.34, hy + 0.04), at(hx * 0.34, hy + 0.04), at(hx - 0.01, hy + 0.01), at(hx + 0.11 * h, hy + 0.08 * h)], n = this.lines.length;
    for (let i = 0; i < 4; i++) between(bones, n + i, line[i], line[i + 1], 0.028);
    between(bones, n + 4, line[4], at(hx + 0.27 * h, hy + 0.01), 0.035 * h);
    nodes.forEach((p, i) => { const f = i >= foot && i < tail, r = f ? 0.042 : i >= knee && i < foot ? 0.036 : i >= tail ? 0.018 : 0.028; M.compose(f ? A.set(p.x, p.y + 0.03, p.z) : p, Q.identity(), S.set(r, r, r)); joints.setMatrixAt(i, M); });
    M.compose(at(hx + 0.15 * h, hy + 0.07 * h), Q.identity(), S.set(0.085 * h, 0.075 * h, 0.075 * h)); joints.setMatrixAt(count, M);
    for (let i = 0; i < this.ribCount; i++) { const f = hx * (-0.52 + (1.04 * i) / (this.ribCount - 1)); Q.setFromUnitVectors(FWD, F); M.compose(at(f, 0.02), Q, S.set(0.035 + hy, 0.035 + hy, 0.035 + hy)); ribs.setMatrixAt(i, M); }
    const thick = Math.sqrt(shape.strength) * (0.5 + 0.5 * shape.scale);
    shape.muscles.forEach(([a, b], i) => {
      const pull = Math.min(1, Math.abs(body.force[i]) / (120 * shape.strength));
      between(muscles, i, nodes[a], nodes[b], (0.014 + 0.022 * pull) * thick, 0.46);
      muscles.setColorAt(i, C.copy(this.relaxed).lerp(this.tense, Math.min(1, pull * 1.6)));
    });
    this.cords.forEach(([a, b], i) => between(ligaments, i, nodes[a], nodes[b], 0.006));
    for (const m of [bones, joints, ribs, muscles, ligaments]) m.instanceMatrix.needsUpdate = true;
    muscles.instanceColor.needsUpdate = true;
    this.eye.position.copy(at(hx + 0.205 * h, hy + 0.11 * h)); this.eye.scale.setScalar(0.045 * h);
    this.pupil.position.copy(at(hx + 0.237 * h, hy + 0.115 * h)); this.pupil.scale.setScalar(0.026 * h);
    return P;
  }
}
