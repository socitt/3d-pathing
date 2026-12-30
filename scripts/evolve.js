// node scripts/evolve.js [course|all] [generations] [population] [seed]
// Writes docs/lineage.json (every generation's champion) and results/evolution.csv.
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COURSES } from '../src/courses.js';
import { ANCESTOR, Evolution, evaluate } from '../src/evolve.js';

export const level = (id) => { const world = COURSES[id].build(); return { world, reference: [[0, 0, 0], [1, 0, 0]], seed: id }; };

if (!isMainThread) {
  const levels = {};
  parentPort.on('message', ({ job, id, genome, trials }) => parentPort.postMessage({ job, result: evaluate(levels[id] ??= level(id), genome, trials) }));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [which = 'all', generations = 40, size = 28, seed = 1] = process.argv.slice(2);
  const pool = Array.from({ length: availableParallelism() }, () => new Worker(fileURLToPath(import.meta.url)));
  const judge = (id) => (genomes, trials) => new Promise((done) => {
    const out = []; let next = 0, left = genomes.length;
    const give = (w) => { if (next < genomes.length) { const job = next++; w.postMessage({ job, id, genome: genomes[job], trials }); } };
    for (const w of pool) { w.removeAllListeners('message'); w.on('message', ({ job, result }) => { out[job] = result; give(w); if (!--left) done(out); }); give(w); }
  });
  const file = 'docs/lineage.json', all = existsSync(file) ? JSON.parse(readFileSync(file)) : {};
  const short = (g) => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, +v.toFixed(4)]));
  const fresh = Array.from({ length: 20 }, (_, i) => 100000 + i); // starts never used while evolving
  for (const id of which === 'all' ? Object.keys(COURSES) : which.split(',')) {
    const e = new Evolution({ size: +size, seed: +seed });
    for (let g = 0; g < +generations; g++) {
      const b = await e.step(judge(id));
      if (g % 5 === 0 || g === +generations - 1) console.log(id.padEnd(7), String(g).padStart(3), `best ${b.fit.toFixed(1)} mean ${b.mean.toFixed(1)} ${b.seconds.toFixed(1)} s, ${b.genome.pairs * 2} legs of ${(b.genome.thigh + b.genome.shin).toFixed(2)} m`);
    }
    // Pick the champion among the finalists on extra starts, then test it on fresh ones.
    const last = e.population.filter((p) => p.age).map((p) => p.genome);
    const extra = await judge(id)(last, Array.from({ length: 8 }, (_, i) => 50000 + i));
    const champion = last[extra.indexOf(extra.reduce((a, b) => (b.score > a.score ? b : a)))];
    const [before, after] = await judge(id)([ANCESTOR, champion], fresh);
    all[id] = { champion: short(champion), before, after, history: e.history.map((h) => ({ fit: +h.fit.toFixed(1), mean: +h.mean.toFixed(1), seconds: +h.seconds.toFixed(1), arrived: h.arrived, genome: short(h.genome) })) };
    console.log(id, 'ancestor', JSON.stringify(before), 'champion', JSON.stringify(after));
    writeFileSync(file, JSON.stringify(all));
  }
  for (const w of pool) w.terminate();
}
