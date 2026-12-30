// Courses for evolution. Each has a direct way that only some bodies can use and a longer way
// that the original creature can manage, so changing shape can open a shorter path.

import { World, FLOOR, NX, NY, NZ, FREE, rng } from './world.js';

const plain = () => {
  const w = new World();
  w.box(0, FLOOR - 2, 0, NX, FLOOR, NZ);
  w.start = [8, FLOOR, 50]; w.goal = [82, FLOOR, 50]; w.features = [];
  return w;
};

export const COURSES = {
  sprint: { name: 'Sprint', about: 'Flat ground, 15 m', build: plain },
  tunnel: {
    name: 'Tunnels', about: 'A 0.4 m tunnel straight ahead, a 0.6 m one to the side, or the long way round',
    build() {
      const w = plain();
      w.box(36, FLOOR, 13, 54, FLOOR + 7, 87);
      w.box(36, FLOOR, 46, 54, FLOOR + 2, 55, FREE);
      w.box(36, FLOOR, 24, 54, FLOOR + 3, 33, FREE);
      return w;
    },
  },
  ledges: {
    name: 'Ledges', about: '0.4 m ledges straight ahead, 0.2 m stairs to the side',
    build() {
      const w = plain();
      w.box(30, FLOOR, 14, 64, FLOOR + 2, 86); w.box(38, FLOOR, 14, 56, FLOOR + 4, 86);
      for (const [x, h] of [[28, 1], [36, 3], [56, 3], [64, 1]]) w.box(x, FLOOR, 18, x + 2, FLOOR + h, 27);
      return w;
    },
  },
  beam: {
    name: 'Beam', about: 'A 0.6 m beam over a chasm, or a 1 m bridge to the side',
    build() {
      const w = plain();
      w.box(32, 0, 0, 60, FLOOR, NZ, FREE);
      for (const [z, wide] of [[49, 3], [22, 5], [82, 8]]) w.box(32, FLOOR - 1, z, 60, FLOOR, z + wide);
      return w;
    },
  },
  rubble: {
    name: 'Rubble', about: 'Loose 0.2 m and 0.4 m blocks everywhere',
    build() {
      const w = plain(), r = rng(77);
      for (let i = 0; i < 210; i++) {
        const x = 20 + Math.floor(r() * 48), z = 6 + Math.floor(r() * 84), s = 3 + Math.floor(r() * 4), h = r() < 0.2 ? 2 : 1;
        w.box(x, FLOOR, z, x + s, FLOOR + h, z + s);
      }
      w.box(0, FLOOR, 45, 16, NY, 56, FREE); w.box(76, FLOOR, 44, 90, NY, 57, FREE);
      return w;
    },
  },
};
