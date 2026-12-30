// Ties the world, body and eyes together and keeps score. The policy only ever gets observe().

import { layout, center, VOX } from './world.js';
import { Planner, pathLength, toMetres } from './planner.js';
import { Body, STEP } from './body.js';
import { STANDARD } from './shape.js';
import { look } from './eyes.js';

const GLANCE = 6; // control steps between looks (10 Hz)
export const LIMIT = 180; // seconds

// First solvable layout for a seed, with the shortest route found by full-knowledge search.
export function make(seed) {
  for (let k = 0; k < 50; k++) {
    const world = layout(seed * 1000 + k);
    const best = new Planner(world.state).plan(world.start, world.goal, { theta: true });
    if (best && best.points.length > 60) return { world, reference: toMetres(best.points), corners: best.corners, seed };
  }
  throw new Error(`no solvable layout for seed ${seed}`);
}

export class Env {
  constructor(level, { shape = STANDARD, stand = 0.6, nudge = [0, 0], yaw = 0 } = {}) {
    this.shape = shape; this.stand = stand; this.nudge = nudge; this.yaw = yaw;
    this.level = level; this.world = level.world;
    this.goal = center(this.world.goal);
    this.reset();
  }
  reset() {
    const [x, y, z] = center(this.world.start);
    this.body = new Body(this.world, [x + this.nudge[0], y, z + this.nudge[1]], this.yaw, this.shape, this.stand);
    this.down = 0; this.falls = 0; this.step = 0; this.glance = 0; this.done = false; this.result = null;
    this.trail = [this.ground()];
    this.scan = null;
    return this.observe();
  }
  ground() { const p = this.body.pose().pos; const L = this.shape.legs.length; let y = 0; for (let l = 0; l < L; l++) y += this.body.p[3 * (this.shape.foot + l) + 1] / L; return [p[0], y, p[2]]; }
  observe() {
    const b = this.body, pose = b.pose();
    let scan = null;
    if (this.step % GLANCE === 0) {
      const eye = pose.pos.map((c, k) => c + (this.shape.standard ? 0.38 : this.shape.hx + 0.03) * pose.fwd[k] + 0.1 * pose.up[k]);
      if (!this.world.solid(...eye.map((c) => Math.floor(c / VOX)))) scan = look(this.world, eye, Math.atan2(pose.fwd[2], pose.fwd[0]), this.glance++);
      if (scan) this.scan = scan;
    }
    return {
      ...pose, scan, goal: this.goal.slice(),
      feet: this.shape.legs.map((_, l) => b.node(this.shape.foot + l)),
      contact: this.shape.legs.map((_, l) => b.contact[this.shape.foot + l]),
    };
  }
  advance(muscles) {
    this.body.step(muscles); this.step++;
    const { pos, up } = this.body.pose();
    if (up[1] < 0.2) { if (!this.down) this.falls++; this.down++; } else if (up[1] > 0.7) this.down = 0; else if (this.down) this.down++;
    if (this.step % 12 === 0) this.trail.push(this.ground());
    const g = this.goal, near = Math.hypot(pos[0] - g[0], pos[2] - g[2]) < 0.45 && Math.abs(this.ground()[1] - g[1]) < 0.35;
    if (near) this.finish('arrived');
    else if (!Number.isFinite(pos[0]) || pos[1] < 0.6) this.finish('fell off');
    else if (this.down >= 10 / STEP) this.finish('could not get up');
    else if (this.step * STEP >= LIMIT) this.finish('ran out of time');
  }
  finish(why) {
    this.done = true;
    const best = pathLength(this.level.reference), walked = pathLength([...this.trail, this.ground()]);
    const success = why === 'arrived';
    // SPL (Anderson et al. 2018): 1 means it arrived along the shortest route.
    this.result = { seed: this.level.seed, why, success, best, walked, spl: success ? best / Math.max(best, walked) : 0, seconds: this.step * STEP, falls: this.falls };
  }
}

export function episode(level, policy) {
  const env = new Env(level);
  let obs = env.observe();
  while (!env.done) { env.advance(policy.act(obs, env.step)); if (!env.done) obs = env.observe(); }
  return { ...env.result, plans: policy.plans, stucks: policy.stucks, env };
}
