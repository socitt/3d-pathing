// The creature: point masses, rigid bones, tension-only ligaments and force-limited muscles.
// Every internal force is an equal and opposite pair, so it can only travel by pushing on the
// ground. Integrated with small-step XPBD.

import { VOX } from './world.js';

export const BODY = { hx: 0.35, hy: 0.09, hz: 0.16, thigh: 0.36, shin: 0.36 };
export const LEGS = [[1, -1], [1, 1], [-1, -1], [-1, 1]]; // [front/back, left/right]
export const TORSO = [];
for (const y of [-1, 1]) for (const [x, z] of LEGS) TORSO.push([x * BODY.hx, y * BODY.hy, z * BODY.hz]);
// Torso nodes 0-3 are the hips, in the same order as LEGS.
export const KNEE = 8, FOOT = 12, TAIL = 16, COUNT = 19;

const along = [2, 3, 0, 1], across = [1, 0, 3, 2];
export const MUSCLES = []; // [node a, node b]; six per leg, ordered by leg
for (let l = 0; l < 4; l++) MUSCLES.push(
  [KNEE + l, along[l]],  // swings the thigh fore and aft
  [KNEE + l, across[l]], // moves the thigh in and out
  [FOOT + l, l],         // bends and straightens the knee
  [FOOT + l, along[l]],  // long muscle: drives the foot backwards
  [FOOT + l, across[l]], // long muscle: steadies the foot sideways
  [FOOT + l, 4 + l],     // hip to shoulder: keeps the leg below the body, never folded above it
);

const GRAVITY = 9.81, FRICTION = 0.9, SUBSTEPS = 12, SKIN = 1e-6, SLICK = 0.2; // only the feet have grip
export const STEP = 1 / 60;
export const TUNE = { stiff: 2600, damp: 160 };
const MAX_FORCE = 260, MAX_SPEED = 4; // muscle limits: N, m/s

export class Body {
  constructor(world, [x, y, z], yaw = 0) {
    this.world = world;
    this.p = new Float64Array(COUNT * 3); this.q = new Float64Array(COUNT * 3); this.v = new Float64Array(COUNT * 3);
    this.w = new Float64Array(COUNT).fill(1);
    for (let l = 0; l < 4; l++) { this.w[KNEE + l] = 1 / 0.25; this.w[FOOT + l] = 1 / 0.2; }
    for (let t = 0; t < 3; t++) this.w[TAIL + t] = 1 / 0.05;
    const put = (i, a, b, c) => {
      this.p[3 * i] = x + a * Math.cos(yaw) - c * Math.sin(yaw);
      this.p[3 * i + 1] = y + 0.6 + b;
      this.p[3 * i + 2] = z + a * Math.sin(yaw) + c * Math.cos(yaw);
    };
    TORSO.forEach((t, i) => put(i, ...t));
    LEGS.forEach(([a, s], l) => {
      put(KNEE + l, a * BODY.hx - 0.25 * a, -0.34, s * 0.2);
      put(FOOT + l, a * BODY.hx, -0.59, s * 0.22);
    });
    for (let t = 0; t < 3; t++) put(TAIL + t, -0.35 - 0.16 * (t + 1), 0.12 + 0.05 * t, 0);

    this.bones = [];
    const dist = (a, b) => Math.hypot(this.p[3 * a] - this.p[3 * b], this.p[3 * a + 1] - this.p[3 * b + 1], this.p[3 * a + 2] - this.p[3 * b + 2]);
    const bone = (a, b, len = dist(a, b)) => this.bones.push([a, b, len]);
    for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) bone(a, b);
    for (let l = 0; l < 4; l++) { bone(l, KNEE + l, BODY.thigh); bone(KNEE + l, FOOT + l, BODY.shin); }
    bone(TAIL, TAIL + 1, 0.16); bone(TAIL + 1, TAIL + 2, 0.16);
    bone(6, TAIL); bone(7, TAIL); 
    // Ligaments only resist stretching past their length. They stop hips splaying and knees
    // locking straight, and hold the tail up.
    this.ligaments = [];
    for (let l = 0; l < 4; l++) this.ligaments.push(
      [l, FOOT + l, 0.985 * (BODY.thigh + BODY.shin)],
      [across[l], KNEE + l, 0.60],
      [along[l], KNEE + l, 0.98],
    );
    this.ligaments.push([4, TAIL, 0.95], [6, TAIL + 1, 0.42], [7, TAIL + 1, 0.42], [6, TAIL + 2, 0.56], [7, TAIL + 2, 0.56]);
    this.rest = Float64Array.from(MUSCLES, ([a, b]) => dist(a, b));
    this.force = new Float64Array(MUSCLES.length);
    this.contact = new Uint8Array(COUNT);
    this.friction = FRICTION;
    this.gravity = GRAVITY;
    this.work = 0;
  }

  pull(a, b, len, onlyStretch) {
    const { p, w } = this, i = 3 * a, j = 3 * b;
    const dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2], d = Math.hypot(dx, dy, dz);
    if (d < 1e-9 || (onlyStretch && d <= len)) return;
    const s = (d - len) / (d * (w[a] + w[b]));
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
    if (t > 0) { const k = Math.min(1, ((i >= 3 * FOOT && i < 3 * TAIL ? this.friction : SLICK) * normal) / t); p[i + a] -= k * ta; p[i + b] -= k * tb; }
  }

  step(target) { // target: 24 muscle rest lengths
    const { p, q, v, w, rest, force } = this, h = STEP / SUBSTEPS;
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
        const f = Math.max(-MAX_FORCE, Math.min(MAX_FORCE, TUNE.stiff * (d - rest[m]) + TUNE.damp * rate));
        force[m] = f; this.work += Math.abs(f * rate) * h;
        const a = f * h * w[MUSCLES[m][0]], b = f * h * w[MUSCLES[m][1]];
        v[i] += a * ux; v[i + 1] += a * uy; v[i + 2] += a * uz;
        v[j] -= b * ux; v[j + 1] -= b * uy; v[j + 2] -= b * uz;
      }
      q.set(p);
      for (let k = 0; k < p.length; k++) p[k] += v[k] * h;
      for (const [a, b, len] of this.bones) this.pull(a, b, len, false);
      for (const [a, b, len] of this.ligaments) this.pull(a, b, len, true);
      for (let n = 0; n < COUNT; n++) this.collide(n);
      for (let k = 0; k < p.length; k++) v[k] = (p[k] - q[k]) / h;
    }
  }

  // Torso pose from its nodes: position, velocity and axes (forward, up, right).
  pose() {
    const { p, v } = this, pos = [0, 0, 0], vel = [0, 0, 0], f = [0, 0, 0], u = [0, 0, 0];
    for (let n = 0; n < 8; n++) for (let k = 0; k < 3; k++) {
      pos[k] += p[3 * n + k] / 8; vel[k] += v[3 * n + k] / 8;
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
