// Bundles each page into one file that works from disk or GitHub Pages:
// docs/index.html (one creature exploring) and docs/evolve.html (bodies evolving).
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const record = process.argv.includes('--record');
const bundle = async (entry, define = {}) => (await build({
  entryPoints: [entry], bundle: true, minify: true, format: 'iife', write: false,
  define: { __RECORD__: String(record), __FIRST__: process.env.SEED || '8', ...define },
})).outputFiles[0].text;
async function page(html, code, out) {
  const text = await readFile(html, 'utf8');
  await writeFile(out, text.replace('<!-- script -->', () => `<script>${code.replaceAll('</script', '<\\/script')}</script>`));
  console.log(out, `${(code.length / 1024).toFixed(0)} KB`);
}
await mkdir('docs', { recursive: true });
await page('web/index.html', await bundle('web/main.js'), record ? 'docs/record.html' : 'docs/index.html');
if (existsSync('docs/lineage.json')) {
  const worker = await bundle('web/worker.js');
  await page('web/evolve.html', await bundle('web/evolve.js', { __WORKER__: JSON.stringify(worker), __LINEAGE__: await readFile('docs/lineage.json', 'utf8') }), record ? 'docs/record-evolve.html' : 'docs/evolve.html');
}
