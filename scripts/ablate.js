// node scripts/ablate.js [first] [count]
// Removes one rule at a time and walks the same worlds, to show what each rule is worth.
import { writeFileSync } from 'node:fs';
import { run, summary, range } from './eval.js';

const [first = 2000, count = 48] = process.argv.slice(2).map(Number);
const CASES = {
  'full policy': {},
  'no any-angle route (grid A* only)': { anyAngle: false },
  'no route hysteresis': { sticky: false },
  'may imagine stairs nearby': { guessRange: 0 },
  'no foothold choice': { footholds: false },
  'no body pitch on stairs': { pitch: false },
  'no slowing on rough ground': { slow: false },
  'no stumble reflex': { reflex: false },
  'no startle reflex': { brace: false },
  'no righting reflex': { righting: false },
  'no crouching': { crouching: false },
  'no backing out when stuck': { unstick: false },
};
const rows = [];
for (const [name, options] of Object.entries(CASES)) {
  const s = summary(await run(range(first, count), options, true));
  rows.push([name, s.success, s.n, s.spl.toFixed(3), s.falls]);
  console.log(`${name.padEnd(36)} ${s.success}/${s.n}  SPL ${s.spl.toFixed(3)}  ${s.falls} falls`);
}
writeFileSync('results/ablation.csv', ['rule removed,arrived,worlds,spl,falls', ...rows.map((r) => r.join(','))].join('\n') + '\n');
