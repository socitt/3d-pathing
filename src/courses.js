// Courses for evolution. Each is a causeway over a drop, so there is no way around: a body fits
// the obstacles or it goes no further. Random maps are strings of the same pieces.

import { World, FLOOR, NX, NZ, FREE, rng } from './world.js';
import { Planner } from './planner.js';
import { limits } from './shape.js';

const Z0 = 38, Z1 = 63, MID = 50, END = 93; // the causeway, 5 m wide

// Lays pieces end to end along x. `h` is the current floor height in voxels above the start.
class Track {
  constructor(seed = 1) {
    this.w = new World(); this.w.box(0, 0, 0, NX, FLOOR, NZ, FREE);
    this.w.features = []; this.x = 2; this.h = 0; this.r = rng(seed);
    this.flat(12); this.w.start = [8, FLOOR, MID];
  }
  floor(x0, x1, h, z0 = Z0, z1 = Z1) { this.w.box(x0, FLOOR - 2, z0, x1, FLOOR + h, z1); }
  int(a, b) { return a + Math.floor(this.r() * (b - a + 1)); }
  note(name) { this.w.features.push(name); return this; }
  flat(n) { this.floor(this.x, this.x + n, this.h); this.x += n; return this; }
  ledge(rise, tread = 7) { this.h += rise; return this.flat(tread); } // a full-width step, up or down
  stairs(n) { for (let i = 0; i < Math.abs(n); i++) this.ledge(Math.sign(n), 3); return this; }
  roof(n, gap, z0 = Z0, z1 = Z1) { // a low ceiling, `gap` voxels of headroom
    const x = this.x; this.flat(n);
    this.w.box(x, FLOOR + this.h + gap, z0, x + n, FLOOR + this.h + gap + 2, z1);
    return this;
  }
  beam(n, wide, z = MID) { // the floor narrows to a beam
    const a = z - (wide >> 1); this.floor(this.x, this.x + n, this.h, a, a + wide); this.x += n; return this;
  }
  hurdle(high, gap = 6) { this.floor(this.x, this.x + 1, this.h + high); this.x += 1; return this.flat(gap); }
  gate(z, wide = 6) { // a wall with one doorway
    const x = this.x; this.flat(2);
    this.w.box(x, FLOOR + this.h, Z0, x + 2, FLOOR + this.h + 7, z - (wide >> 1)); this.w.box(x, FLOOR + this.h, z - (wide >> 1) + wide, x + 2, FLOOR + this.h + 7, Z1);
    return this;
  }
  rubble(n, share = 0.15, count = n * 2) {
    const x = this.x; this.flat(n);
    for (let i = 0; i < count; i++) {
      const s = this.int(3, 5), a = this.int(x, x + n - s), z = this.int(Z0, Z1 - s);
      this.floor(a, a + s, this.h + (this.r() < share ? 2 : 1), z, z + s);
    }
    return this;
  }
  done() { // a finishing pad with the flag on it
    const end = Math.min(END, this.x + 8);
    this.floor(this.x, Math.min(NX - 1, end + 4), this.h);
    this.w.goal = [end - 2, FLOOR + this.h, MID];
    return this.w;
  }
}

export const COURSES = {
  sprint: { name: 'Sprint', about: 'Flat ground, 16 m', build: () => new Track().flat(72).done() },
  tunnel: {
    name: 'Tunnels', about: 'Three tunnels: 0.4 m high in the middle, 0.6 m and 0.8 m to the sides',
    build() {
      const t = new Track().flat(16), x = t.x;
      t.flat(20); t.w.box(x, FLOOR, Z0, x + 20, FLOOR + 6, Z1);
      for (const [z, wide, high] of [[46, 7, 2], [54, 8, 3], [38, 7, 4]]) t.w.box(x, FLOOR, z, x + 20, FLOOR + high, z + wide, FREE);
      return t.flat(20).done();
    },
  },
  ledges: { name: 'Ledges', about: 'Over a wall of 0.4 m ledges, with no stairs', build: () => new Track().flat(14).ledge(2, 9).ledge(2, 14).ledge(-2, 9).ledge(-2, 14).done() },
  beam: { name: 'Beam', about: 'A 5 m chasm crossed by one 0.6 m beam', build: () => new Track().flat(18).beam(25, 3).flat(20).done() },
  rubble: { name: 'Rubble', about: 'Loose 0.2 m and 0.4 m blocks from edge to edge', build: () => new Track(77).flat(4).rubble(56, 0.15, 95).flat(6).done() },
  terraces: {
    name: 'Terraces', about: 'Up a hill of mixed steps and down the other side, 1.6 m high',
    build: () => new Track().flat(6).ledge(1, 5).ledge(2, 6).ledge(1, 5).ledge(2, 7).ledge(2, 12).ledge(-1, 5).ledge(-2, 6).ledge(-2, 6).ledge(-1, 5).ledge(-2, 8).done(),
  },
  bridges: {
    name: 'Bridges', about: 'Four islands joined by beams that do not line up, each a different height',
    build: () => new Track().flat(4).beam(11, 5, 44).flat(9).ledge(1, 5).beam(11, 3, 56).flat(8).ledge(2, 5).beam(12, 3, 46).flat(7).done(),
  },
  hurdles: {
    name: 'Hurdles', about: 'Bars to step over and bars to duck under',
    build: () => new Track().flat(6).hurdle(1, 7).roof(4, 4).flat(6).hurdle(2, 7).roof(4, 3).flat(6).hurdle(1, 4).hurdle(1, 6).roof(5, 3).flat(5).hurdle(2, 8).done(),
  },
  gauntlet: {
    name: 'Gauntlet', about: 'Everything in a row: ledges, a low roof, a beam, rubble and a doorway',
    build: () => new Track(5).flat(2).ledge(1, 5).ledge(2, 8).roof(9, 4).flat(5).beam(12, 3, 48).flat(5).ledge(-2, 6).rubble(16, 0.1).flat(3).gate(56).flat(4).done(),
  },
};

// Bodies used only to check that a random map can be crossed by something.
const PROBES = [
  { hy: 0.09, hz: 0.16, leg: 0.72, stand: 0.588, crouch: 0.42, stance: 0.132 },
  { hy: 0.05, hz: 0.1, leg: 1, stand: 0.75, crouch: 0.35, stance: 0.07 },
  { hy: 0.05, hz: 0.1, leg: 0.4, stand: 0.32, crouch: 0.19, stance: 0.07 },
];
export const crossable = (world) => PROBES.filter((p) => new Planner(world.state, { room: limits(p, p.stand, p.crouch, p.stance) }).plan(world.start, world.goal)).length;

// A random string of obstacles. The same seed always gives the same map.
export function randomMap(seed) {
  for (let k = 0; k < 200; k++) {
    const t = new Track(seed * 211 + k), kinds = [];
    const pieces = {
      ledges: () => { const up = t.h < 3 || t.r() < 0.4 ? 1 : -1; for (let i = t.int(1, 3); i--;) t.ledge(up * t.int(1, 2), t.int(5, 8)); },
      stairs: () => t.stairs(t.h > 2 && t.r() < 0.6 ? -t.int(2, t.h) : t.int(2, 4)).flat(4),
      'low roof': () => t.roof(t.int(5, 12), t.int(2, 4)).flat(4),
      beam: () => t.beam(t.int(8, 15), t.int(3, 5), t.int(43, 57)).flat(5),
      rubble: () => t.rubble(t.int(10, 16)).flat(3),
      hurdles: () => { for (let i = t.int(1, 3); i--;) t.hurdle(t.int(1, 2), t.int(5, 7)); },
      doorway: () => t.gate(t.int(44, 57)).flat(6),
    };
    while (t.x < 74) {
      const names = Object.keys(pieces).filter((n) => n !== kinds[kinds.length - 1]), n = names[t.int(0, names.length - 1)];
      kinds.push(n); pieces[n]();
    }
    if (t.x > 88 || t.h < 0 || t.h > 11 || new Set(kinds).size < 3) continue;
    const w = t.done();
    w.features = kinds;
    if (crossable(w)) return w;
  }
  throw new Error(`no crossable map for seed ${seed}`);
}

// Course by name, or `random-123` for random map 123.
export function buildCourse(id) {
  const m = /^random-(\d+)$/.exec(id);
  return m ? randomMap(+m[1]) : COURSES[id].build();
}
export function describe(id, world) {
  if (COURSES[id]) return COURSES[id].about;
  const list = [...new Set(world.features)];
  return `Random map ${id.slice(7)}: ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}
