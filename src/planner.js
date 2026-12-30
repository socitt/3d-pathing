// Shortest walkable route over a voxel map that may be mostly unknown.
// Unknown ground is assumed walkable but costs more, so the creature prefers ground it has
// seen and still heads into the dark when that is shorter. New sightings correct the guess.

import { NX, NY, NZ, LAYER, VOX, FREE, SOLID, UNKNOWN } from './world.js';

// Headroom, step height (voxels) and squared clearance radius of the original creature.
export const LIMITS = { crouch: 4, stand: 5, step: 1, reach: 5 };
const CLIMB = 0.236; // extra length per voxel of rise on a 1:2 staircase
const N = LAYER * NY;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const disc = (reach) => {
  const out = [];
  for (let z = -3; z <= 3; z++) for (let x = -3; x <= 3; x++) if (x * x + z * z <= reach && (x || z)) out.push([x, z]);
  return out;
};
const RIM = [[3, 0], [-3, 0], [0, 3], [0, -3]];

export class Planner {
  constructor(state, options = {}) {
    this.state = state;
    this.room = options.room ?? LIMITS;
    this.disc = disc(this.room.reach);
    this.unknownCost = options.unknownCost ?? 1.3;
    this.guessClimb = options.guessClimb ?? 2;
    this.guessRange = options.guessRange ?? 16;
    this.looked = new Uint8Array(LAYER); // columns that have been close enough to rule stairs out
    this.edgeCost = options.edgeCost ?? 1.25;
    this.crouchCost = options.crouchCost ?? 1.35;
    this.anyAngle = options.anyAngle ?? true;
    this.partial = options.partial ?? false; // with no way through, return the route that gets closest
    this.blocked = new Map(); // voxel -> extra cost, learned by getting stuck
    this.cost = new Float32Array(N);
    this.costStamp = new Int32Array(N);
    this.g = new Float32Array(N);
    this.parent = new Int32Array(N);
    this.seen = new Int32Array(N);
    this.closed = new Int32Array(N);
    this.stamp = 0;
    this.heapF = new Float32Array(1 << 19);
    this.heapI = new Int32Array(1 << 19);
  }

  // Multiplier for standing in an air voxel, or 0 if the body does not fit there.
  cell(x, y, z) {
    if (x < 3 || z < 3 || y < 3 || x >= NX - 3 || z >= NZ - 3 || y >= NY - 6) return 0;
    const i = x + NX * (z + NZ * y);
    if (this.costStamp[i] === this.stamp) return this.cost[i];
    this.costStamp[i] = this.stamp;
    return (this.cost[i] = this.compute(i));
  }
  compute(i) {
    const s = this.state, { crouch, stand, step } = this.room;
    const below = s[i - LAYER];
    if (below === FREE) return 0;
    for (let k = 0; k < crouch; k++) if (s[i + k * LAYER] === SOLID) return 0;
    let c = 1;
    for (let k = crouch; k < stand; k++) if (s[i + k * LAYER] === SOLID) c = this.crouchCost;
    if (below === UNKNOWN) c *= this.unknownCost;
    let edge = false;
    for (const [dx, dz] of this.disc) {
      const j = i + dx + NX * dz;
      for (let k = step; k < crouch; k++) if (s[j + k * LAYER] === SOLID) return 0;
      if (this.drop(j)) return 0;
    }
    for (const [dx, dz] of RIM) { // a drop three cells away: allowed, but not preferred
      const j = i + dx + NX * dz;
      if (this.drop(j)) { edge = true; break; }
    }
    if (edge) c *= this.edgeCost;
    const b = this.blocked.get(i);
    return b ? c * b : c;
  }

  // Is the floor here further down than this body can step? (This once ignored long legs, which
  // made every 0.4 m ledge look like a cliff from above and impossible to climb.)
  drop(j) {
    for (let k = 0; k <= this.room.step + 1; k++) if (this.state[j - k * LAYER] !== FREE) return false;
    return true;
  }

  // Cost of walking the straight line a -> b along the floor, or Infinity.
  line(a, b) {
    let x = a % NX, z = ((a / NX) | 0) % NZ, y = (a / LAYER) | 0;
    const x1 = b % NX, z1 = ((b / NX) | 0) % NZ, y1 = (b / LAYER) | 0;
    const dx = x1 - x, dz = z1 - z, n = Math.max(Math.abs(dx), Math.abs(dz));
    if (!n) return y === y1 ? 0 : Infinity;
    const step = Math.hypot(dx, dz) / n, x0 = x, z0 = z;
    let total = 0;
    for (let k = 1; k <= n; k++) {
      x = Math.round(x0 + (dx * k) / n); z = Math.round(z0 + (dz * k) / n);
      let c = this.cell(x, y, z), rise = 0;
      if (!c || (y !== y1 && this.state[x + NX * (z + NZ * (y - 1))] === UNKNOWN)) {
        const up = y1 >= y ? 1 : -1, first = this.cell(x, y + up, z);
        if (first) { c = first; y += up; rise = 1; }
        else if (!c && this.room.step > 1 && (c = this.cell(x, y + 2 * up, z) || this.cell(x, y - 2 * up, z))) { y += this.cell(x, y + 2 * up, z) ? 2 * up : -2 * up; rise = 2; }
        else if (!c) { c = this.cell(x, y - up, z); if (!c) return Infinity; y -= up; rise = 1; }
      }
      total += c * step + (rise ? rise * this.rise(x, y, z) : 0);
    }
    return y === y1 ? total : Infinity;
  }

  known(x, y, z) { return this.state[x + NX * (z + NZ * (y - 1))] !== UNKNOWN; }

  // Cost of changing level. Stairs nobody has seen may exist far away, but not right here:
  // if they were close, the eyes would have found them. That is remembered, or the creature
  // would walk away, start imagining them again, and pace back and forth forever.
  rise(x, y, z) {
    if (this.known(x, y, z)) return CLIMB;
    return this.looked[x + NX * z] ? Infinity : this.guessClimb;
  }
  lookAround([cx, , cz]) {
    const r = this.guessRange;
    for (let z = Math.max(0, cz - r); z <= Math.min(NZ - 1, cz + r); z++) for (let x = Math.max(0, cx - r); x <= Math.min(NX - 1, cx + r); x++)
      if ((x - cx) ** 2 + (z - cz) ** 2 < r * r) this.looked[x + NX * z] = 1;
  }

  // Nearest usable voxel to a (possibly awkward) body position.
  snap([x, y, z], reach = 6) {
    let best = -1, bd = Infinity;
    for (let dy = -3; dy <= 3; dy++) for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++) {
      let d = dx * dx + dz * dz + 9 * dy * dy;
      if (d < bd && this.cell(x + dx, y + dy, z + dz) && (d += this.known(x + dx, y + dy, z + dz) ? 0 : 6) < bd) { bd = d; best = x + dx + NX * (z + dz + NZ * (y + dy)); }
    }
    return best;
  }

  // Returns { points: [[x,y,z] voxels], cost, guessed } or null. theta = any-angle search.
  plan(from, to, { theta = false } = {}) {
    this.stamp++;
    if (this.guessRange) this.lookAround(from);
    const s0 = this.snap(from), goal = this.snap(to, 2);
    this.expanded = 0;
    if (s0 < 0 || goal < 0) return null;
    const { g, parent, seen, closed, heapF, heapI, stamp } = this;
    const gx = goal % NX, gz = ((goal / NX) | 0) % NZ, gy = (goal / LAYER) | 0;
    const h = (x, y, z) => Math.hypot(x - gx, z - gz) + CLIMB * Math.abs(y - gy);
    let size = 0;
    const push = (f, i) => {
      let k = size++;
      while (k) { const p = (k - 1) >> 1; if (heapF[p] <= f) break; heapF[k] = heapF[p]; heapI[k] = heapI[p]; k = p; }
      heapF[k] = f; heapI[k] = i;
    };
    const pop = () => {
      const out = heapI[0], f = heapF[--size], i = heapI[size];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1; if (c >= size) break;
        if (c + 1 < size && heapF[c + 1] < heapF[c]) c++;
        if (heapF[c] >= f) break;
        heapF[k] = heapF[c]; heapI[k] = heapI[c]; k = c;
      }
      heapF[k] = f; heapI[k] = i;
      return out;
    };
    g[s0] = 0; parent[s0] = s0; seen[s0] = stamp;
    push(0, s0);
    let found = false, nearest = s0, gap = Infinity;
    while (size) {
      const i = pop();
      if (closed[i] === stamp) continue;
      closed[i] = stamp; this.expanded++;
      if (i === goal) { found = true; break; }
      const x = i % NX, z = ((i / NX) | 0) % NZ, y = (i / LAYER) | 0;
      if (this.partial) { const d = h(x, y, z); if (d < gap) { gap = d; nearest = i; } }
      for (const [dx, dz] of DIRS) for (let dy = -this.room.step; dy <= this.room.step; dy++) {
        const c = this.cell(x + dx, y + dy, z + dz);
        if (!c) continue;
        const j = i + dx + NX * (dz + NZ * dy);
        if (closed[j] === stamp) continue;
        let cost = g[i] + c * (dx && dz ? Math.SQRT2 : 1) + (dy ? Math.abs(dy) * this.rise(x + dx, y + dy, z + dz) : 0), par = i;
        if (theta && parent[i] !== i) {
          const direct = g[parent[i]] + this.line(parent[i], j);
          if (direct <= cost) { cost = direct; par = parent[i]; }
        }
        if (cost < Infinity && (seen[j] !== stamp || cost < g[j] - 1e-5)) {
          seen[j] = stamp; g[j] = cost; parent[j] = par;
          if (size < heapF.length - 1) push(cost + h(x + dx, y + dy, z + dz), j);
        }
      }
    }
    if (!found && !this.partial) return null;
    const end = found ? goal : nearest; // go as far as this body can
    let cells = [];
    for (let i = end; ; i = parent[i]) { cells.push(i); if (parent[i] === i) break; }
    cells.reverse();
    let cost = g[end];
    if (this.anyAngle || theta) ({ cells, cost } = this.pull(cells, cost));
    return { points: this.trace(cells), corners: cells.map(this.unpack), cost, complete: found };
  }

  // Pull the route tight: cheapest chain of straight lines through its own cells.
  pull(cells, original) {
    const n = cells.length, best = new Float64Array(n).fill(Infinity), from = new Int32Array(n);
    best[0] = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      if (j > i + 1 && (j - i) % 2 && j !== n - 1) continue; // half the pairs is plenty
      const c = best[i] + this.line(cells[i], cells[j]);
      if (c < best[j]) { best[j] = c; from[j] = i; }
    }
    if (!(best[n - 1] < Infinity)) return { cells, cost: original };
    const out = [];
    for (let j = n - 1; ; j = from[j]) { out.push(cells[j]); if (!j) break; }
    return { cells: out.reverse(), cost: best[n - 1] };
  }

  unpack(i) { return [i % NX, (i / LAYER) | 0, ((i / NX) | 0) % NZ]; }

  // Dense floor-following points, so the follower knows the height everywhere.
  trace(cells) {
    const out = [this.unpack(cells[0])];
    for (let c = 1; c < cells.length; c++) {
      const [ax, ay, az] = this.unpack(cells[c - 1]), [bx, by, bz] = this.unpack(cells[c]);
      const n = Math.max(Math.abs(bx - ax), Math.abs(bz - az));
      let y = ay;
      for (let k = 1; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n, rx = Math.round(x), rz = Math.round(z);
        const up = by >= y ? 1 : -1;
        if (k === n) y = by;
        else if (!this.cell(rx, y, rz) || (y !== by && this.state[rx + NX * (rz + NZ * (y - 1))] === UNKNOWN)) {
          if (this.cell(rx, y + up, rz)) y += up;
          else if (this.room.step > 1 && !this.cell(rx, y, rz) && this.cell(rx, y + 2 * up, rz)) y += 2 * up;
          else if (this.room.step > 1 && !this.cell(rx, y, rz) && this.cell(rx, y - 2 * up, rz)) y -= 2 * up;
          else if (!this.cell(rx, y, rz) && this.cell(rx, y - up, rz)) y -= up;
        }
        out.push([x, y, z]);
      }
    }
    return out;
  }

  // Is this route still possible given what has been seen since it was made?
  valid(points) {
    this.stamp++;
    return points.every(([x, y, z]) => this.cell(Math.round(x), y, Math.round(z)));
  }
}

// Length in metres. Resampled and smoothed so body sway and stair treads do not inflate it.
export function pathLength(points, spacing = 0.4) {
  const p = [points[0]];
  for (const q of points) if (Math.hypot(q[0] - p[p.length - 1][0], q[2] - p[p.length - 1][2]) >= spacing) p.push(q);
  p.push(points[points.length - 1]);
  let total = 0;
  for (let i = 1; i < p.length; i++) total += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1], p[i][2] - p[i - 1][2]);
  return total;
}
export const toMetres = (points) => points.map(([x, y, z]) => [(x + 0.5) * VOX, y * VOX, (z + 0.5) * VOX]);
