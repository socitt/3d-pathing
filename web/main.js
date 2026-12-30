import * as THREE from 'three';
import { VOX, NX, NY, NZ, LAYER, SOLID, FREE, index } from '../src/world.js';
import { Planner, pathLength, toMetres } from '../src/planner.js';
import { Env, make } from '../src/env.js';
import { Policy } from '../src/policy.js';
import { MUSCLES, FOOT, KNEE, TAIL, STEP } from '../src/body.js';
import { rays, EYE } from '../src/eyes.js';

const $ = (id) => document.getElementById(id), INK = 0x17130a, RED = 0xd3222a, BLUE = 0x1b3fd6, BG = 0xf5b31d;
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, preserveDrawingBuffer: true });
renderer.setClearColor(BG);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, 0.1, 80);
scene.add(new THREE.HemisphereLight(0xffffff, 0xd8a040, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-3, 8, 4); scene.add(sun);

// ---- world: every exposed face, hidden until the creature has seen it ----
const worldMaterial = new THREE.ShaderMaterial({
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
let mesh, faces, seenAttr;
function buildWorld(world) {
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
  seenAttr = new THREE.Float32BufferAttribute(new Float32Array(own.length * 6).fill(-1), 1); seenAttr.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('seen', seenAttr);
  worldMaterial.side = THREE.DoubleSide;
  mesh = new THREE.Mesh(g, worldMaterial); mesh.frustumCulled = false; scene.add(mesh);
  faces = new Map(); own.forEach((i, f) => { if (!faces.has(i)) faces.set(i, []); faces.get(i).push(f); });
}
let seenCount = 0;
function reveal(i, time) {
  const list = faces.get(i); if (!list || seenAttr.array[list[0] * 6] >= 0) return;
  for (const f of list) seenAttr.array.fill(time, f * 6, f * 6 + 6);
  seenCount++; seenAttr.needsUpdate = true;
}

// ---- creature ----
const standard = (color, o = {}) => new THREE.MeshLambertMaterial({ color, ...o });
const capsule = new THREE.CylinderGeometry(1, 1, 1, 10), ball = new THREE.SphereGeometry(1, 14, 10);
const many = (geometry, material, n) => { const m = new THREE.InstancedMesh(geometry, material, n); m.frustumCulled = false; scene.add(m); return m; };
const BONES = [[0, 1], [2, 3], [0, 4], [1, 5], [2, 6], [3, 7], [4, 5], [6, 7]], SPINE = 5;
for (let l = 0; l < 4; l++) BONES.push([l, KNEE + l], [KNEE + l, FOOT + l]);
BONES.push([TAIL, TAIL + 1], [TAIL + 1, TAIL + 2]);
const LIGAMENTS = [[0, 5], [1, 4], [2, 7], [3, 6], [0, 6], [1, 7], [4, 2], [5, 3]];
const bones = many(capsule, standard(INK), BONES.length + SPINE), joints = many(ball, standard(INK), 20), ribs = many(new THREE.TorusGeometry(1, 0.07, 6, 20), standard(INK), 4);
const muscles = many(ball, standard(0xffffff), MUSCLES.length), ligaments = many(capsule, standard(0xfffdf6), LIGAMENTS.length);
const eye = new THREE.Mesh(ball, standard(0xffffff)), pupil = new THREE.Mesh(ball, standard(BLUE)); scene.add(eye, pupil);
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3(), D = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), C = new THREE.Color();
const between = (m, i, a, b, r, stretch = 1) => { D.subVectors(b, a); const len = D.length() || 1e-6; Q.setFromUnitVectors(UP, D.divideScalar(len)); M.compose(A.addVectors(a, b).multiplyScalar(0.5), Q, S.set(r, len * stretch, r)); m.setMatrixAt(i, M); };
const nodes = Array.from({ length: 19 }, () => new THREE.Vector3());

function drawCreature(body) {
  nodes.forEach((n, i) => n.fromArray(body.p, 3 * i));
  const pose = body.pose(), P = new THREE.Vector3(...pose.pos), F = new THREE.Vector3(...pose.fwd), U = new THREE.Vector3(...pose.up);
  const at = (f, u) => P.clone().addScaledVector(F, f).addScaledVector(U, u);
  BONES.forEach(([a, b], i) => between(bones, i, nodes[a].clone(), nodes[b].clone(), i > 7 && i < 16 ? 0.024 : i > 15 ? 0.013 : 0.017));
  const line = [at(-0.36, 0.1), at(-0.12, 0.13), at(0.12, 0.13), at(0.34, 0.1), at(0.46, 0.17)];
  for (let i = 0; i < 4; i++) between(bones, BONES.length + i, line[i].clone(), line[i + 1].clone(), 0.028);
  between(bones, BONES.length + 4, line[4].clone(), at(0.62, 0.1), 0.035);
  nodes.forEach((n, i) => { const r = i >= FOOT && i < TAIL ? 0.042 : i >= KNEE && i < FOOT ? 0.036 : i >= TAIL ? 0.018 : 0.028; M.compose(i >= FOOT && i < TAIL ? n.clone().setY(n.y + 0.03) : n, Q.identity(), S.set(r, r, r)); joints.setMatrixAt(i, M); });
  M.compose(at(0.5, 0.16), Q.identity(), S.set(0.085, 0.075, 0.075)); joints.setMatrixAt(19, M);
  [-0.18, -0.06, 0.06, 0.18].forEach((f, i) => { Q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), F); M.compose(at(f, 0.02), Q, S.set(0.125, 0.125, 0.125)); ribs.setMatrixAt(i, M); });
  MUSCLES.forEach(([a, b], i) => {
    const pull = Math.min(1, Math.abs(body.force[i]) / 120);
    between(muscles, i, nodes[a].clone(), nodes[b].clone(), 0.014 + 0.022 * pull, 0.46);
    muscles.setColorAt(i, C.set(0xf0a08c).lerp(new THREE.Color(RED), Math.min(1, pull * 1.6)));
  });
  LIGAMENTS.forEach(([a, b], i) => between(ligaments, i, nodes[a].clone(), nodes[b].clone(), 0.006));
  for (const m of [bones, joints, ribs, muscles, ligaments]) m.instanceMatrix.needsUpdate = true;
  muscles.instanceColor.needsUpdate = true;
  eye.position.copy(at(0.555, 0.2)); eye.scale.setScalar(0.045); pupil.position.copy(at(0.587, 0.205)); pupil.scale.setScalar(0.026);
  return P;
}

// ---- route, trail, goal, gaze ----
const DOTS = 400, disc = new THREE.CylinderGeometry(1, 1, 1, 12);
const flat = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity });
const route = many(disc, flat(BLUE), DOTS), guess = many(disc, flat(BLUE, 0.3), DOTS), trail = many(disc, flat(INK), DOTS), ideal = many(disc, flat(RED), DOTS);
function dots(m, points, r, lift, keep = () => true) {
  let n = 0;
  for (const p of points) if (n < DOTS && keep(p)) { M.compose(A.set(p[0], p[1] + lift, p[2]), Q.identity(), S.set(r, 0.012, r)); m.setMatrixAt(n++, M); }
  m.count = n; m.instanceMatrix.needsUpdate = true;
}
const goal = new THREE.Group();
{ const pole = new THREE.Mesh(capsule, standard(INK)); pole.scale.set(0.022, 1.5, 0.022); pole.position.y = 0.75;
  const flag = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.02), standard(RED)); flag.position.set(0.26, 1.32, 0);
  const foot = new THREE.Mesh(disc, flat(RED)); foot.scale.set(0.22, 0.02, 0.22); goal.add(pole, flag, foot); scene.add(goal); }
const gaze = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * 90), 3)), new THREE.LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.16 }));
gaze.frustumCulled = false; scene.add(gaze);
function drawGaze(scan) {
  const d = rays(scan.yaw, scan.glance), a = gaze.geometry.attributes.position.array;
  for (let k = 0; k < 90; k++) {
    const i = (k * 193 + scan.glance * 37) % scan.depth.length, t = scan.depth[i] < EYE.range ? scan.depth[i] : 0;
    for (let c = 0; c < 3; c++) { a[6 * k + c] = scan.origin[c]; a[6 * k + 3 + c] = scan.origin[c] + t * d[3 * i + c]; }
  }
  gaze.geometry.attributes.position.needsUpdate = true;
}

// ---- running ----
let env, policy, obs, seed = +(new URLSearchParams(location.search).get('seed') || __FIRST__), playing = true, rate = 1, total = 1, restart = 0;
const orbit = { yaw: -2.35, pitch: 0.72, dist: 7.5 }, look = new THREE.Vector3();
function load(level, memory) {
  env = new Env(level); policy = new Policy({}, memory); obs = env.observe(); restart = 0;
  if (!memory) { buildWorld(level.world); seenCount = 0; total = faces.size; }
  goal.position.set(...env.goal); ideal.count = 0; look.set(...obs.pos);
  policy.memory.fresh.length = 0;
  $('best').textContent = '?'; $('again').disabled = false; play(true);
}
const play = (on) => { playing = on; $('play').textContent = on ? 'Pause' : 'Play'; $('play').setAttribute('aria-pressed', String(!on)); };
function status() {
  if (env.done) return env.result.success ? `Arrived. ${env.result.walked <= env.result.best * 1.03 ? 'That is as short as the best route.' : `${Math.round(100 * (env.result.walked / env.result.best - 1))}% longer than the best route, shown in red.`}` : `It ${env.result.why}. Try again from memory.`;
  if (!policy.path) return 'Looking for a way through';
  if (policy.backoff > 0) return 'Stuck. Backing up to try another way';
  if (policy.ref?.low < 0.5) return 'Crouching under a low roof';
  if (policy.ref && Math.abs(policy.ref.pitch) > 0.16) return policy.ref.pitch > 0 ? 'Climbing' : 'Climbing down';
  const dark = policy.route.slice(policy.at).some(([x, y, z]) => policy.memory.state[index(Math.round(x), y - 1, Math.round(z))] === 0);
  return dark ? 'Heading for ground it has not seen yet' : 'It can see the whole route now';
}
function finish() {
  dots(ideal, env.level.reference.filter((_, i) => i % 2 === 0), 0.045, 0.05);
  $('best').textContent = `${env.result.best.toFixed(1)} m`;
}
let clock = 0, last = 0, debt = 0, frame = 0;
function tick(simSeconds) {
  let n = Math.round(simSeconds / STEP);
  while (n-- > 0 && !env.done) {
    env.advance(policy.act(obs, env.step));
    if (env.done) finish(); else obs = env.observe();
    if (obs.scan && env.step % 6 === 0) drawGaze(obs.scan);
  }
}
function draw(dt) {
  clock += dt;
  for (const i of policy.memory.fresh) reveal(i, clock);
  policy.memory.fresh.length = 0;
  const P = drawCreature(env.body);
  gaze.visible = !env.done;
  if (frame++ % 4 === 0) {
    const known = (p) => policy.memory.state[index(Math.floor(p[0] / VOX), Math.max(0, Math.round(p[1] / VOX) - 1), Math.floor(p[2] / VOX))] === SOLID;
    const ahead = policy.path && !env.done ? policy.path.slice(policy.at + 2) : [];
    dots(route, ahead, 0.04, 0.02, known); dots(guess, ahead, 0.04, 0.02, (p) => !known(p));
    dots(trail, env.trail.filter((_, i) => i % Math.max(1, Math.ceil(env.trail.length / DOTS)) === 0), 0.03, 0.015);
    $('say').textContent = status();
    $('walked').textContent = `${pathLength(env.trail).toFixed(1)} m`;
    $('time').textContent = `${Math.round(env.step * STEP)} s`;
    $('seen').textContent = `${Math.round((100 * seenCount) / total)}%`;
  }
  look.lerp(P, 1 - Math.exp(-dt * 4));
  const w = innerWidth, h = innerHeight, panel = w < 800 ? $('panel').offsetHeight : 0;
  camera.position.set(look.x + orbit.dist * Math.cos(orbit.pitch) * Math.cos(orbit.yaw), look.y + orbit.dist * Math.sin(orbit.pitch), look.z + orbit.dist * Math.cos(orbit.pitch) * Math.sin(orbit.yaw));
  camera.aspect = w / h; camera.fov = w < h ? 52 : 38; camera.setViewOffset(w, h, 0, panel * 0.4, w, h); camera.lookAt(look); camera.updateMatrixWorld();
  const u = worldMaterial.uniforms; u.now.value = clock; u.body.value.copy(P); u.aspect.value = w / h;
  D.copy(P).applyMatrix4(camera.matrixWorldInverse); const depth = -D.z; D.copy(P).project(camera); u.screen.value.set(D.x, D.y, depth);
  renderer.render(scene, camera);
}
function resize() { renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(innerWidth, innerHeight, false); }
addEventListener('resize', resize); resize();

$('play').onclick = () => play(!playing);
$('speed').onclick = () => { rate = rate === 4 ? 1 : rate * 2; $('speed').textContent = `Speed ${rate}×`; };
$('ghost').onclick = () => { const on = worldMaterial.uniforms.ghost.value < 0.5; worldMaterial.uniforms.ghost.value = +on; $('ghost').setAttribute('aria-pressed', String(on)); };
const fresh = (s) => { seed = s; $('say').textContent = 'Building a world'; setTimeout(() => load(make(seed)), 30); };
$('next').onclick = () => fresh(seed + 1);
$('again').onclick = () => load(env.level.home || env.level, policy.memory);

// Drag to orbit, pinch or wheel to zoom, tap the ground to move the goal.
const touches = new Map(); let moved = 0, spread = 0;
const view = $('view');
view.onpointerdown = (e) => { view.setPointerCapture(e.pointerId); touches.set(e.pointerId, [e.clientX, e.clientY]); moved = touches.size > 1 ? 99 : 0; spread = 0; };
view.onpointermove = (e) => {
  const p = touches.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p[0], dy = e.clientY - p[1]; touches.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
  if (touches.size === 1) { orbit.yaw += dx * 0.007; orbit.pitch = Math.max(0.15, Math.min(1.5, orbit.pitch + dy * 0.006)); }
  else { const [a, b] = [...touches.values()], s = Math.hypot(a[0] - b[0], a[1] - b[1]); if (spread) zoom(spread / s); spread = s; }
};
const zoom = (k) => { orbit.dist = Math.max(2.2, Math.min(26, orbit.dist * k)); };
view.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
view.onpointerup = view.onpointercancel = (e) => { touches.delete(e.pointerId); if (moved < 8 && e.type === 'pointerup') retarget(e.clientX, e.clientY); };
function retarget(px, py) {
  const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((px / innerWidth) * 2 - 1, 1 - (py / innerHeight) * 2), camera);
  const o = ray.ray.origin, d = ray.ray.direction, w = env.level.world;
  for (let t = 0; t < 60; t += 0.02) {
    const x = Math.floor((o.x + d.x * t) / VOX), y = Math.floor((o.y + d.y * t) / VOX), z = Math.floor((o.z + d.z * t) / VOX);
    if (!w.solid(x, y, z) || policy.memory.state[index(x, y, z)] !== SOLID) continue;
    let top = y; while (w.solid(x, top, z)) top++;
    const here = env.ground(), from = [Math.floor(here[0] / VOX), Math.round(here[1] / VOX), Math.floor(here[2] / VOX)];
    const best = new Planner(w.state).plan(from, [x, top, z], { theta: true });
    if (!best) { $('say').textContent = 'No body this size can reach that spot'; frame = -90; return; }
    const target = best.points[best.points.length - 1];
    const world = Object.assign(Object.create(Object.getPrototypeOf(w)), w, { goal: target });
    const level = { ...env.level, world, reference: toMetres(best.points), home: env.level.home || env.level };
    const body = env.body, glance = env.glance; env = new Env(level); env.body = body; env.glance = glance; env.trail = [env.ground()];
    obs = env.observe(); policy.path = null; policy.dirty = true; goal.position.set(...env.goal); ideal.count = 0; $('best').textContent = '?'; play(true);
    return;
  }
}

if (__RECORD__) { rate = 0; window.shoot = (sim, wall) => { tick(sim); draw(wall); return [env.done, env.result?.why]; }; window.orbit = orbit; load(make(seed)); }
else {
  load(make(seed));
  requestAnimationFrame(function loop(t) {
    const dt = Math.min(0.05, (t - last) / 1000 || 0); last = t;
    if (playing && !env.done) { debt += dt * rate; const n = Math.floor(debt / STEP); debt -= n * STEP; tick(n * STEP); }
    draw(dt);
    requestAnimationFrame(loop);
  });
}
