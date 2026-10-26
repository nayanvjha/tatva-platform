// MB-5 search and related load (prompt 06 MB-5-T16): concurrent clients for N seconds against a LOCAL
// API on the 10,000-profile seed plus seed-10k-images.sql and seed-10k-search.sql. Mix: 30% chip-only
// search, 30% text search, 20% mixed search, 20% related. p50, p95, p99 per kind. Local only.
// Run: node infra/load/ideas-search-run.mjs [baseUrl] [seconds] [clients]
const BASE = process.argv[2] ?? 'http://127.0.0.1:4010/api/v1';
const SECONDS = Number(process.argv[3] ?? 60);
const CLIENTS = Number(process.argv[4] ?? 20);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const CHIP = [
  'kitchen japandi',
  'living room',
  'pooja room',
  'bedroom minimal',
  'dlf phase 3 kitchen',
  'mandir',
];
const TEXT = [
  'marble storage',
  'warm wooden',
  'compact cosy',
  'teak brass',
  'bright open',
  'olive grey',
];
const MIXED = [
  'bedroom warm wooden',
  'kitchen marble',
  'living room oak',
  'study compact',
  'dining teak',
];

const first = await (await fetch(`${BASE}/ideas`)).json();
const ids = first.data.map((i) => i.id);
const times = { chip: [], text: [], mixed: [], related: [] };
const errors = { chip: 0, text: 0, mixed: 0, related: 0 };
const end = Date.now() + SECONDS * 1000;

async function client() {
  while (Date.now() < end) {
    const r = Math.random();
    const kind = r < 0.3 ? 'chip' : r < 0.6 ? 'text' : r < 0.8 ? 'mixed' : 'related';
    const t0 = performance.now();
    const res =
      kind === 'related'
        ? await fetch(`${BASE}/ideas/${pick(ids)}/related`)
        : await fetch(`${BASE}/ideas/search`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              q: pick(kind === 'chip' ? CHIP : kind === 'text' ? TEXT : MIXED),
            }),
          });
    await res.arrayBuffer();
    const ms = performance.now() - t0;
    if (res.status !== 200) errors[kind] += 1;
    else times[kind].push(ms);
  }
}

await Promise.all(Array.from({ length: CLIENTS }, client));
const q = (a, p) => {
  if (a.length === 0) return null;
  const s = [...a].sort((x, y) => x - y);
  return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]);
};
const out = { clients: CLIENTS, seconds: SECONDS };
for (const k of Object.keys(times)) {
  out[k] = {
    n: times[k].length,
    errors: errors[k],
    p50: q(times[k], 0.5),
    p95: q(times[k], 0.95),
    p99: q(times[k], 0.99),
  };
}
console.log(JSON.stringify(out));
