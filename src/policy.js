// muscles = policy.act(obs, step)
//
// Plain code: no neural network, no gradients, no access to the world. It sees its own body,
// a depth image and the goal position. Everything it knows about the terrain is in `memory`.

import { BODY, LEGS, TORSO, MUSCLES, STEP } from './body.js';
import { Memory } from './eyes.js';
import { Planner, toMetres } from './planner.js';
import { VOX } from './world.js';

export const DEFAULTS = {
  // Gait: seconds per cycle, share of it each foot is down, and foot placement in metres.
  speed: 0.629, period: 0.794, duty: 0.727, lift: 0.104, stance: 0.132, press: 0.01, margin: 0.082, level: 0.111,
  offsets: [0.25, 0.75, 0.5, 0], // hind foot, then the front foot on the same side
  stand: 0.588, crouch: 0.42, turn: 0.985, patience: 0.009,
  // Balance: lean over the supporting feet, push along, brake drift, step toward a fall.
  balance: 0.169, brake: 0.041, push: 0.04, early: 0.149, kv: 0.157, smooth: 0.25,
  // Rough ground and stairs.
  climbSpeed: 0.376, climbPeriod: 1.385, climbLift: 0.057,
  // Reflexes: stumble, startle, righting.
  snag: 0.448,
  alarm: 0.781, catchPeriod: 0.7, catchLow: 0.08, reach: 0.259,
  kickPeriod: 0.9, tuck: 0.45, turns: 1.2, kickOut: 0.3, kickReach: 0.66, farOut: 0.19, farReach: 0.5, upright: 0.82,
  // Route: look-ahead in metres, steps between plans, and cost multipliers.
  lead: 0.55, replan: 24, unknownCost: 1.3, edgeCost: 1.25, crouchCost: 1.35,
  // Switches, so every rule can be removed and measured. See scripts/ablate.js.
  anyAngle: true, footholds: true, pitch: true, unstick: true, slow: true, patient: true,
  sticky: true, reflex: true, brace: true, righting: true, crouching: true,
};

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ramp = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

export class Policy {
  constructor(options = {}, memory = new Memory()) {
    this.o = { ...DEFAULTS, ...options };
    this.memory = memory;
    this.planner = new Planner(memory.state, this.o);
    this.path = null; this.route = null; this.at = 0;
    this.legs = LEGS.map(() => ({ swing: false, from: [0, 0, 0], to: null }));
    this.phase = 0; this.ref = null; this.moving = 0; this.wobble = 0;
    this.plans = 0; this.stucks = 0; this.backoff = 0;
    this.mark = null;
  }

  act(obs, step) {
    if (this.floor === undefined) { this.floor = Math.min(...obs.feet.map((f) => f[1])); this.vel = [0, 0, 0]; }
    if (obs.scan) this.memory.see(obs.scan);
    obs.feet.forEach((f, l) => { if (obs.contact[l]) this.memory.touch(f); });
    // Trust the feet, not the plan, for which floor we are on. The plan may cross guessed ground.
    const planted = obs.feet.filter((_, l) => obs.contact[l]).map((f) => f[1]);
    if (planted.length) { const y = planted.reduce((a, b) => a + b, 0) / planted.length; this.floor += clamp(y - this.floor, -0.02, 0.02); }
    for (let k = 0; k < 3; k++) this.vel[k] += this.o.smooth * (obs.vel[k] - this.vel[k]);
    this.navigate(obs, step);
    return this.walk(obs, this.steer(obs, step));
  }

  // ---- where to go ----
  voxel(p) { return [Math.floor(p[0] / VOX), Math.round(p[1] / VOX), Math.floor(p[2] / VOX)]; }

  navigate(obs, step) {
    const o = this.o, due = step % o.replan === 0;
    if (!due && this.path) return;
    if (!due && step % 6) return;
    const seen = this.memory.changes;
    if (seen === this.seen && !this.dirty) return;
    const floor = this.floor;
    const next = this.planner.plan(this.voxel([obs.pos[0], floor, obs.pos[2]]), this.voxel(obs.goal));
    this.plans++; this.seen = seen; this.dirty = false;
    if (!next) { // nothing left to try: doubt earlier conclusions and look again
      this.noRoute = (this.noRoute || 0) + 1;
      if (this.noRoute % 4 === 0) { this.planner.looked.fill(0); this.planner.blocked.clear(); this.dirty = true; }
      return;
    }
    this.noRoute = 0;
    if (o.sticky && this.path && this.route) { // keep the old route unless the new one is clearly better
      const rest = this.route.slice(this.at);
      if (rest.length > 1 && this.planner.valid(rest)) {
        let left = 0;
        const c = this.corners.filter(([i]) => i > this.at).map(([, v]) => v);
        const id = ([x, y, z]) => Math.round(x) + 100 * (Math.round(z) + 100 * y);
        let prev = this.planner.snap(this.voxel([obs.pos[0], floor, obs.pos[2]]));
        for (const v of c) { left += this.planner.line(prev, id(v)); prev = id(v); }
        if (left < next.cost + 1.5) return;
      }
    }
    this.route = next.points; this.cost = next.cost;
    this.path = toMetres(next.points); this.at = 0;
    let i = 0;
    this.corners = next.corners.map((v) => {
      while (i < next.points.length - 1 && !(next.points[i][0] === v[0] && next.points[i][2] === v[2] && next.points[i][1] === v[1])) i++;
      return [i, v];
    });
  }

  // ---- how fast and which way ----
  steer(obs, step) {
    const o = this.o, yaw = Math.atan2(obs.fwd[2], obs.fwd[0]);
    const stop = { vx: 0, vz: 0, yaw, crouch: false, climb: false };
    if (!this.path) return { ...stop, yaw: yaw + (this.noRoute ? 0.5 : 0) }; // look around
    let best = Infinity;
    const end = Math.min(this.path.length, this.at + 12);
    for (let i = this.at; i < end; i++) {
      const d = Math.hypot(this.path[i][0] - obs.pos[0], this.path[i][2] - obs.pos[2]) + Math.abs(this.path[i][1] - this.floor);
      if (d < best) { best = d; this.at = i; }
    }
    const last = this.path[this.path.length - 1];
    let i = this.at;
    while (i < this.path.length - 1 && Math.hypot(this.path[i][0] - obs.pos[0], this.path[i][2] - obs.pos[2]) < o.lead) i++;
    const aim = this.path[i], dx = aim[0] - obs.pos[0], dz = aim[2] - obs.pos[2], d = Math.hypot(dx, dz);
    const toGoal = Math.hypot(last[0] - obs.pos[0], last[2] - obs.pos[2]);
    const heading = d > 0.05 ? Math.atan2(dz, dx) : yaw, off = wrap(heading - yaw);
    let speed = Math.min(o.speed, toGoal * 2) * clamp(1.35 - Math.abs(off) * 1.1, 0.0, 1);
    let crouch = false, climb = false;
    for (let k = Math.max(0, this.at - 5); k < Math.min(this.route.length, this.at + 6); k++) {
      const [x, y, z] = this.route[k];
      if (y !== this.route[this.at][1] && Math.abs(k - this.at) < 5) climb = true;
      const X = Math.round(x), Z = Math.round(z);
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++)
        if (this.memory.state[X + a + 100 * (Z + b + 100 * (y + 4))] === 2) crouch = true;
    }
    climb ||= this.rough(obs.pos);
    if (o.slow && climb) speed *= o.climbSpeed;
    if (o.slow && crouch) speed *= 0.8;

    if (o.unstick) {
      if (this.backoff > 0) { this.backoff--; return { vx: -0.4 * Math.cos(yaw), vz: -0.4 * Math.sin(yaw), yaw, crouch, climb }; }
      if (step % 180 === 0) {
        if (this.mark && speed > 0.05 && Math.hypot(obs.pos[0] - this.mark[0], obs.pos[2] - this.mark[2]) < 0.2 && toGoal > 0.6) {
          for (let k = this.at + 1; k < Math.min(this.route.length, this.at + 5); k++) {
            const [x, y, z] = this.route[k], c = Math.round(x) + 100 * (Math.round(z) + 100 * y);
            this.planner.blocked.set(c, (this.planner.blocked.get(c) || 1) * 3);
          }
          this.stucks++; this.dirty = true; this.path = null; this.backoff = 40;
        }
        this.mark = obs.pos.slice();
      }
    }
    return { vx: speed * Math.cos(heading), vz: speed * Math.sin(heading), yaw: heading, crouch: crouch && o.crouching, climb: climb && o.slow };
  }

  // ---- how to move the legs ----
  walk(obs, cmd) {
    const o = this.o, dt = STEP, yaw = Math.atan2(obs.fwd[2], obs.fwd[0]);
    if (!this.ref) this.ref = { x: obs.pos[0], y: obs.pos[1], z: obs.pos[2], yaw, vx: 0, vz: 0, pitch: 0, low: o.stand };
    const ref = this.ref;
    const ease = (a, b, r) => a + clamp(b - a, -r * dt, r * dt);
    ref.vx = ease(ref.vx, cmd.vx, 2.5); ref.vz = ease(ref.vz, cmd.vz, 2.5);
    const most = o.turn * (1 - 0.4 * (this.climb || 0)), turn = clamp(wrap(cmd.yaw - ref.yaw) * 4, -most, most);
    ref.yaw = wrap(yaw + clamp(wrap(ref.yaw + turn * dt - yaw), -0.3, 0.3));

    if (o.righting && obs.up[1] < (this.fallen ? o.upright : 0.35)) {
      // On its side, pushing up as if standing works about half the time, and so does kicking.
      // They fail in different poses, so take turns.
      this.fallen = (this.fallen || 0) + dt;
      if (obs.up[1] < -0.45) this.fallen = o.turns; // having rolled off the back, keep kicking
      if (obs.up[1] < -0.45 || this.fallen % (2 * o.turns) > o.turns) return this.getUp(obs);
    } else { this.fallen = 0; this.kick = 0; }

    // Startle reflex: when shoved or tipping, stop, crouch, spread the feet and step quickly.
    const cy = Math.cos(ref.yaw), sy = Math.sin(ref.yaw), sP = Math.sin(ref.pitch), cP = Math.cos(ref.pitch);
    const tip = Math.acos(clamp(-cy * sP * obs.up[0] + cP * obs.up[1] - sy * sP * obs.up[2], -1, 1));
    const shove = Math.hypot(this.vel[0] - ref.vx, this.vel[2] - ref.vz);
    const upset = o.brace && (shove > o.alarm || tip > 0.22);
    this.wobble = clamp(this.wobble + (upset ? 6 : -1.5) * dt, 0, 1);
    if (this.wobble > 0.3) cmd = { ...cmd, vx: 0, vz: 0, yaw: ref.yaw };

    const speed = Math.hypot(cmd.vx, cmd.vz), slip = Math.hypot(obs.vel[0], obs.vel[2]);
    const go = speed > 0.04 || Math.abs(wrap(cmd.yaw - yaw)) > 0.12 || slip > 0.25;
    this.moving = go ? 20 : Math.max(0, this.moving - 1);
    const c = Math.cos(ref.yaw), s = Math.sin(ref.yaw);
    this.climb = clamp((this.climb || 0) + (cmd.climb ? 3 : -3) * dt, 0, 1);
    const period = o.period * (1 + (o.climbPeriod - 1) * this.climb) * (1 - (1 - o.catchPeriod) * this.wobble), lift = o.lift + o.climbLift * this.climb;
    if (this.moving) {
      const next = (this.phase + dt / period) % 1;
      // Never lift a foot while another is still in the air.
      const lifting = LEGS.some((_, l) => (this.phase + o.offsets[l]) % 1 < o.duty && (next + o.offsets[l]) % 1 >= o.duty
        && LEGS.some((_, m) => m !== l && !obs.contact[m]));
      if (o.patient && lifting && (this.wait = (this.wait || 0) + 1) < o.patience * 60) { /* hold */ } else { this.phase = next; this.wait = 0; }
    }

    // Footfalls. A foot about to lift stops counting as support, so weight moves off it early.
    let sx = 0, sz = 0, sw = 0;
    this.legs.forEach((leg, l) => {
      const phi = (this.phase + o.offsets[l]) % 1, foot = obs.feet[l];
      const swing = this.moving > 0 && phi >= o.duty;
      const [a, b] = LEGS[l], bx = a * BODY.hx, bz = b * (BODY.hz + o.stance);
      if (swing) {
        const t = (phi - o.duty) / (1 - o.duty);
        if (!leg.swing) { leg.from = foot.slice(); leg.landed = false; leg.hop = 0; }
        const hold = (o.duty * period) / 2, left = (1 - t) * (1 - o.duty) * period;
        // Where the hip will be at touchdown, plus half a stride, plus a step to catch any drift.
        const tx = -turn * hold * (bx * s + bz * c), tz = turn * hold * (bx * c - bz * s);
        const ox = this.vel[0] * left + ref.vx * hold + o.kv * (this.vel[0] - ref.vx) + tx;
        const oz = this.vel[2] * left + ref.vz * hold + o.kv * (this.vel[2] - ref.vz) + tz;
        const side = 0.14 + (o.reach - 0.14) * this.wobble;
        const f = bx + clamp(ox * c + oz * s, -0.3, 0.3), r = bz + clamp(oz * c - ox * s, -side, side);
        const wx = obs.pos[0] + f * c - r * s, wz = obs.pos[2] + f * s + r * c;
        if (t < 0.4 || !leg.to) leg.to = this.foothold(wx, wz, this.level(wx, wz, leg.from[1]));
        if (t > 0.6 && obs.contact[l]) leg.landed = true;
        leg.t = t;
      } else leg.landed = false;
      const weight = !this.moving ? 1 : swing ? 0 : clamp((o.duty - phi) / o.early, 0, 1) * clamp(phi / 0.06 + 0.2, 0, 1);
      sx += weight * foot[0]; sz += weight * foot[2]; sw += weight;
      leg.swing = swing;
    });

    // Lean over the supporting feet, push along the commanded velocity, brake any excess.
    const lean = (k, centre, v) => clamp(o.balance * (centre - obs.pos[k]) + o.push * v + o.brake * (v - this.vel[k]), -0.14, 0.14);
    ref.x = obs.pos[0] + (sw > 0.5 ? lean(0, sx / sw, ref.vx) : 0);
    ref.z = obs.pos[2] + (sw > 0.5 ? lean(2, sz / sw, ref.vz) : 0);

    // Body height and pitch follow the ground under the feet.
    const level = (l) => (this.legs[l].swing && this.legs[l].to ? this.legs[l].to[1] : obs.feet[l][1]);
    const front = (level(0) + level(1)) / 2, back = (level(2) + level(3)) / 2;
    ref.low = ease(ref.low, cmd.crouch ? o.crouch : o.stand - o.catchLow * this.wobble, 0.5 + this.wobble);
    ref.y = ease(ref.y, (front + back) / 2 + ref.low, 1.0);
    ref.y = obs.pos[1] + clamp(ref.y - obs.pos[1], -0.12, 0.12);
    ref.pitch = ease(ref.pitch, o.pitch ? clamp(Math.atan2(front - back, 2 * BODY.hx), -0.5, 0.5) : 0, 1.6);
    const cp = Math.cos(ref.pitch), sp = Math.sin(ref.pitch);
    const R = [[c * cp, sp, s * cp], [-c * sp, cp, -s * sp], [-s, 0, c]]; // forward, up, right
    const now = [obs.fwd, obs.up, obs.right], at = [ref.x, ref.y, ref.z];

    const out = new Float64Array(MUSCLES.length);
    this.legs.forEach((leg, l) => {
      let local;
      if (leg.swing && !leg.landed) {
        // Up, across, down, clearing the tallest thing on the way.
        const t = leg.t, k = ramp((t - 0.12) / 0.68), across = [0, 1, 2].map((i) => leg.to[i] - leg.from[i]);
        let top = Math.max(leg.from[1], leg.to[1]);
        for (const u of [0.25, 0.5, 0.75]) top = Math.max(top, this.memory.ground(leg.from[0] + u * across[0], leg.from[2] + u * across[2], top) ?? 0);
        top += lift + leg.hop;
        const y = t < 0.6 ? leg.from[1] + (top - leg.from[1]) * ramp(t / 0.4) : leg.to[1] - 0.02 + (top - leg.to[1] + 0.02) * (1 - ramp((t - 0.6) / 0.4));
        const aim = [leg.from[0] + across[0] * k, y, leg.from[2] + across[2] * k], miss = sub(aim, obs.feet[l]);
        // Stumble reflex: a foot that should be travelling but has stopped has caught an edge.
        // Lift it over instead of pushing harder and shoving the whole body off balance.
        const lag = Math.hypot(miss[0], miss[2]), last = leg.last || obs.feet[l];
        const pace = Math.hypot(obs.feet[l][0] - last[0], obs.feet[l][2] - last[2]) / dt;
        if (o.reflex && t > 0.2 && lag > 0.06 && pace < o.snag) {
          leg.hop = Math.min(0.2, leg.hop + 2.5 * dt);
          aim[0] = obs.feet[l][0] + (miss[0] * 0.06) / lag; aim[2] = obs.feet[l][2] + (miss[2] * 0.06) / lag;
        }
        const d = sub(aim, obs.pos);
        local = now.map((axis) => dot(axis, d));
      } else {
        const f = obs.contact[l] ? obs.feet[l] : [obs.feet[l][0], obs.feet[l][1] - o.press, obs.feet[l][2]];
        const d = sub(f, at);
        local = R.map((axis) => dot(axis, d));
      }
      leg.last = obs.feet[l];
      lengths(l, local, out);
    });
    return out;
  }

  // Righting reflex. On its side: tuck the legs nearest the ground, then kick them straight so the
  // belly swings back under. On its back: push off sideways with one pair to roll onto a side.
  getUp(obs) {
    const o = this.o, dt = STEP;
    this.kick = ((this.kick || 0) + dt / o.kickPeriod) % 1;
    if (this.kick < dt / o.kickPeriod + 1e-9 || !this.low) this.low = obs.right[1] < 0 ? 1 : -1; // side facing the ground
    const back = obs.up[1] < -0.45, out = new Float64Array(MUSCLES.length), kicking = this.kick > o.tuck;
    LEGS.forEach(([a, b], l) => {
      const near = b === this.low, hip = TORSO[l];
      let y = -1, z = b * o.farOut, r = o.farReach; // far legs reach out to drag the weight over
      if (back) { y = near ? 0.5 : -0.3; z = near ? b : -b; r = near ? (kicking ? 0.62 : 0.25) : 0.3; }
      else if (near) { z = b * o.kickOut; r = kicking ? o.kickReach : 0.2; }
      const n = Math.hypot(y, z);
      lengths(l, [hip[0] + 0.05 * a, hip[1] + (y / n) * r, hip[2] + (z / n) * r], out);
      this.legs[l].swing = false; this.legs[l].last = obs.feet[l];
    });
    const yaw = Math.atan2(obs.fwd[2], obs.fwd[0]);
    this.ref = { ...this.ref, x: obs.pos[0], y: obs.pos[1], z: obs.pos[2], yaw, vx: 0, vz: 0, pitch: 0, low: 0.35 };
    this.wobble = 1; this.moving = 20;
    return out;
  }

  // Any small height change within a stride of the body?
  rough([x, , z]) {
    const h = this.floor;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
      const g = this.memory.ground(x + a * VOX, z + b * VOX, h);
      if (g && Math.abs(g - h) > 0.1) return true;
    }
    return false;
  }

  // Expected floor height at a point: the route's, if it is within a step or two of the feet.
  level(x, z, fallback) {
    let best = 0.5, y = fallback;
    if (this.path) for (let i = Math.max(0, this.at - 4); i < Math.min(this.path.length, this.at + 6); i++) {
      const d = Math.hypot(this.path[i][0] - x, this.path[i][2] - z);
      if (d < best && Math.abs(this.path[i][1] - this.floor) < 0.45) { best = d; y = this.path[i][1]; }
    }
    return y;
  }

  // Nearest seen patch of floor to the ideal spot, kept a little away from tread edges.
  foothold(x, z, near) {
    if (!this.o.footholds) return [x, this.memory.ground(x, z, near) ?? near, z];
    let best = null, score = Infinity;
    const cx = Math.floor(x / VOX), cz = Math.floor(z / VOX), o = this.o, m = o.margin;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const u = cx + a, v = cz + b;
      let g = this.memory.ground((u + 0.5) * VOX, (v + 0.5) * VOX, near), extra = 0;
      if (g === null) continue;
      if (g === undefined) { g = this.floor; extra = 0.08; }
      const px = clamp(x, u * VOX + m, (u + 1) * VOX - m), pz = clamp(z, v * VOX + m, (v + 1) * VOX - m);
      const e = Math.hypot(px - x, pz - z) + extra + o.level * Math.abs(g - near);
      if (e < score) { score = e; best = [px, g, pz]; }
    }
    return best || [x, near, z];
  }
}

// Inverse kinematics: a foot position in the body frame becomes six muscle lengths.
export function lengths(l, foot, out) {
  const hip = TORSO[l], { thigh, shin } = BODY;
  let d = sub(foot, hip), r = Math.hypot(...d);
  const reach = clamp(r, 0.16, 0.97 * (thigh + shin));
  d = d.map((c) => (c / (r || 1)) * reach); r = reach;
  const target = [hip[0] + d[0], hip[1] + d[1], hip[2] + d[2]], n = d.map((c) => c / r);
  const along = (thigh * thigh - shin * shin + r * r) / (2 * r), out2 = Math.sqrt(Math.max(0, thigh * thigh - along * along));
  let pole = [-LEGS[l][0], 0, 0]; // knees point toward the middle of the body
  const k = dot(pole, n); pole = sub(pole, n.map((c) => c * k));
  const pl = Math.hypot(...pole) || 1;
  const knee = hip.map((c, i) => c + n[i] * along + (pole[i] / pl) * out2);
  for (let m = 0; m < 6; m++) {
    const [a, b] = MUSCLES[6 * l + m], from = a >= 12 ? target : knee;
    out[6 * l + m] = Math.hypot(...sub(from, TORSO[b]));
  }
}
