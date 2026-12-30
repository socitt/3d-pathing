import * as THREE from 'three';
import { VOX, SOLID, index } from '../src/world.js';
import { Planner, pathLength, toMetres } from '../src/planner.js';
import { Env, make } from '../src/env.js';
import { Policy } from '../src/policy.js';
import { STEP } from '../src/body.js';
import { STANDARD } from '../src/shape.js';
import { rays, EYE } from '../src/eyes.js';

import { stage, buildWorld, worldMaterial, Creature, standard, flat, capsule, disc, INK, RED, BLUE } from './draw.js';

const $ = (id) => document.getElementById(id);
const { renderer, scene, camera } = stage($('view'));
let faces, seenAttr;
let seenCount = 0;
function reveal(i, time) {
  const list = faces.get(i); if (!list || seenAttr.array[list[0] * 6] >= 0) return;
  for (const f of list) seenAttr.array.fill(time, f * 6, f * 6 + 6);
  seenCount++; seenAttr.needsUpdate = true;
}

let creature;
const many = (geometry, material, n) => { const m = new THREE.InstancedMesh(geometry, material, n); m.frustumCulled = false; scene.add(m); return m; };
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), A = new THREE.Vector3(), D = new THREE.Vector3();

// ---- route, trail, goal, gaze ----
const DOTS = 400;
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
  if (!memory) { ({ faces, seenAttr } = buildWorld(scene, level.world)); seenCount = 0; total = faces.size; }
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
  const P = (creature ??= new Creature(scene, STANDARD)).draw(env.body);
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
