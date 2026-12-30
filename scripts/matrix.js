// node scripts/matrix.js [starts]
// Every champion on every course, from starts not used in evolution. Writes results/evolution.csv.
import { readFileSync, writeFileSync } from 'node:fs';
import { COURSES } from '../src/courses.js';
import { ANCESTOR, attempt, grow } from '../src/evolve.js';
import { level } from './evolve.js';

const lineage = JSON.parse(readFileSync('docs/lineage.json')), n = +(process.argv[2] ?? 10), rows = ['evolved_on,run_on,arrived,starts,mean_seconds_when_arrived,mean_percent_covered,legs,leg_cm,mass_kg'];
for (const [name, genome] of [['ancestor', ANCESTOR], ...Object.entries(lineage).map(([id, l]) => [id, l.champion])]) {
  const { shape } = grow(genome), line = [];
  for (const id of Object.keys(COURSES)) {
    const runs = Array.from({ length: n }, (_, i) => attempt(level(id), genome, 200000 + i)), ok = runs.filter((r) => r.arrived), mean = (k) => (ok.length ? ok.reduce((s, r) => s + r[k], 0) / ok.length : NaN);
    rows.push([name, id, ok.length, n, (ok.length ? mean('seconds').toFixed(1) : ''), (100 * runs.reduce((s, r) => s + r.along, 0) / n).toFixed(0), shape.legs.length, (100 * shape.leg).toFixed(0), shape.mass.toFixed(1)].join(','));
    line.push(`${id} ${ok.length}/${n} ${mean('seconds').toFixed(0)}s`);
  }
  console.log(name.padEnd(9), `${shape.legs.length} legs ${(100 * shape.leg).toFixed(0)} cm ${shape.mass.toFixed(1)} kg |`, line.join(' | '));
}
writeFileSync('results/evolution.csv', rows.join('\n') + '\n');
