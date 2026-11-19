#!/usr/bin/env node
// BF-196 item 4 (D-BF-1962): makes the Noto Sans Devanagari TTF files the architect pack's summary
// PDF embeds, from the WOFF files of the pinned web dependency `@fontsource/noto-sans-devanagari`.
// fontkit 1.1.1 cannot read the `loca` table of the 500 WOFF (and BF-160 found WOFF2 subsetting
// fails), so each WOFF 1.0 file is unpacked into a plain TrueType file: the same tables, inflated
// with zlib and laid out again. No glyph or table is changed (OFL 1.1 allows this; Noto reserves no
// font name). Run from the repository root after changing the dependency version:
//   node scripts/pack-fonts.mjs
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, 'apps/web');
const pkg = dirname(
  createRequire(join(web, 'package.json')).resolve('@fontsource/noto-sans-devanagari/package.json'),
);
const out = join(web, 'public/fonts/pack');

/** A WOFF 1.0 file as an sfnt (TrueType) file with the same tables. */
function woffToSfnt(woff) {
  if (woff.toString('latin1', 0, 4) !== 'wOFF') throw new Error('not a WOFF 1.0 file');
  const flavor = woff.readUInt32BE(4);
  const count = woff.readUInt16BE(12);
  const tables = [];
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    const tag = woff.toString('latin1', at, at + 4);
    const offset = woff.readUInt32BE(at + 4);
    const compLength = woff.readUInt32BE(at + 8);
    const origLength = woff.readUInt32BE(at + 12);
    const checksum = woff.readUInt32BE(at + 16);
    let data = woff.subarray(offset, offset + compLength);
    if (compLength < origLength) data = inflateSync(data);
    if (data.length !== origLength) throw new Error(`table ${tag} has the wrong length`);
    tables.push({ tag, data, checksum });
  }
  const selector = Math.floor(Math.log2(count));
  const range = 2 ** selector * 16;
  const head = Buffer.alloc(12 + 16 * count);
  head.writeUInt32BE(flavor, 0);
  head.writeUInt16BE(count, 4);
  head.writeUInt16BE(range, 6);
  head.writeUInt16BE(selector, 8);
  head.writeUInt16BE(count * 16 - range, 10);
  const parts = [head];
  let offset = head.length;
  tables.forEach((t, i) => {
    const at = 12 + i * 16;
    head.write(t.tag, at, 'latin1');
    head.writeUInt32BE(t.checksum, at + 4);
    head.writeUInt32BE(offset, at + 8);
    head.writeUInt32BE(t.data.length, at + 12);
    const pad = (4 - (t.data.length % 4)) % 4;
    parts.push(t.data, Buffer.alloc(pad));
    offset += t.data.length + pad;
  });
  return Buffer.concat(parts);
}

for (const weight of [400, 500]) {
  const woff = readFileSync(
    join(pkg, `files/noto-sans-devanagari-devanagari-${weight}-normal.woff`),
  );
  writeFileSync(join(out, `NotoSansDevanagari-${weight}.ttf`), woffToSfnt(woff));
}
copyFileSync(join(pkg, 'LICENSE'), join(out, 'OFL-NotoSansDevanagari.txt'));
console.log('pack fonts written to apps/web/public/fonts/pack');
