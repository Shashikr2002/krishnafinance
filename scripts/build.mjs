// Vercel build: copy public/ to dist/ and inline styles.css into each HTML page.
// One less request before first paint on mobile. Local dev still serves public/ as is.
import { cpSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const src = join(root, 'public');
const out = join(root, 'dist');

rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true });

const css = readFileSync(join(src, 'styles.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ')
  .replace(/\s*([{};,>])\s*/g, '$1')
  .replace(/;}/g, '}');

const link = '<link rel="stylesheet" href="/styles.css">';
let pages = 0;
for (const name of readdirSync(out)) {
  if (!name.endsWith('.html')) continue;
  const file = join(out, name);
  const html = readFileSync(file, 'utf8');
  if (!html.includes(link)) continue;
  writeFileSync(file, html.replace(link, () => `<style>${css}</style>`));
  pages += 1;
}
console.log(`dist ready: ${pages} pages with inline CSS (${Math.round(css.length / 1024)} KB)`);
