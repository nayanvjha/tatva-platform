// Design Studio Phase 1 load (TC-1, D-TC-06): concurrent guest clients for N seconds against a LOCAL
// API with the sample content and the Studio seed designs, `features.studio` on and the Studio
// buckets opened. Mix: 50% feed page 1, 20% page 2 (cursor), 20% a category filter, 10% design
// detail. p50, p95, p99 per kind and JSON bytes of page 1. Local only.
// Run: node infra/load/studio-run.mjs [baseUrl] [seconds] [clients]
const BASE = process.argv[2] ?? 'http://127.0.0.1:4010/api/v1';
const SECONDS = Number(process.argv[3] ?? 60);
const CLIENTS = Number(process.argv[4] ?? 20);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const status = await (await fetch(`${BASE}/studio/status`)).json();
if (!status.enabled) throw new Error('features.studio is off on this API');
const cats = (await (await fetch(`${BASE}/studio/categories`)).json()).data.map((c) => c.slug);
const first = await (await fetch(`${BASE}/studio/designs`)).json();
const ids = first.data.map((d) => d.id);
const cursor2 = first.next_cursor;
const jsonBytes = new TextEncoder().encode(JSON.stringify(first)).length;
if (ids.length === 0) throw new Error('no Studio designs: run the sample and Studio seed first');

const times = { page1: [], page2: [], category: [], detail: [] };
const errors = { page1: 0, page2: 0, category: 0, detail: 0 };
const end = Date.now() + SECONDS * 1000;

async function client() {
  while (Date.now() < end) {
    const r = Math.random();
    let kind = r < 0.5 ? 'page1' : r < 0.7 ? 'page2' : r < 0.9 ? 'category' : 'detail';
    if (kind === 'page2' && !cursor2) kind = 'page1';
    const url =
      kind === 'page1'
        ? `${BASE}/studio/designs`
        : kind === 'page2'
          ? `${BASE}/studio/designs?cursor=${encodeURIComponent(cursor2)}`
          : kind === 'category'
            ? `${BASE}/studio/designs?category=${pick(cats)}`
            : `${BASE}/studio/designs/${pick(ids)}`;
    const t0 = performance.now();
    try {
      const res = await fetch(url);
      await res.arrayBuffer();
      if (!res.ok) errors[kind] += 1;
      else times[kind].push(performance.now() - t0);
    } catch {
      errors[kind] += 1;
    }
  }
}

await Promise.all(Array.from({ length: CLIENTS }, client));
const q = (a, p) => {
  if (a.length === 0) return 0;
  const s = [...a].sort((x, y) => x - y);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};
const out = {
  clients: CLIENTS,
  seconds: SECONDS,
  designs_on_page1: ids.length,
  categories: cats.length,
  page1_json_bytes: jsonBytes,
};
for (const k of Object.keys(times)) {
  out[k] = {
    n: times[k].length,
    p50: q(times[k], 50),
    p95: q(times[k], 95),
    p99: q(times[k], 99),
    errors: errors[k],
  };
}
console.log(JSON.stringify(out, null, 2));
