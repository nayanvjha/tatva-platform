#!/usr/bin/env node
// G-04 acceptance 2: list every image the public site can show, with its recorded source, and
// fail when one has none.
//   1. Static files in apps/web/public: each must be in content/site/static-image-sources.json.
//   2. Product captures: content/site/captures.json, each with "Product capture, {date}".
//   3. Stored images shown from the database: run scripts/site/image-sources.sql against a
//      database (psql) for professionals' images (consent and rights confirmed) and any AI output
//      (must be a real provider, labelled "Made with AI"). Not run here without a database.
// Usage: node scripts/site/image-sources.mjs
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WEB = path.join(ROOT, 'apps/web');
const IMG = /\.(png|jpe?g|webp|gif|svg|avif)$/i;

async function walk(dir, base = dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p, base)));
    else if (IMG.test(e.name)) out.push(path.relative(base, p));
  }
  return out;
}

const registry = JSON.parse(
  await readFile(path.join(WEB, 'src/content/site/static-image-sources.json'), 'utf8'),
);
const captures = JSON.parse(
  await readFile(path.join(WEB, 'src/content/site/captures.json'), 'utf8'),
);
const files = (await walk(path.join(WEB, 'public'))).sort();
const known = new Map(registry.images.map((i) => [i.path, i]));
let missing = 0;
console.log('Static images (apps/web/public):');
for (const f of files) {
  const r = known.get(f);
  if (!r) missing++;
  console.log(`  ${r ? 'ok     ' : 'MISSING'} ${f}${r ? `  :  ${r.source}  (${r.where})` : ''}`);
}
console.log(`Product captures (captures.json): ${captures.captures.length}`);
for (const c of captures.captures) {
  const ok = /^Product capture, \d{1,2} [A-Z][a-z]+ \d{4}$/.test(c.source);
  if (!ok) missing++;
  console.log(`  ${ok ? 'ok     ' : 'MISSING'} ${c.module} ${c.file_id}  :  ${c.source}`);
}
console.log('Stored images: run scripts/site/image-sources.sql with psql against the database.');
if (missing) {
  console.error(`${missing} image(s) without a recorded source.`);
  process.exit(1);
}
