import test from 'node:test';
import assert from 'node:assert/strict';
import { World, FLOOR, rng } from '../src/world.js';
import { makeShape, STANDARD, limits } from '../src/shape.js';
import { Body, bend } from '../src/body.js';
import { Planner } from '../src/planner.js';
import { COURSES } from '../src/courses.js';
import { ANCESTOR, GENES, Evolution, attempt, cross, grow, mutate } from '../src/evolve.js';

const level = (id) => { const world = COURSES[id].build(); return { world, reference: [[0, 0, 0], [1, 0, 0]], seed: id }; };
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('the ancestor genome is the original creature', () => {
  const { shape, options } = grow(ANCESTOR);
  close(shape.mass, STANDARD.mass); close(options.stand, 0.588); close(options.crouch, 0.42);
  options.offsets.forEach((o, l) => close(o, [0.25, 0.75, 0.5, 0][l]));
  shape.outStop.forEach((s) => assert.ok(Math.abs(s - 0.6) < 0.001));
  shape.swingStop.forEach((s) => assert.ok(Math.abs(s - 0.98) < 0.001));
});

test('mutation and crossover stay inside the gene limits', () => {
  const r = rng(4); let a = ANCESTOR, b = ANCESTOR;
  for (let i = 0; i < 400; i++) {
    a = mutate(a, r, 0.6, 0.4); b = cross(a, mutate(b, r), r);
    for (const g of [a, b]) for (const [k, [lo, hi]] of Object.entries(GENES)) assert.ok(g[k] >= lo && g[k] <= hi, `${k} = ${g[k]}`);
    assert.ok(Number.isInteger(a.pairs));
  }
});

test('no shape can move itself without something to push on', () => {
  for (const pairs of [2, 3, 4]) {
    const shape = makeShape({ pairs, sprawl: 0.5, spring: 800 }), b = new Body(new World(), [10, 2, 10], 0, shape, 0.5), r = rng(pairs);
    b.gravity = 0;
    const centre = () => { const c = [0, 0, 0]; let m = 0; b.w.forEach((w, n) => { m += 1 / w; for (let k = 0; k < 3; k++) c[k] += b.p[3 * n + k] / w; }); return c.map((x) => x / m); };
    const before = centre();
    for (let i = 0; i < 90; i++) b.step(b.rest.map((l) => l * (0.95 + 0.1 * r())));
    centre().forEach((c, k) => assert.ok(Math.abs(c - before[k]) < 1e-6));
    assert.ok(Math.max(...b.v.map(Math.abs)) < 20, `${2 * pairs} legs shook apart`); // regression: over-braced long torso
  }
});

test('leg bones keep their length for any reachable or unreachable foot', () => {
  const r = rng(9), shape = makeShape({ thigh: 0.5, shin: 0.3, sprawl: 0.6, pairs: 3 });
  for (let i = 0; i < 300; i++) {
    const l = i % 6, { knee, foot } = bend(shape, l, [2 * r() - 1, 2 * r() - 1.5, 2 * r() - 1]);
    close(Math.hypot(...knee.map((c, k) => c - shape.torso[l][k])), shape.thigh[l]);
    close(Math.hypot(...knee.map((c, k) => c - foot[k])), shape.shin[l]);
  }
});

test('body size decides which routes exist', () => {
  const { world } = level('tunnel');
  const cost = (g) => { const { shape, options } = grow({ ...ANCESTOR, ...g }); return new Planner(world.state, { room: limits(shape, options.stand, options.crouch, options.stance) }).plan(world.start, world.goal).cost; };
  const small = cost({ hx: 0.2, hy: 0.05, hz: 0.1, thigh: 0.18, shin: 0.18, stance: 0.06 });
  assert.ok(small < cost({}) - 10, 'a small body goes straight through the tunnel');
});

test('a body that shakes apart scores nothing', () => {
  const lv = level('sprint'), r = rng(3);
  for (let i = 0; i < 25; i++) { const a = attempt(lv, mutate(ANCESTOR, r, 0.6, 0.4), 1); assert.ok(!a.broke || a.score === 0); assert.ok(a.score >= 0 && a.score <= 200); }
});

test('evolution is repeatable from its seed', async () => {
  const run = async () => { const e = new Evolution({ size: 8, seed: 5, trials: 1 }); const judge = async (gs) => gs.map((g) => ({ score: g.speed * 10 - g.hx, seconds: 1, arrived: 1 })); for (let i = 0; i < 6; i++) await e.step(judge); return e.history; };
  const a = await run(); assert.deepEqual(a, await run());
  assert.ok(a.at(-1).fit > a[0].fit);
});
