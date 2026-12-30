// node scripts/eval.js [first] [count] [json options] [out.csv]
// Each world is walked twice: first sight, then again with the memory of the first walk.
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { make, episode } from '../src/env.js';
import { Policy } from '../src/policy.js';

export function run(seeds, options = {}, once = false) {
  const n = Math.min(availableParallelism(), seeds.length);
  return Promise.all(Array.from({ length: n }, (_, w) => new Promise((ok, no) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { seeds: seeds.filter((_, i) => i % n === w), options, once } });
    worker.on('message', ok); worker.on('error', no);
  }))).then((parts) => parts.flat().sort((a, b) => a.seed - b.seed));
}
export function summary(rows) {
  const ok = rows.filter((r) => r.success), mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
  return { n: rows.length, success: ok.length, spl: mean(rows.map((r) => r.spl)), excess: mean(ok.map((r) => r.walked / r.best)) - 1, seconds: mean(ok.map((r) => r.seconds)),
    falls: rows.reduce((s, r) => s + r.falls, 0), again: rows.filter((r) => r.again === 'arrived').length, againSpl: mean(rows.map((r) => r.againSpl)),
    againExcess: mean(rows.filter((r) => r.again === 'arrived').map((r) => r.againWalked / r.best)) - 1 };
}
export const range = (first, count) => Array.from({ length: count }, (_, i) => first + i);

if (!isMainThread && workerData?.seeds) {
  parentPort.postMessage(workerData.seeds.map((seed) => {
    const level = make(seed), policy = new Policy(workerData.options);
    const { env, ...row } = episode(level, policy);
    const { env: _, ...second } = workerData.once ? row : episode(level, new Policy(workerData.options, policy.memory)), again = second;
    return { ...row, again: again.why, againWalked: again.walked, againSpl: again.spl, features: [...new Set(level.world.features)].join(' + ') };
  }));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [first = 0, count = 32, json = '{}', out] = process.argv.slice(2);
  const rows = await run(range(+first, +count), JSON.parse(json));
  for (const r of rows) console.log(`${String(r.seed).padStart(5)}  ${r.why.padEnd(16)} walked ${r.walked.toFixed(1).padStart(5)} / best ${r.best.toFixed(1)} m  SPL ${r.spl.toFixed(2)}  ${r.seconds.toFixed(0)} s  ${r.falls ? r.falls + ' falls  ' : ''}${r.stucks ? r.stucks + ' stuck  ' : ''}${r.features}`);
  const s = summary(rows);
  console.log(`\n${s.success}/${s.n} arrived, SPL ${s.spl.toFixed(3)}, ${(100 * s.excess).toFixed(1)}% longer than the best route, ${s.seconds.toFixed(0)} s, ${s.falls} falls`);
  console.log(`${s.again}/${s.n} arrived on the second walk, SPL ${s.againSpl.toFixed(3)}, ${(100 * s.againExcess).toFixed(1)}% longer than the best route`);
  if (out) {
    const keys = Object.keys(rows[0]);
    writeFileSync(out, [keys.join(','), ...rows.map((r) => keys.map((k) => (typeof r[k] === 'number' ? +r[k].toFixed(3) : r[k])).join(','))].join('\n') + '\n');
  }
}
