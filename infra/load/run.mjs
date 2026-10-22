// The same mix as discovery.js without k6 (P8.5-02): 20 concurrent clients for 60 seconds, 60%
// structured lists and 40% text searches, p50, p95 and p99 per kind. Local only.
// Run: node infra/load/run.mjs [baseUrl] [seconds] [clients]
const BASE = process.argv[2] ?? 'http://127.0.0.1:4010/api/v1';
const SECONDS = Number(process.argv[3] ?? 60);
const CLIENTS = Number(process.argv[4] ?? 20);
const TERMS = [
  'carpenter',
  'kitchen',
  'rao design',
  'modular',
  'sharma',
  'wardrobe',
  'sector 56',
  'interiors',
];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const cats = (await (await fetch(`${BASE}/taxonomy/categories?listed=true`)).json()).data.map(
  (c) => c.id,
);
const locs = (await (await fetch(`${BASE}/locations`)).json()).data.map((l) => l.id);
const times = { list: [], search: [] };
const errors = { list: 0, search: 0 };
const end = Date.now() + SECONDS * 1000;

async function client() {
  while (Date.now() < end) {
    const list = Math.random() < 0.6;
    const t0 = performance.now();
    let res;
    if (list) {
      const q = [];
      if (Math.random() < 0.6) q.push(`category=${pick(cats)}`);
      if (Math.random() < 0.6) q.push(`locality=${pick(locs)}`);
      if (Math.random() < 0.2) q.push('years_min=5');
      res = await fetch(`${BASE}/professionals${q.length ? `?${q.join('&')}` : ''}`);
    } else {
      const body = { q: pick(TERMS) };
      if (Math.random() < 0.3) body.locality = [pick(locs)];
      res = await fetch(`${BASE}/professionals/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    }
    await res.arrayBuffer();
    const kind = list ? 'list' : 'search';
    if (res.status !== 200) errors[kind] += 1;
    else times[kind].push(performance.now() - t0);
  }
}

await Promise.all(Array.from({ length: CLIENTS }, client));
const pct = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0);
};
for (const kind of ['list', 'search'])
  process.stdout.write(
    `${kind}: ${times[kind].length} ok, ${errors[kind]} errors, p50 ${pct(times[kind], 50)} ms, p95 ${pct(times[kind], 95)} ms, p99 ${pct(times[kind], 99)} ms\n`,
  );
