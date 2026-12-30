// Anatomy. A shape says how many legs there are, how long every bone is, how far each ligament
// lets a joint move and how strong the muscles are. STANDARD is the original creature, and the
// ancestor of everything that evolves.

const HIPS = { out: 0.6, swing: 0.98 }; // the original's hip ligament lengths, in metres

export function makeShape(g = {}) {
  const standard = !Object.keys(g).length;
  const d = { pairs: 2, hx: 0.35, hy: 0.09, hz: 0.16, thigh: 0.36, shin: 0.36, hind: 1, sprawl: 0, strength: 1, spring: 0, kneeStop: 0.985, hipOut: 0.555, hipSwing: 0.676, tail: 1, ...g };
  const pairs = d.pairs, L = 2 * pairs, legs = [], torso = [], muscles = [], thigh = [], shin = [], along = [], across = [];
  for (let k = 0; k < pairs; k++) for (const side of [-1, 1]) legs.push([1 - (2 * k) / (pairs - 1), side]); // front to back
  for (const y of [-1, 1]) for (const [x, z] of legs) torso.push([x * d.hx, y * d.hy, z * d.hz]); // nodes 0..L-1 are the hips
  legs.forEach(([a], l) => {
    const size = 1 + (d.hind - 1) * (1 - a) / 2; // hind legs may be longer or shorter
    thigh.push(d.thigh * size); shin.push(d.shin * size);
    along.push(a > 0 ? L - 2 + (l % 2) : l % 2); // the hip at the far end, same side
    across.push(l ^ 1);
  });
  const knee = 2 * L, foot = 3 * L, tail = 4 * L, count = tail + 3;
  for (let l = 0; l < L; l++) muscles.push( // [node a, node b]; six per leg, ordered by leg
    [knee + l, along[l]],  // swings the thigh fore and aft
    [knee + l, across[l]], // moves the thigh in and out
    [foot + l, l],         // bends and straightens the knee
    [foot + l, along[l]],  // long muscle: drives the foot backwards
    [foot + l, across[l]], // long muscle: steadies the foot sideways
    [foot + l, L + l],     // hip to shoulder: keeps the leg below the body, never folded above it
  );
  const leg = d.thigh + d.shin, scale = leg / (0.36 + 0.36);
  // Bigger bodies and stronger muscles weigh more.
  const bulk = (d.hx * d.hy * d.hz) / (0.35 * 0.09 * 0.16);
  const torsoMass = 8 * (0.5 * bulk + 0.5 * d.strength * (pairs / 2));
  const kneeMass = thigh.map((t) => 0.25 * (t / 0.36) * (0.5 + 0.5 * d.strength)), footMass = shin.map((t) => 0.2 * (t / 0.36));
  // How hard muscles may damp before the lightest or busiest joint would overshoot in one step.
  const busy = Math.max(...torso.map((_, n) => muscles.filter(([, b]) => b === n).length));
  const damping = Math.min(d.strength, Math.min(...footMass) / 0.2, Math.min(...kneeMass) / 0.25, ((torsoMass / (4 * pairs)) * 5) / busy);
  const mass = torsoMass + [...kneeMass, ...footMass].reduce((a, b) => a + b, 0) + 0.15;
  const span = (width, bone, sine) => Math.sqrt(width * width + bone * bone + 2 * width * bone * sine);
  return {
    ...d, standard, legs, torso, muscles, thigh, shin, along, across, knee, foot, tail, count, leg, scale, mass, torsoMass, kneeMass, footMass, damping,
    tailScale: d.tail,
    // Hip ligament lengths follow from how far the joint may swing (as the sine of the angle).
    outStop: legs.map((_, l) => (standard ? HIPS.out : span(2 * d.hz, thigh[l], d.hipOut))),
    swingStop: legs.map(([a], l) => (standard ? HIPS.swing : span(Math.abs(torso[l][0] - torso[along[l]][0]), thigh[l], a ? d.hipSwing : 0.98))),
    kneeSprings: d.spring,
  };
}
export const STANDARD = makeShape();

// What the route planner must respect, in voxels: headroom, step height, and room to each side.
export function limits(shape, stand = 0.588, crouch = 0.42, stance = 0.132) {
  const room = (h) => Math.ceil((h + shape.hy + 0.13) / 0.2 - 1e-9), wide = shape.hz + stance;
  return { crouch: room(crouch), stand: Math.max(room(crouch), room(stand)), step: shape.leg >= 0.95 ? 2 : 1, reach: wide < 0.2 ? 2 : wide < 0.36 ? 5 : 10 };
}
