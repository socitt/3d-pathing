// Evolution. A genome is a flat object of numbers for the body and the gait together, because a
// new shape needs a new walk. No neural network and no gradients: only who gets there fastest.

import { makeShape } from './shape.js';
import { DEFAULTS, Policy } from './policy.js';
import { Memory } from './eyes.js';
import { Env } from './env.js';
import { STEP } from './body.js';
import { pathLength } from './planner.js';
import { rng } from './world.js';

// gene: [lowest, highest, the original creature's value]
export const GENES = {
  // body
  pairs: [2, 4, 2], hx: [0.14, 0.6, 0.35], hy: [0.04, 0.16, 0.09], hz: [0.07, 0.3, 0.16],
  thigh: [0.13, 0.72, 0.36], shin: [0.13, 0.72, 0.36], hind: [0.75, 1.3, 1], sprawl: [0, 1, 0], tail: [0.3, 2, 1],
  // muscles and ligaments
  strength: [0.4, 2.4, 1], spring: [0, 2500, 0], kneeStop: [0.8, 0.985, 0.985], hipOut: [0.2, 0.95, 0.555], hipSwing: [0.3, 0.97, 0.676],
  // gait
  speed: [0.4, 2.2, DEFAULTS.speed], period: [0.28, 1.2, DEFAULTS.period], duty: [0.5, 0.86, DEFAULTS.duty], wave: [0.4, 0.95, 0.75],
  lift: [0.04, 0.24, DEFAULTS.lift], stance: [0, 0.32, DEFAULTS.stance], rise: [0.45, 0.88, 0.498 / 0.72], squat: [0.22, 0.6, 0.33 / 0.72],
  kv: [0.03, 0.3, DEFAULTS.kv], balance: [0, 0.6, DEFAULTS.balance], brake: [0, 0.15, DEFAULTS.brake], push: [0, 0.2, DEFAULTS.push],
  climbSpeed: [0.3, 1, DEFAULTS.climbSpeed], climbPeriod: [1, 1.6, DEFAULTS.climbPeriod], turn: [0.6, 2, DEFAULTS.turn], alarm: [0.5, 2, DEFAULTS.alarm],
};
export const BODY_GENES = Object.keys(GENES).slice(0, 14);
export const ANCESTOR = Object.fromEntries(Object.entries(GENES).map(([k, g]) => [k, g[2]]));
const NAMES = Object.keys(GENES);

// Genome -> a body and the policy settings that go with it.
export function grow(genome) {
  const g = { ...ANCESTOR, ...genome }, body = {};
  for (const k of BODY_GENES) body[k] = g[k];
  const shape = makeShape(body), offsets = [];
  shape.legs.forEach(([, side], l) => offsets.push(((side < 0 ? 0.5 : 0) + (shape.pairs - 1 - (l >> 1)) * g.wave) % 1));
  const options = { partial: true, offsets, stand: g.hy + g.rise * shape.leg, crouch: g.hy + Math.min(g.squat, g.rise) * shape.leg };
  for (const k of NAMES) if (k in DEFAULTS) options[k] = g[k];
  return { shape, options };
}

export const TIME = 60; // seconds allowed per attempt
export const LEG_COST = 0.03; // share of the score lost per extra pair of legs, so they must earn their keep
const maps = new WeakMap();
const memoryOf = (world) => { // the course is known, so evolution is about bodies, not exploring
  if (!maps.has(world)) { const m = new Memory(); m.state.set(world.state); maps.set(world, m); }
  return maps.get(world);
};

export function spawn(level, genome, trial = 0) {
  const { shape, options } = grow(genome), r = rng(trial * 7919 + 13);
  const env = new Env(level, { shape, stand: options.stand + 0.01, nudge: [0.2 * (r() - 0.5), 0.6 * (r() - 0.5)], yaw: 0.4 * (r() - 0.5) });
  return { env, policy: new Policy(options, memoryOf(level.world), shape) };
}

// One attempt. 100 for arriving plus up to 100 for speed, less a little for energy, falls and
// extra legs; up to 80 for getting part of the way along the course.
export function attempt(level, genome, trial = 0) {
  const { env, policy } = spawn(level, genome, trial);
  const x0 = env.body.pose().pos[0], length = env.goal[0] - x0;
  let obs = env.observe(), best = 0, moved = 0;
  while (!env.done && env.step * STEP < TIME) {
    obs.scan = null;
    env.advance(policy.act(obs, env.step));
    if (env.step === 1 && !policy.path) break; // it does not even fit where it stands
    // Physics glitches do not count: a body that shakes itself apart scores nothing.
    for (const v of env.body.v) if (!(Math.abs(v) < 20)) return { score: 0, arrived: false, broke: true, seconds: TIME, energy: 0, falls: env.falls, metres: 0, along: 0 };
    if (!env.done) obs = env.observe();
    // Only ground covered on foot counts, or bodies learn to leap off the edge for the distance.
    const along = (obs.pos[0] - x0) / length, standing = obs.contact.some((c) => c) && obs.pos[1] > policy.floor;
    if (standing && along > best + 0.01) { best = along; moved = env.step; }
    if (env.step - moved > 600) break; // stuck for 10 seconds
  }
  const arrived = !!env.result?.success, seconds = arrived ? env.step * STEP : TIME;
  const metres = pathLength([...env.trail, env.ground()]), energy = env.body.work / (env.shape.mass * 9.81 * Math.max(1, metres)); // cost of transport
  best = Math.min(1, best);
  const score = (arrived ? 100 + 100 * (1 - seconds / TIME) - Math.min(20, 2 * energy) - 5 * env.falls : 80 * best) * (1 - LEG_COST * (env.shape.pairs - 2));
  return { score: Math.max(0, score), arrived, seconds, energy, falls: env.falls, metres, along: arrived ? 1 : best };
}
export function evaluate(level, genome, trials) {
  const runs = trials.map((t) => attempt(level, genome, t)), mean = (k) => runs.reduce((s, r) => s + +r[k], 0) / runs.length;
  return { score: mean('score'), arrived: mean('arrived'), seconds: mean('seconds'), energy: mean('energy'), along: mean('along') };
}

const clampGene = (k, v) => { const [a, b] = GENES[k]; v = Math.max(a, Math.min(b, v)); return k === 'pairs' ? Math.round(v) : v; };
export function mutate(genome, r, rate = 0.25, size = 0.12) {
  const out = { ...genome }, bold = r() < 0.2 ? 2.5 : 1;
  for (const k of NAMES) {
    if (k === 'pairs') { if (r() < 0.06) out.pairs = clampGene(k, out.pairs + (r() < 0.5 ? -1 : 1)); continue; }
    if (r() < rate) out[k] = clampGene(k, out[k] + (r() + r() + r() - 1.5) * size * bold * (GENES[k][1] - GENES[k][0]));
  }
  if (r() < 0.15) { // growth: the whole body scales together
    const s = Math.exp((r() - 0.5) * 0.7);
    for (const k of ['hx', 'hy', 'hz', 'thigh', 'shin', 'stance', 'lift']) out[k] = clampGene(k, out[k] * s);
  }
  return out;
}
export function cross(a, b, r) { // body from both parents, gait mostly from one
  const out = { ...a }, gait = r() < 0.7 ? 0.1 : 0.5;
  for (const k of NAMES) if (r() < (BODY_GENES.includes(k) ? 0.4 : gait)) out[k] = b[k];
  return out;
}

// A population you can step one generation at a time. `judge(genomes, trials)` scores a list and
// may run anywhere (here, worker threads, web workers).
export class Evolution {
  constructor({ size = 24, seed = 1, trials = 2, founders = [ANCESTOR] } = {}) { // the founders enter unchanged, the rest are their children
    this.r = rng(seed); this.size = size; this.trials = trials; this.generation = 0; this.history = [];
    this.population = Array.from({ length: size }, (_, i) => {
      const f = founders[i % founders.length];
      return { genome: i < founders.length ? { ...f } : mutate(f, this.r, 0.6, i < size / 2 ? 0.15 : 0.4), age: 0, total: 0 };
    });
  }
  async step(judge) {
    const g = this.generation, trials = Array.from({ length: this.trials }, (_, i) => 1 + g * this.trials + i); // new starts every time
    const scores = await judge(this.population.map((p) => p.genome), trials);
    // Survivors keep a running average, so one lucky run does not crown a champion.
    this.population.forEach((p, i) => { p.last = scores[i]; p.total += scores[i].score; p.age++; p.fit = p.total / p.age; });
    this.population.sort((a, b) => b.fit - a.fit);
    const best = this.population[0], n = this.population.length;
    this.history.push({ generation: g, fit: best.fit, mean: this.population.reduce((s, p) => s + p.fit, 0) / n, ...best.last, genome: best.genome, family: this.population.slice(1, 4).map((p) => p.genome) });
    const r = this.r, pick = () => this.population[Math.min(Math.floor(r() * n * 0.6), Math.floor(r() * n * 0.6), n - 1)].genome;
    const keep = Math.max(2, Math.round(n / 6)), next = this.population.slice(0, keep);
    const stuck = best.last.arrived ? 1 : Math.round(n / 5); // newcomers: big jumps in shape, more while nobody arrives
    for (let i = 0; i < stuck; i++) next.push({ genome: mutate(pick(), r, 0.6, 0.35), age: 0, total: 0 });
    while (next.length < n) next.push({ genome: mutate(r() < 0.5 ? cross(pick(), pick(), r) : pick(), r), age: 0, total: 0 });
    this.population = next; this.generation++;
    return this.history[this.history.length - 1];
  }
}
