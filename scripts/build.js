// Bundles the simulator and viewer into one page: docs/index.html (works with GitHub Pages).
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const record = process.argv.includes('--record'), first = process.env.SEED || '8';
const { outputFiles } = await build({
  entryPoints: ['web/main.js'], bundle: true, minify: true, format: 'iife', write: false,
  define: { __RECORD__: String(record), __FIRST__: first },
});
const page = await readFile('web/index.html', 'utf8'), code = outputFiles[0].text.replaceAll('</script', '<\\/script');
const out = record ? 'docs/record.html' : 'docs/index.html';
await mkdir('docs', { recursive: true });
await writeFile(out, page.replace('<!-- script -->', () => `<script>${code}</script>`));
console.log(out, `${(code.length / 1024).toFixed(0)} KB`);
