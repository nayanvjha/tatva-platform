// DS-022 recognition benchmark runner (D-DS-075 to D-DS-077). Uses the built engine.
//
//   node scripts/recognition-benchmark.mjs generate [--png]
//     Freezes the 22 layouts to benchmark/recognition-v0/layouts/, draws the 66 Tatva-drawn
//     images, writes labels/<id>.json and MANIFEST.json. --png also writes the images to
//     benchmark/recognition-v0/png/ (git-ignored) so a person can look at them.
//
//   node scripts/recognition-benchmark.mjs run [--recogniser ps1] [--split all|dev|holdout]
//     Scores a recogniser and writes benchmark/reports/recognition-<recogniser>-<date>.json and
//     .md. Each image runs in a worker thread; one that passes 30 s is stopped and scored as a
//     failure. An image that cannot be drawn, a label that fails the schema, or a recogniser that
//     throws is reported per image and the run carries on.
//
// Run with `pnpm --filter @tatva/design bench:recognition` (builds first). Not part of pnpm check.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const bench = await import(join(here, '..', 'dist', 'plan', 'recognition-bench', 'index.js'));

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Greyscale PNG writer, after packages/ai/src/png.ts (dependency-free, node:zlib).
function crcTable() {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
}
const CRC = crcTable();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function greyPng(img) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const raw = Buffer.alloc((img.width + 1) * img.height);
  for (let y = 0; y < img.height; y++)
    raw.set(img.data.subarray(y * img.width, (y + 1) * img.width), y * (img.width + 1) + 1);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const root = join(here, '..', 'benchmark');
const setDir = join(root, bench.RECOGNITION_SET);
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const cmd = process.argv[2] ?? 'run';
  if (cmd === 'generate') return generate(process.argv.includes('--png'));
  if (cmd === 'run') return run(arg('recogniser', 'ps1'), arg('split', 'all'));
  console.error(`Unknown command ${cmd}: use generate or run`);
  process.exitCode = 1;
}

function generate(png) {
  const layouts = bench.buildBenchLayouts();
  mkdirSync(join(setDir, 'layouts'), { recursive: true });
  mkdirSync(join(setDir, 'labels'), { recursive: true });
  if (png) mkdirSync(join(setDir, 'png'), { recursive: true });
  for (const l of layouts) writeFileSync(join(setDir, 'layouts', `${l.id}.json`), json(l));
  const byId = new Map(layouts.map((l) => [l.id, l]));
  const rows = [];
  for (const spec of bench.benchImageSpecs(layouts.map((l) => l.id))) {
    const r = bench.renderBenchImage(byId.get(spec.layout), spec.profile, spec.seed);
    const label = bench.benchLabel(spec, r, sha256(r.image.data));
    const parsed = bench.parseRecognitionLabel(label);
    if (!parsed.ok) throw new Error(`${spec.id}: ${parsed.errors.join('; ')}`);
    writeFileSync(join(setDir, 'labels', `${spec.id}.json`), json(label));
    if (png) writeFileSync(join(setDir, 'png', `${spec.id}.png`), greyPng(r.image));
    rows.push({
      id: spec.id,
      file: label.image.file,
      label: `labels/${spec.id}.json`,
      width: label.image.width,
      height: label.image.height,
      sha256: label.image.sha256,
      hash_of: label.image.hash_of,
      split: spec.split,
      tags: label.tags,
      draw: { layout: `layouts/${spec.layout}.json`, profile: spec.profile, seed: spec.seed },
      licence: label.licence,
    });
  }
  const manifest = {
    set: bench.RECOGNITION_SET,
    label_version: bench.RECOGNITION_LABEL_VERSION,
    note: 'Every row is a Tatva-drawn synthetic image drawn from its layout, profile and seed by packages/design/src/plan/recognition-bench/render.ts. No member upload, web image, listing image or dataset image. Real images: 0 (target 20; see README).',
    counts: {
      images: rows.length,
      dev: rows.filter((r) => r.split === 'dev').length,
      holdout: rows.filter((r) => r.split === 'holdout').length,
      real: 0,
      synthetic: rows.length,
    },
    images: rows,
  };
  writeFileSync(join(setDir, 'MANIFEST.json'), json(manifest));
  console.log(
    `Wrote ${bench.RECOGNITION_SET}: ${layouts.length} layouts, ${rows.length} images (${manifest.counts.dev} dev, ${manifest.counts.holdout} holdout)${png ? ', PNGs in png/' : ''}`,
  );
}

function makeWorker() {
  return new Worker(fileURLToPath(import.meta.url));
}

function runOne(state, recogniser, img, timeoutMs) {
  return new Promise((resolve) => {
    const w = state.worker;
    const timer = setTimeout(() => {
      w.removeAllListeners('message');
      void w.terminate();
      state.worker = makeWorker();
      resolve({ ok: false, error: `stopped after ${timeoutMs / 1000} s` });
    }, timeoutMs);
    w.once('message', (m) => {
      clearTimeout(timer);
      resolve(m);
    });
    const copy = new Uint8Array(img.data);
    w.postMessage({ recogniser, width: img.width, height: img.height, data: copy.buffer }, [
      copy.buffer,
    ]);
  });
}

async function run(recogniserName, split) {
  const recogniser = bench.RECOGNISERS[recogniserName];
  if (!recogniser) {
    console.error(
      `Unknown recogniser ${recogniserName}: ${Object.keys(bench.RECOGNISERS).join(', ')}`,
    );
    process.exitCode = 1;
    return;
  }
  const manifest = JSON.parse(readFileSync(join(setDir, 'MANIFEST.json'), 'utf8'));
  const rows = manifest.images.filter((r) => split === 'all' || r.split === split);
  const state = { worker: makeWorker() };
  const scores = [];
  const problems = [];
  for (const row of rows) {
    let label;
    try {
      const parsed = bench.parseRecognitionLabel(
        JSON.parse(readFileSync(join(setDir, row.label), 'utf8')),
      );
      if (!parsed.ok)
        throw new Error(`label fails the schema: ${parsed.errors.slice(0, 3).join('; ')}`);
      label = parsed.value;
    } catch (e) {
      problems.push({ id: row.id, problem: String(e.message ?? e) });
      continue;
    }
    let img;
    try {
      const layout = JSON.parse(readFileSync(join(setDir, row.draw.layout), 'utf8'));
      img = bench.renderBenchImage(layout, row.draw.profile, row.draw.seed).image;
      if (sha256(img.data) !== row.sha256) throw new Error('drawn image does not match its hash');
    } catch (e) {
      problems.push({ id: row.id, problem: `image could not be drawn: ${String(e.message ?? e)}` });
      continue;
    }
    const res = await runOne(state, recogniserName, img, 30_000);
    if (!res.ok) problems.push({ id: row.id, problem: `recogniser failed: ${res.error}` });
    scores.push(
      bench.scoreImage(
        label,
        row.split,
        res.ok ? res.prediction : null,
        res.ok ? res.runtime_ms : null,
        res.ok ? null : res.error,
      ),
    );
  }
  await state.worker.terminate();
  const runDate = process.env.BENCHMARK_RUN_DATE ?? new Date().toISOString().slice(0, 10);
  const report = bench.buildReport(
    {
      set: bench.RECOGNITION_SET,
      recogniser: recogniser.name,
      description: recogniser.description,
      run_date: runDate,
      machine: `${process.platform} ${process.arch}, ${cpus()[0]?.model ?? 'unknown CPU'}, Node ${process.version}`,
    },
    scores,
    problems,
  );
  const reports = join(root, 'reports');
  mkdirSync(reports, { recursive: true });
  const base = `recognition-${recogniser.name}-${runDate}`;
  writeFileSync(join(reports, `${base}.json`), json(report));
  writeFileSync(join(reports, `${base}.md`), bench.recognitionMarkdown(report));
  console.log(`Wrote reports/${base}: ${scores.length} images scored, ${problems.length} problems`);
}

if (!isMainThread) {
  parentPort.on('message', ({ recogniser, width, height, data }) => {
    try {
      const r = bench.RECOGNISERS[recogniser];
      const t0 = performance.now();
      const prediction = r.run({ width, height, data: new Uint8Array(data) });
      parentPort.postMessage({ ok: true, prediction, runtime_ms: performance.now() - t0 });
    } catch (e) {
      parentPort.postMessage({ ok: false, error: String(e?.message ?? e) });
    }
  });
} else {
  await main();
}
