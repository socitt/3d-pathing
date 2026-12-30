// Voxel worlds with walls, dead ends, mesas, stairs, low roofs, a chasm and sky bridges.
// The body collides with this grid and the eyes ray-cast it. The policy never sees it.

export const VOX = 0.2; // metres per voxel
export const NX = 100, NY = 26, NZ = 100;
export const LAYER = NX * NZ;
export const FLOOR = 5; // first air voxel above ground level; below the slab is void
export const UNKNOWN = 0, FREE = 1, SOLID = 2;

export const index = (x, y, z) => x + NX * (z + NZ * y);
export const inside = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < NX && y < NY && z < NZ;

export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class World {
  constructor() {
    this.state = new Uint8Array(LAYER * NY).fill(FREE);
    this.start = null; // air voxel [x, y, z] just above the floor
    this.goal = null;
  }
  solid(x, y, z) { return inside(x, y, z) && this.state[index(x, y, z)] === SOLID; }
  box(x0, y0, z0, x1, y1, z1, value = SOLID) { // half-open ranges
    for (let y = Math.max(0, y0); y < Math.min(NY, y1); y++)
      for (let z = Math.max(0, z0); z < Math.min(NZ, z1); z++)
        for (let x = Math.max(0, x0); x < Math.min(NX, x1); x++) this.state[index(x, y, z)] = value;
  }
}

export const center = ([x, y, z]) => [(x + 0.5) * VOX, y * VOX, (z + 0.5) * VOX];

// One layout attempt. It may be unsolvable; env.js checks it with full knowledge and retries.
export function layout(seed) {
  const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const w = new World();
  w.box(0, FLOOR - 2, 0, NX, FLOOR, NZ);
  w.features = [];

  // Stairs climb to height h, ending flush against x (dir ±1 along x) or z.
  const stairs = (axis, edge, dir, side, width, h) => {
    for (let s = 0; s < h; s++) { // s = 0 is the top tread, one below the deck
      const a = dir > 0 ? edge - 2 * (s + 1) : edge + 2 * s, top = FLOOR + h - 1 - s;
      if (axis === 0) w.box(a, FLOOR, side, a + 2, top, side + width);
      else w.box(side, FLOOR, a, side + width, top, a + 2);
    }
  };

  const chasm = r() < 0.7;
  if (chasm) {
    const x0 = int(36, 52), width = int(7, 13);
    w.box(x0, 0, 0, x0 + width, FLOOR, NZ, FREE);
    const n = int(1, 2);
    for (let i = 0; i < n; i++) {
      const z = int(6, NZ - 13), wide = int(6, 8);
      w.box(x0 - 1, FLOOR - 1, z, x0 + width + 1, FLOOR, z + wide);
    }
    w.features.push('chasm');
  }

  const decks = [];
  const mesa = (x, z, sx, sz, h) => {
    w.box(x, FLOOR, z, x + sx, FLOOR + h, z + sz);
    const sides = [0, 1, 2, 3].sort(() => r() - 0.5).slice(0, int(1, 2));
    for (const s of sides) {
      const wide = int(7, 9);
      if (s === 0) stairs(0, x, 1, z + int(0, sz - wide), wide, h);
      if (s === 1) stairs(0, x + sx, -1, z + int(0, sz - wide), wide, h);
      if (s === 2) stairs(1, z, 1, x + int(0, sx - wide), wide, h);
      if (s === 3) stairs(1, z + sz, -1, x + int(0, sx - wide), wide, h);
    }
    decks.push([x + (sx >> 1), FLOOR + h, z + (sz >> 1)]);
  };

  if (r() < 0.55) { // two mesas joined by a deck that can be walked over or under
    const h = int(7, 9), z = int(25, 60), x0 = int(16, 24), x1 = int(62, 70);
    mesa(x0, z, 12, 12, h);
    mesa(x1, z, 12, 12, h);
    w.box(x0 + 12, FLOOR + h - 1, z + 2, x1, FLOOR + h, z + 9);
    w.features.push('sky bridge');
  } else {
    const n = int(1, 2);
    for (let i = 0; i < n; i++) mesa(i ? int(62, 72) : int(16, 24), int(20, 64), int(12, 17), int(12, 17), int(3, 7));
    w.features.push('mesa');
  }

  const n = int(5, 9);
  for (let i = 0; i < n; i++) {
    const x = int(12, 82), z = int(8, 78), kind = r();
    if (kind < 0.4) { // wall
      const len = int(15, 40);
      r() < 0.7 ? w.box(x, FLOOR, z, x + 2, FLOOR + 8, z + len) : w.box(x, FLOOR, z, x + len, FLOOR + 8, z + 2);
    } else if (kind < 0.65) { // dead end opening toward the start
      const s = int(14, 22);
      w.box(x, FLOOR, z, x + s, FLOOR + 8, z + 2);
      w.box(x, FLOOR, z + s, x + s, FLOOR + 8, z + s + 2);
      w.box(x + s, FLOOR, z, x + s + 2, FLOOR + 8, z + s + 2);
      w.features.push('dead end');
    } else if (kind < 0.85) { // roofed wall gap: 4 voxels means crouch, 3 means no way through
      const gap = r() < 0.7 ? 4 : 3, len = int(16, 30);
      w.box(x, FLOOR + gap, z, x + 6, FLOOR + 8, z + len);
      w.features.push(gap === 4 ? 'crawl space' : 'blocked crawl space');
    } else { // loose steps
      for (let k = 0; k < 6; k++) { const a = x + int(0, 14), b = z + int(0, 14); w.box(a, FLOOR, b, a + 4, FLOOR + 1, b + 4); }
      w.features.push('rubble');
    }
  }
  const lift = (x, z) => { let y = FLOOR; while (y < NY - 6 && w.solid(x, y, z)) y++; return [x, y, z]; };
  w.box(2, FLOOR, 0, 10, NY, NZ, FREE);
  w.start = [6, FLOOR, int(12, 88)];
  const deck = decks[decks.length - 1];
  w.goal = r() < 0.4 && deck[0] > 55 ? deck : lift(int(88, 94), int(12, 88));
  return w;
}
