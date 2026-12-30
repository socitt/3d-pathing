// Depth vision. The simulator casts rays into the real world; the policy gets only distances
// and has to work out for itself what is open, what is solid and what it has not seen.

import { VOX, NX, NY, NZ, LAYER, SOLID, FREE, UNKNOWN, FLOOR } from './world.js';

export const EYE = { cols: 64, rows: 34, fov: 160, down: -68, up: 32, range: 9 };
const RAD = Math.PI / 180;

// Unit rays for one glance. Each glance is offset slightly so repeated looks fill the gaps.
export function rays(yaw, glance) {
  const { cols, rows, fov, down, up } = EYE, out = new Float32Array(cols * rows * 3);
  const jx = (glance * 0.618034) % 1, jy = (glance * 0.754878) % 1;
  let k = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = yaw + ((c + jx) / cols - 0.5) * fov * RAD, e = (down + ((r + jy) / rows) * (up - down)) * RAD;
    out[k++] = Math.cos(e) * Math.cos(a); out[k++] = Math.sin(e); out[k++] = Math.cos(e) * Math.sin(a);
  }
  return out;
}

// Walk voxels from o along d until visit(voxel, distance) returns true. Returns the distance.
function march(o, dx, dy, dz, range, visit) {
  let x = Math.floor(o[0] / VOX), y = Math.floor(o[1] / VOX), z = Math.floor(o[2] / VOX);
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
  const ix = Math.abs(VOX / dx), iy = Math.abs(VOX / dy), iz = Math.abs(VOX / dz);
  let tx = ((sx > 0 ? x + 1 : x) * VOX - o[0]) / dx, ty = ((sy > 0 ? y + 1 : y) * VOX - o[1]) / dy, tz = ((sz > 0 ? z + 1 : z) * VOX - o[2]) / dz;
  if (!(tx >= 0)) tx = Infinity; if (!(ty >= 0)) ty = Infinity; if (!(tz >= 0)) tz = Infinity;
  let t = 0;
  while (t < range) {
    if (x < 0 || y < 0 || z < 0 || x >= NX || y >= NY || z >= NZ) return range;
    if (visit(x + NX * (z + NZ * y), t)) return t;
    if (tx <= ty && tx <= tz) { t = tx; tx += ix; x += sx; } else if (ty <= tz) { t = ty; ty += iy; y += sy; } else { t = tz; tz += iz; z += sz; }
  }
  return range;
}

export function look(world, origin, yaw, glance) {
  const d = rays(yaw, glance), depth = new Float32Array(d.length / 3), s = world.state;
  for (let i = 0; i < depth.length; i++) depth[i] = march(origin, d[3 * i], d[3 * i + 1], d[3 * i + 2], EYE.range, (v) => s[v] === SOLID);
  return { origin, yaw, glance, depth };
}

export class Memory {
  constructor() { this.state = new Uint8Array(LAYER * NY); this.fresh = []; this.changes = 0; }
  set(i, value) {
    if (this.state[i] === value) return;
    this.state[i] = value; this.changes++;
    if (value === SOLID) this.fresh.push(i);
  }
  see({ origin, yaw, glance, depth }) {
    const d = rays(yaw, glance);
    for (let i = 0; i < depth.length; i++) {
      const far = depth[i], hit = far < Math.fround(EYE.range);
      march(origin, d[3 * i], d[3 * i + 1], d[3 * i + 2], hit ? far + 0.01 : EYE.range, (v, t) => {
        // Compare at sensor precision. A looser tolerance marks air as solid near edges.
        if (hit && Math.fround(t) >= far) { this.set(v, SOLID); return true; }
        this.set(v, FREE);
        return false;
      });
    }
  }
  touch([x, y, z]) { // a loaded foot proves there is ground beneath it
    const i = Math.floor(x / VOX) + NX * (Math.floor(z / VOX) + NZ * Math.floor((y - 0.02) / VOX));
    if (this.state[i] === UNKNOWN) this.set(i, SOLID);
  }
  // Height of the floor near a point, null if nothing is there, undefined if not seen yet.
  ground(x, z, near) {
    const a = Math.floor(x / VOX), b = Math.floor(z / VOX), c = Math.round(near / VOX);
    if (a < 0 || b < 0 || a >= NX || b >= NZ) return null;
    let unseen = false;
    for (const dy of [0, 1, -1, 2, -2]) {
      const y = c + dy; if (y < 1 || y >= NY) continue;
      const i = a + NX * (b + NZ * y), under = this.state[i - LAYER];
      if (under === SOLID && this.state[i] !== SOLID) return y * VOX;
      if (under === UNKNOWN) unseen = true;
    }
    return unseen ? undefined : null;
  }
}
