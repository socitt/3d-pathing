// node scripts/tune.js [random seed] [minutes]
// Gradient-free tuning of the numbers in src/policy.js: nudge a few, keep the change if the
// creature gets further. Prints each improvement; copy the numbers you want into DEFAULTS.
import { Env, make } from '../src/env.js';
import { Policy, DEFAULTS } from '../src/policy.js';
import { STEP } from '../src/body.js';
import { rng } from '../src/world.js';

const levels = Array.from({ length: 36 }, (_, i) => make(200 + i)); // tuning worlds only
const RANGE = {
  period: [0.45, 1.2], duty: [0.6, 0.86], lift: [0.06, 0.2], stance: [0.04, 0.16], press: [0, 0.05], kv: [0, 0.3],
  stand: [0.48, 0.6], speed: [0.45, 0.9], balance: [0, 1.2], brake: [0, 0.2], push: [0, 0.25], early: [0.03, 0.25],
  climbSpeed: [0.3, 1], climbPeriod: [1, 2], climbLift: [0, 0.1], margin: [0.03, 0.09], patience: [0, 0.4],
  snag: [0.1, 1], turn: [0.6, 1.6], smooth: [0.1, 1], level: [0, 0.8], alarm: [0.4, 1.4],
  catchPeriod: [0.4, 1], catchLow: [0, 0.2], reach: [0.14, 0.35], crouch: [0.36, 0.46],
};
const SECONDS = 100;

function walk(level, options) { // about 2 for a quick, direct arrival; under 0.8 for a failure
  const env = new Env(level), policy = new Policy(options);
  let obs = env.observe();
  while (!env.done && env.step * STEP < SECONDS) { env.advance(policy.act(obs, env.step)); obs = env.observe(); }
  if (env.result?.success) return 1.5 + 0.5 * env.result.spl - (0.2 * env.step * STEP) / SECONDS;
  const [x, , z] = env.body.pose().pos, [gx, , gz] = env.goal, [sx, , sz] = level.reference[0];
  return Math.max(0, 0.8 * (1 - Math.hypot(x - gx, z - gz) / Math.hypot(sx - gx, sz - gz)));
}
function score(options, bar = -Infinity) {
  let s = 0;
  for (let i = 0; i < levels.length; i++) {
    s += walk(levels[i], options);
    if (i % 6 === 5 && s < (bar * (i + 1)) / levels.length - 2.2) return -Infinity; // clearly worse
  }
  return s;
}

const r = rng(+(process.argv[2] ?? 1)), until = Date.now() + 60000 * (process.argv[3] ?? 20);
let best = Object.fromEntries(Object.keys(RANGE).map((k) => [k, DEFAULTS[k]])), top = score(best);
console.log('start', top.toFixed(2));
while (Date.now() < until) {
  const next = { ...best }, width = r() < 0.25 ? 0.5 : 0.14;
  for (const [k, [a, b]] of Object.entries(RANGE)) if (r() < 0.35) next[k] = Math.min(b, Math.max(a, best[k] + (r() + r() + r() - 1.5) * width * (b - a)));
  const s = score(next, top);
  if (s > top) { top = s; best = next; console.log(s.toFixed(2), JSON.stringify(best, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v))); }
}
