// The creature: point masses, rigid bones, tension-only ligaments and force-limited muscles.
// Every internal force is an equal and opposite pair, so it can only travel by pushing on the
// ground. Integrated with small-step XPBD.

import { VOX } from './world.js';
import { STANDARD } from './shape.js';

// Handy names for the original creature's nodes.
export const { knee: KNEE, foot: FOOT, tail: TAIL, count: COUNT, muscles: MUSCLES } = STANDARD;

const GRAVITY = 9.81, FRICTION = 0.9, SUBSTEPS = 12, SKIN = 1e-6, SLICK = 0.2; // only the feet have grip
export const STEP = 1 / 60;
export const TUNE = { stiff: 2600, damp: 160 };
const MAX_FORCE = 260, MAX_SPEED = 4; // muscle limits: N, m/s

export class Body {
  constructor(world, [x, y, z], yaw = 0, shape = STANDARD, stand = 0.6) {
    const { count: COUNT, knee: KNEE, foot: FOOT, tail: TAIL, legs, torso, along, across } = shape, L = legs.length;
    this.world = world; this.shape = shape;
    this.p = new Float64Array(COUNT * 3); this.q = new Float64Array(COUNT * 3); this.v = new Float64Array(COUNT * 3);
    this.w = new Float64Array(COUNT).fill((4 * shape.pairs) / shape.torsoMass);
    for (let l = 0; l < L; l++) { this.w[KNEE + l] = 1 / shape.kneeMass[l]; this.w[FOOT + l] = 1 / shape.footMass[l]; }
    for (let t = 0; t < 3; t++) this.w[TAIL + t] = 1 / 0.05;
    const put = (i, a, b, c) => {
      this.p[3 * i] = x + a * Math.cos(yaw) - c * Math.sin(yaw);
      this.p[3 * i + 1] = y + stand + b;
      this.p[3 * i + 2] = z + a * Math.sin(yaw) + c * Math.cos(yaw);
    };
    torso.forEach((t, i) => put(i, ...t));
    legs.forEach(([a, s], l) => {
      if (shape.standard) { put(KNEE + l, a * shape.hx - 0.25 * a, -0.34, s * 0.2); put(FOOT + l, a * shape.hx, -0.59, s * 0.22); return; }
      const { knee, foot } = bend(shape, l, [a * shape.hx, 0.01 - stand, s * (shape.hz + 0.06)]);
      put(KNEE + l, ...knee); put(FOOT + l, ...foot);
    });
    const T = shape.tailScale;
    for (let t = 0; t < 3; t++) put(TAIL + t, -shape.hx - 0.16 * T * (t + 1), 0.12 + 0.05 * t * T + (shape.hy - 0.09), 0);

    this.bones = [];
    const dist = (a, b) => Math.hypot(this.p[3 * a] - this.p[3 * b], this.p[3 * a + 1] - this.p[3 * b + 1], this.p[3 * a + 2] - this.p[3 * b + 2]);
    const bone = (a, b, len = dist(a, b)) => this.bones.push([a, b, len]);
    for (let a = 0; a < 2 * L; a++) for (let b = a + 1; b < 2 * L; b++) bone(a, b);
    for (let l = 0; l < L; l++) { bone(l, KNEE + l, shape.thigh[l]); bone(KNEE + l, FOOT + l, shape.shin[l]); }
    this.slack = shape.pairs > 2 ? 0.5 : 1; // full correction shakes a long, much-braced torso apart
    this.rigid = L * (2 * L - 1);
    bone(TAIL, TAIL + 1, 0.16 * T); bone(TAIL + 1, TAIL + 2, 0.16 * T);
    const r = 2 * L - 2; // upper hind torso nodes carry the tail
    bone(r, TAIL); bone(r + 1, TAIL);
    // Ligaments only resist stretching past their length. They stop hips splaying and knees
    // locking straight, and hold the tail up.
    this.ligaments = [];
    for (let l = 0; l < L; l++) this.ligaments.push(
      [l, FOOT + l, shape.kneeStop * (shape.thigh[l] + shape.shin[l])],
      [across[l], KNEE + l, shape.outStop[l]],
      [along[l], KNEE + l, shape.swingStop[l]],
    );
    const hang = (a, b, len) => this.ligaments.push([a, b, shape.standard ? len : Math.max(len * T, dist(a, b) * 1.05)]);
    hang(L, TAIL, 0.95); hang(r, TAIL + 1, 0.42); hang(r + 1, TAIL + 1, 0.42); hang(r, TAIL + 2, 0.56); hang(r + 1, TAIL + 2, 0.56);
    this.rest = Float64Array.from(shape.muscles, ([a, b]) => dist(a, b));
    this.force = new Float64Array(shape.muscles.length);
    this.contact = new Uint8Array(COUNT);
    this.friction = FRICTION;
    this.gravity = GRAVITY;
    this.work = 0; this.effort = 0;
  }

  pull(a, b, len, onlyStretch, k = 1) {
    const { p, w } = this, i = 3 * a, j = 3 * b;
    const dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2], d = Math.hypot(dx, dy, dz);
    if (d < 1e-9 || (onlyStretch && d <= len)) return;
    const s = (k * (d - len)) / (d * (w[a] + w[b]));
    p[i] += w[a] * s * dx; p[i + 1] += w[a] * s * dy; p[i + 2] += w[a] * s * dz;
    p[j] -= w[b] * s * dx; p[j + 1] -= w[b] * s * dy; p[j + 2] -= w[b] * s * dz;
  }

  // Swept one axis at a time from the last clear position, so a node can never tunnel into a
  // seam between voxels. (Pushing out through the nearest face flung feet off stair bases.)
  collide(n) {
    const { p, q, world } = this, i = 3 * n;
    const at = (c) => Math.floor(c / VOX);
    if (!world.solid(at(p[i]), at(p[i + 1]), at(p[i + 2]))
      && !world.solid(at(q[i]), at(p[i + 1]), at(q[i + 2]))) return;
    let x = q[i], y = q[i + 1], z = q[i + 2], px = 0, py = 0, pz = 0;
    const edge = (from, to) => (to > from ? (at(from) + 1) * VOX - SKIN : at(from) * VOX + SKIN);
    if (world.solid(at(x), at(p[i + 1]), at(z))) { const e = edge(y, p[i + 1]); py = e - p[i + 1]; y = e; } else y = p[i + 1];
    if (world.solid(at(p[i]), at(y), at(z))) { const e = edge(x, p[i]); px = e - p[i]; x = e; } else x = p[i];
    if (world.solid(at(x), at(y), at(p[i + 2]))) { const e = edge(z, p[i + 2]); pz = e - p[i + 2]; z = e; } else z = p[i + 2];
    p[i] = x; p[i + 1] = y; p[i + 2] = z;
    if (py) this.grip(i, 0, 2, Math.abs(py));
    if (px) this.grip(i, 1, 2, Math.abs(px));
    if (pz) this.grip(i, 0, 1, Math.abs(pz));
    if (py > 0) this.contact[n] = 1;
  }

  // Coulomb friction: sliding is cancelled up to `friction` times the normal correction.
  grip(i, a, b, normal) {
    const { p, q } = this, ta = p[i + a] - q[i + a], tb = p[i + b] - q[i + b], t = Math.hypot(ta, tb);
    if (t > 0) { const k = Math.min(1, ((i >= 3 * this.shape.foot && i < 3 * this.shape.tail ? this.friction : SLICK) * normal) / t); p[i + a] -= k * ta; p[i + b] -= k * tb; }
  }

  step(target) { // target: 24 muscle rest lengths
    const { p, q, v, w, rest, force, shape } = this, h = STEP / SUBSTEPS, COUNT = shape.count, MUSCLES = shape.muscles;
    const most = MAX_FORCE * shape.strength, stiff = TUNE.stiff * shape.strength;
    const damp = TUNE.damp * shape.damping; // light limbs need less
    this.contact.fill(0);
    for (let s = 0; s < SUBSTEPS; s++) {
      for (let n = 0; n < COUNT; n++) v[3 * n + 1] -= this.gravity * h;
      for (let m = 0; m < rest.length; m++) {
        const goal = Number.isFinite(target[m]) ? target[m] : rest[m];
        rest[m] += Math.max(-MAX_SPEED * h, Math.min(MAX_SPEED * h, goal - rest[m]));
        const i = 3 * MUSCLES[m][0], j = 3 * MUSCLES[m][1];
        const dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2], d = Math.hypot(dx, dy, dz) || 1e-9;
        const ux = dx / d, uy = dy / d, uz = dz / d;
        const rate = (v[j] - v[i]) * ux + (v[j + 1] - v[i + 1]) * uy + (v[j + 2] - v[i + 2]) * uz;
        const f = Math.max(-most, Math.min(most, stiff * (d - rest[m]) + damp * rate));
        force[m] = f; this.work += Math.abs(f * rate) * h; this.effort += Math.abs(f) * h;
        const a = f * h * w[MUSCLES[m][0]], b = f * h * w[MUSCLES[m][1]];
        v[i] += a * ux; v[i + 1] += a * uy; v[i + 2] += a * uz;
        v[j] -= b * ux; v[j + 1] -= b * uy; v[j + 2] -= b * uz;
      }
      if (shape.kneeSprings) this.knees(h);
      q.set(p);
      for (let k = 0; k < p.length; k++) p[k] += v[k] * h;
      this.bones.forEach(([a, b, len], k) => this.pull(a, b, len, false, k < this.rigid ? this.slack : 1));
      for (const [a, b, len] of this.ligaments) this.pull(a, b, len, true);
      for (let n = 0; n < COUNT; n++) this.collide(n);
      for (let k = 0; k < p.length; k++) v[k] = (p[k] - q[k]) / h;
    }
  }

  // Elastic knee ligaments: they push a bent leg straight for free, so muscles do less holding.
  knees(h) {
    const { p, v, w, shape } = this;
    for (let l = 0; l < shape.legs.length; l++) {
      const i = 3 * l, j = 3 * (shape.foot + l), dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2];
      const d = Math.hypot(dx, dy, dz) || 1e-9, f = shape.kneeSprings * Math.max(0, 0.9 * (shape.thigh[l] + shape.shin[l]) - d) * h / d;
      const a = f * w[l], b = f * w[shape.foot + l];
      v[i] -= a * dx; v[i + 1] -= a * dy; v[i + 2] -= a * dz;
      v[j] += b * dx; v[j + 1] += b * dy; v[j + 2] += b * dz;
    }
  }

  // Torso pose from its nodes: position, velocity and axes (forward, up, right).
  pose() {
    const { p, v } = this, TORSO = this.shape.torso, N = TORSO.length, pos = [0, 0, 0], vel = [0, 0, 0], f = [0, 0, 0], u = [0, 0, 0];
    for (let n = 0; n < N; n++) for (let k = 0; k < 3; k++) {
      pos[k] += p[3 * n + k] / N; vel[k] += v[3 * n + k] / N;
      f[k] += Math.sign(TORSO[n][0]) * p[3 * n + k]; u[k] += Math.sign(TORSO[n][1]) * p[3 * n + k];
    }
    const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((c) => c / l); };
    const fwd = norm(f), d = u[0] * fwd[0] + u[1] * fwd[1] + u[2] * fwd[2];
    const up = norm(u.map((c, k) => c - d * fwd[k]));
    const right = [fwd[1] * up[2] - fwd[2] * up[1], fwd[2] * up[0] - fwd[0] * up[2], fwd[0] * up[1] - fwd[1] * up[0]];
    return { pos, vel, fwd, up, right };
  }
  node(n) { return [this.p[3 * n], this.p[3 * n + 1], this.p[3 * n + 2]]; }
}

// Where the knee and foot go for a wanted foot position in the body frame (two-bone IK).
export function bend(shape, l, want) {
  const hip = shape.torso[l], thigh = shape.thigh[l], shin = shape.shin[l], [a, b] = shape.legs[l];
  let d = [want[0] - hip[0], want[1] - hip[1], want[2] - hip[2]], r = Math.hypot(...d);
  const reach = Math.max(Math.max(0.16 * shape.scale, Math.abs(thigh - shin) * 1.02), Math.min(0.97 * (thigh + shin), r));
  d = d.map((c) => (c / (r || 1)) * reach); r = reach;
  const foot = [hip[0] + d[0], hip[1] + d[1], hip[2] + d[2]], n = d.map((c) => c / r);
  const along = (thigh * thigh - shin * shin + r * r) / (2 * r), off = Math.sqrt(Math.max(0, thigh * thigh - along * along));
  // Knees point toward the middle of the body, or outward and up on a sprawling creature.
  let pole = [-(a || 1) * (1 - shape.sprawl), 0.5 * shape.sprawl, b * shape.sprawl];
  const k = pole[0] * n[0] + pole[1] * n[1] + pole[2] * n[2];
  pole = pole.map((c, i) => c - n[i] * k);
  const pl = Math.hypot(...pole) || 1;
  return { foot, knee: hip.map((c, i) => c + n[i] * along + (pole[i] / pl) * off) };
}
