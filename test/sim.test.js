import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { World, FLOOR, NX, NZ, SOLID, UNKNOWN, FREE, VOX, center, rng } from '../src/world.js';
import { Planner, pathLength, toMetres } from '../src/planner.js';
import { Body, STEP, COUNT, FOOT } from '../src/body.js';
import { look, Memory } from '../src/eyes.js';
import { Env, make, episode } from '../src/env.js';
import { Policy } from '../src/policy.js';

const plain = () => { const w = new World(); w.box(0, FLOOR - 2, 0, NX, FLOOR, NZ); w.start = [10, FLOOR, 50]; w.goal = [80, FLOOR, 50]; return w; };
const centre = (b) => { const c = [0, 0, 0]; let m = 0; for (let n = 0; n < COUNT; n++) { m += 1 / b.w[n]; for (let k = 0; k < 3; k++) c[k] += b.p[3 * n + k] / b.w[n]; } return c.map((x) => x / m); };

test('muscles alone cannot move the centre of mass', () => {
  const b = new Body(new World(), [10, 2, 10]); b.gravity = 0; // empty world, nothing to push on
  const before = centre(b), r = rng(1), rest = Float64Array.from(b.rest);
  for (let i = 0; i < 120; i++) b.step(rest.map((l) => l * (0.8 + 0.4 * r())));
  centre(b).forEach((c, k) => assert.ok(Math.abs(c - before[k]) < 1e-6, `drifted ${c - before[k]} m`));
});

test('a foot at the base of a stair is never flung', () => { // regression: seam between voxels
  const w = plain(); w.box(50, FLOOR, 40, 60, FLOOR + 1, 60);
  const b = new Body(w, [9.62, 1, 10]);
  let top = 0;
  for (let i = 0; i < 240; i++) { b.step(b.rest.map((l, m) => l + 0.05 * Math.sin(i / 9 + m))); for (const v of b.v) top = Math.max(top, Math.abs(v)); }
  assert.ok(top < 15, `node reached ${top.toFixed(1)} m/s`);
});

test('vision never contradicts the world', () => { // regression: grazing rays used to invent blocks
  const { world } = make(8), m = new Memory(), [x, y, z] = center(world.start);
  for (let g = 0; g < 60; g++) m.see(look(world, [x + 0.01 * g, y + 0.7, z], g / 7, g));
  let seen = 0;
  m.state.forEach((v, i) => { if (v !== UNKNOWN) { seen++; assert.equal(v, world.state[i]); } });
  assert.ok(seen > 5000);
});

test('unseen ground stays unknown', () => {
  const w = plain(); w.box(30, FLOOR, 0, 32, FLOOR + 12, NZ);
  const m = new Memory(); for (let g = 0; g < 30; g++) m.see(look(w, [2, 1.7, 10], 0, g));
  assert.equal(m.state[50 + NX * (50 + NZ * (FLOOR - 1))], UNKNOWN);
});

test('planner respects the body: headroom, steps and drops', () => {
  const plan = (edit) => { const w = plain(); edit(w); return new Planner(w.state).plan(w.start, w.goal); };
  const wall = (w, gap) => w.box(40, FLOOR + gap, 0, 44, FLOOR + 9, NZ);
  assert.ok(plan((w) => wall(w, 4)), 'crouches under 0.8 m');
  assert.equal(plan((w) => wall(w, 3)), null, 'does not fit under 0.6 m');
  assert.ok(plan((w) => w.box(40, FLOOR, 0, 60, FLOOR + 1, NZ)), 'steps up 0.2 m');
  assert.equal(plan((w) => w.box(40, FLOOR, 0, 60, FLOOR + 2, NZ)), null, 'cannot climb 0.4 m');
  assert.equal(plan((w) => w.box(40, 0, 0, 46, FLOOR, NZ, FREE)), null, 'does not walk over a drop');
});

test('any-angle routes are never longer than grid routes', () => {
  for (const seed of [1, 2, 3, 5, 8]) {
    const { world } = make(seed);
    const cost = (o, t) => new Planner(world.state, o).plan(world.start, world.goal, t).cost;
    const grid = cost({ anyAngle: false }), pulled = cost({}), theta = cost({}, { theta: true });
    assert.ok(pulled <= grid + 1e-3 && theta <= grid + 1e-3, `${seed}: ${grid} ${pulled} ${theta}`);
  }
});

test('open floor route is a straight line', () => {
  const w = plain(); w.goal = [80, FLOOR, 71];
  const p = new Planner(w.state).plan(w.start, w.goal), straight = Math.hypot(70, 21) * VOX;
  assert.ok(pathLength(toMetres(p.points)) < straight * 1.01);
});

test('the policy gets no access to the world', () => {
  const obs = new Env(make(1)).observe();
  assert.deepEqual(Object.keys(obs).sort(), ['contact', 'feet', 'fwd', 'goal', 'pos', 'right', 'scan', 'up', 'vel']);
  assert.deepEqual(Object.keys(obs.scan).sort(), ['depth', 'glance', 'origin', 'yaw']);
  const source = readFileSync(new URL('../src/policy.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ VOX \} from '.\/world.js'/);
  assert.doesNotMatch(source, /env\.js/);
});

test('episodes are deterministic', () => {
  const run = () => { const { env, ...r } = episode(make(2), new Policy()); return r; };
  assert.deepEqual(run(), run());
});
