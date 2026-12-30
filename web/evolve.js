import * as THREE from 'three';
import { stage, buildWorld, worldMaterial, Creature, standard, flat, capsule, disc, INK, RED, BLUE } from './draw.js';
import { COURSES, buildCourse, describe } from '../src/courses.js';
import { ANCESTOR, Evolution, spawn, grow, TIME } from '../src/evolve.js';
import { center } from '../src/world.js';
import { STEP } from '../src/body.js';

const $ = (id) => document.getElementById(id), LINEAGE = __LINEAGE__;
const { renderer, scene, camera } = stage($('view'));
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), A = new THREE.Vector3(), D = new THREE.Vector3();
const levels = {}, history = {};
const recorded = (id) => [...LINEAGE[id].history.slice(0, -1), { ...LINEAGE[id].history.at(-1), genome: LINEAGE[id].champion }];
for (const id of Object.keys(COURSES)) if (LINEAGE[id]) history[id] = recorded(id);
const winners = Object.values(LINEAGE).map((l) => l.champion);
const levelOf = (id) => (levels[id] ??= { world: buildCourse(id), reference: [[0, 0, 0], [1, 0, 0]], seed: id });

const many = (material, n) => { const m = new THREE.InstancedMesh(disc, material, n); m.frustumCulled = false; scene.add(m); return m; };
const goal = new THREE.Group();
{ const pole = new THREE.Mesh(capsule, standard(INK)); pole.scale.set(0.022, 1.5, 0.022); pole.position.y = 0.75;
  const flag = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.02), standard(RED)); flag.position.set(0.26, 1.32, 0);
  const foot = new THREE.Mesh(disc, flat(RED)); foot.scale.set(0.22, 0.02, 0.22); goal.add(pole, flag, foot); scene.add(goal); }
function dots(m, points, r, lift) {
  const n = Math.min(points.length, 400);
  for (let i = 0; i < n; i++) { const p = points[i]; M.compose(A.set(p[0], p[1] + lift, p[2]), Q.identity(), S.set(r, 0.012, r)); m.setMatrixAt(i, M); }
  m.count = n; m.instanceMatrix.needsUpdate = true;
}

class Racer {
  constructor(genome, lane, look, trailColor) {
    Object.assign(this, spawn(level, genome, 1));
    this.env.nudge = [0, lane]; this.env.yaw = 0; this.obs = this.env.reset(); this.x0 = this.obs.pos[0]; this.best = 0; this.moved = 0;
    this.creature = new Creature(scene, this.env.shape, look);
    this.trail = many(flat(trailColor), 400); this.route = many(flat(trailColor === INK ? BLUE : 0xb9a77c, 0.8), 400); this.shadow = many(flat(INK, 0.22), 1); this.shadow.count = lane > 0 ? 1 : 0;
  }
  step() {
    const { env, policy } = this;
    if (env.done) return;
    this.obs.scan = null;
    env.advance(policy.act(this.obs, env.step));
    if (env.step * STEP >= TIME && !env.done) env.finish('ran out of time');
    if (!env.done) this.obs = env.observe();
    const along = (this.obs.pos[0] - this.x0) / (env.goal[0] - this.x0);
    if (along > this.best + 0.01 && this.obs.contact.some((c) => c)) { this.best = along; this.moved = env.step; }
    if (!env.done && env.step - this.moved > 480) env.finish('could get no further');
  }
  get percent() { return `${Math.round(100 * Math.min(1, this.best))}%`; }
  get seconds() { return this.env.step * STEP; }
  get arrived() { return !!this.env.result?.success; }
  draw(full) {
    this.at = this.creature.draw(this.env.body);
    if (this !== now) { // the world shader already shades the ground under the followed racer
      const g = this.env.ground();
      M.compose(A.set(g[0], g[1] + 0.012, g[2]), Q.identity(), S.set(0.3, 0.004, 0.3)); this.shadow.setMatrixAt(0, M); this.shadow.instanceMatrix.needsUpdate = true;
    }
    if (full) {
      dots(this.trail, this.env.trail, 0.03, 0.015);
      dots(this.route, this.policy.path && !this.env.done ? this.policy.path.slice(this.policy.at + 2) : [], 0.035, 0.02);
    }
  }
  remove() { this.creature.remove(); for (const m of [this.trail, this.route, this.shadow]) { scene.remove(m); m.dispose(); } }
}

let course, level, picked = 0, old, now, family = [], ended = 0, rate = 1, live = null;
const orbit = { yaw: -2.55, pitch: 0.62, dist: 8.5 }, look = new THREE.Vector3();
const isRandom = (id) => id.startsWith('random-');
function open(id) {
  if (live) stop();
  if (isRandom(id)) history[id] = [{ fit: 0, mean: 0, genome: ANCESTOR }];
  else if (id === course) history[id] = recorded(id); // tapping the open course brings its recorded generations back
  course = id; level = levelOf(id);
  const { seenAttr } = buildWorld(scene, level.world); seenAttr.array.fill(0);
  goal.position.set(...center(level.world.goal));
  for (const b of $('courses').children) b.setAttribute('aria-pressed', String(b.dataset.id === id || (b.dataset.id === 'random' && isRandom(id))));
  choose(history[id].length - 1);
  if (isRandom(id) && !__RECORD__) start();
}
function choose(g) {
  picked = g; $('gen').max = history[course].length - 1; $('gen').value = g;
  race(); chart();
}
function race(lane = 0) {
  for (const r of [old, now, ...family]) r?.remove();
  const h = history[course][picked];
  old = new Racer(ANCESTOR, 0.9, { bone: 0x6f6650, relaxed: 0xe9dcc0, tense: 0xb9a77c }, 0x8a7d5c);
  now = new Racer(h.genome, lane, {}, INK);
  // Runners-up of the same generation, when it was bred here.
  family = (h.family || []).map((g, i) => new Racer(g, [-0.9, 1.7, -1.7][i], { bone: 0x7d3a2c, relaxed: 0xf6cdbd, tense: 0xe58a72 }, 0xc98a74));
  look.set(...now.env.body.pose().pos); debt = 0; count = 0; ended = 0;
}

const fmt = (g) => { const { shape } = grow(g); return [`${shape.legs.length}`, `${(100 * shape.leg).toFixed(0)} cm`, `${shape.mass.toFixed(1)} kg`]; };
const clock = (r) => (r.env.done && !r.arrived ? r.percent : `${r.seconds.toFixed(0)} s`);
function stats() {
  const cells = ['', 'Legs', 'Leg', 'Weight', 'Time', 'Original', ...fmt(ANCESTOR), clock(old), `Gen ${picked}`, ...fmt(history[course][picked].genome), clock(now)];
  const box = $('stats'); if (box.children.length !== cells.length) box.replaceChildren(...cells.map(() => document.createElement('span')));
  cells.forEach((c, i) => { if (box.children[i].textContent !== c) box.children[i].textContent = c; });
}
function chart() {
  const h = history[course], svg = $('curve').firstElementChild, w = svg.clientWidth || 340, H = 44, top = Math.max(...h.map((x) => x.fit)) + 4, low = Math.min(...h.map((x) => x.mean)) - 6, n = Math.max(1, h.length - 1);
  const x = (i) => (i / n) * w, y = (v) => H - ((v - low) / (top - low)) * H, line = (k) => h.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p[k]).toFixed(1)}`).join('');
  svg.innerHTML = `<path d="${line('fit')}L${w} ${H}L0 ${H}Z" fill="#efe6cf"/><path d="${line('mean')}" fill="none" stroke="#a5946a" stroke-width="1.5"/><path d="${line('fit')}" fill="none" stroke="#17130a" stroke-width="2.5"/><path d="M${x(picked)} -2V${H + 6}" stroke="#1b3fd6" stroke-width="3"/><circle cx="${x(picked)}" cy="${y(h[picked].fit)}" r="6" fill="#1b3fd6"/>`;
  $('label').textContent = `Generation ${picked} of ${h.length - 1}`;
}
function status() {
  const name = picked ? `Generation ${picked}` : isRandom(course) || live ? 'The original' : 'Generation 0';
  let text;
  if (now.env.done && !now.arrived) text = `${name} got ${now.percent} of the way.`;
  else if (now.arrived) text = `${name} arrived in ${now.seconds.toFixed(0)} s. The original ${old.arrived ? `took ${old.seconds.toFixed(0)} s` : old.env.done ? `got ${old.percent} of the way` : 'is still going'}.`;
  else text = `${describe(course, level.world)}.`;
  return live ? `${text} ${live.note}` : text;
}

// ---- evolving live, on spare cores ----
const url = URL.createObjectURL(new Blob([__WORKER__], { type: 'text/javascript' }));
function start() {
  const id = course, founders = isRandom(id) && !picked ? [ANCESTOR, ...winners] : [history[id][picked].genome], workers = Array.from({ length: Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1)) }, () => new Worker(url));
  const me = (live = { workers, note: 'Breeding…', follow: true });
  history[id] = history[id].slice(0, picked + 1);
  const evolution = new Evolution({ size: 18, seed: (Math.random() * 1e9) | 0, trials: 2, founders });
  const judge = (genomes, trials) => new Promise((done) => {
    const out = []; let next = 0, left = genomes.length;
    const give = (w) => { if (next < genomes.length) { const job = next++; w.postMessage({ job, id, genome: genomes[job], trials }); } };
    for (const w of workers) { w.onmessage = ({ data }) => { out[data.job] = data.result; me.note = `Next generation: ${genomes.length - --left} of ${genomes.length} tested.`; give(w); if (!left) done(out); }; give(w); }
  });
  $('evolve').textContent = 'Stop'; $('evolve').setAttribute('aria-pressed', 'true');
  (async () => {
    while (live === me) {
      const best = await evolution.step(judge);
      if (live !== me) return;
      const h = history[id];
      h.push({ fit: best.fit, mean: best.mean, seconds: best.seconds, arrived: best.arrived, genome: best.genome, family: best.family });
      $('gen').max = h.length - 1; me.waiting = me.follow; // shown as soon as the current race is over
      $('gen').value = picked;
      chart();
    }
  })();
}
function stop() { live.workers.forEach((w) => w.terminate()); live = null; $('evolve').textContent = 'Evolve from here'; $('evolve').setAttribute('aria-pressed', 'false'); }

// ---- running ----
let debt = 0, count = 0, last = 0, time = 5;
function tick(seconds) {
  debt += seconds;
  while (debt >= STEP) { debt -= STEP; old.step(); now.step(); for (const r of family) r.step(); }
  if (now.env.done) ended += seconds / rate;
  // While evolving, replay with the newest generation once this race is decided.
  if (live?.waiting && (ended > 1.5 || (picked === 0 && now.seconds > 6))) { live.waiting = false; choose(history[course].length - 1); }
}
const tags = [[$('tagA'), () => old, () => 'Original'], [$('tagB'), () => now, () => `Generation ${picked}`]];
function draw(dt) {
  time += dt;
  const full = count++ % 4 === 0;
  old.draw(full); now.draw(full); for (const r of family) r.draw(full);
  if (full) { $('say').textContent = status(); stats(); }
  const P = now.at; look.lerp(P, 1 - Math.exp(-dt * 4));
  const w = innerWidth, h = innerHeight, panel = w < 800 ? $('panel').offsetHeight : 0;
  camera.position.set(look.x + orbit.dist * Math.cos(orbit.pitch) * Math.cos(orbit.yaw), look.y + orbit.dist * Math.sin(orbit.pitch), look.z + orbit.dist * Math.cos(orbit.pitch) * Math.sin(orbit.yaw));
  camera.aspect = w / h; camera.fov = w < h ? 52 : 38; camera.setViewOffset(w, h, 0, panel * 0.3, w, h); camera.lookAt(look); camera.updateMatrixWorld();
  const u = worldMaterial.uniforms; u.now.value = time; u.body.value.copy(P); u.aspect.value = w / h;
  D.copy(P).applyMatrix4(camera.matrixWorldInverse); const depth = -D.z; D.copy(P).project(camera); u.screen.value.set(D.x, D.y, depth);
  for (const [el, who, text] of tags) {
    const r = who(); D.copy(r.at); D.y += r.env.shape.hy + 0.42; D.project(camera);
    const x = (D.x * 0.5 + 0.5) * w, y = (0.5 - D.y * 0.5) * h;
    el.hidden = D.z > 1 || x < 0 || x > w || y < 120 || y > h - panel; el.textContent = text(); el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
  }
  renderer.render(scene, camera);
}

const chip = (id, name, go) => { const b = document.createElement('button'); b.textContent = name; b.dataset.id = id; b.onclick = go; return b; };
$('courses').append(chip('random', 'Random map', () => open(`random-${1 + Math.floor(Math.random() * 9999)}`)), ...Object.keys(history).map((id) => chip(id, COURSES[id].name, () => open(id))));
$('gen').oninput = (e) => { picked = +e.target.value; chart(); };
$('gen').onchange = (e) => { if (live) { live.waiting = false; live.follow = +e.target.value === history[course].length - 1; } choose(+e.target.value); };
$('again').onclick = () => race(0.3 * (Math.random() - 0.5)); // a slightly different start each time
$('speed').onclick = () => { rate = rate === 4 ? 1 : rate * 2; $('speed').textContent = `Speed ${rate}×`; };
$('evolve').onclick = () => (live ? stop() : start());
addEventListener('resize', chart);

const touches = new Map(), view = $('view'); let spread = 0;
const zoom = (k) => { orbit.dist = Math.max(2, Math.min(26, orbit.dist * k)); };
view.onpointerdown = (e) => { view.setPointerCapture(e.pointerId); touches.set(e.pointerId, [e.clientX, e.clientY]); spread = 0; };
view.onpointermove = (e) => {
  const p = touches.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p[0], dy = e.clientY - p[1]; touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (touches.size === 1) { orbit.yaw += dx * 0.007; orbit.pitch = Math.max(0.1, Math.min(1.5, orbit.pitch + dy * 0.006)); }
  else { const [a, b] = [...touches.values()], s = Math.hypot(a[0] - b[0], a[1] - b[1]); if (spread) zoom(spread / s); spread = s; }
};
view.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
view.onpointerup = view.onpointercancel = (e) => touches.delete(e.pointerId);

open(['terraces', 'bridges', 'tunnel', Object.keys(LINEAGE)[0]].find((id) => history[id]));
if (__RECORD__) { window.shoot = (sim, wall) => { tick(sim); draw(wall); return [now.env.done && old.env.done, now.env.result?.why, now.seconds, old.seconds]; }; window.orbit = orbit; window.open_ = open; window.choose = choose; }
else requestAnimationFrame(function loop(t) {
  const dt = Math.min(0.05, (t - last) / 1000 || 0); last = t;
  tick(dt * rate); draw(dt); requestAnimationFrame(loop);
});
