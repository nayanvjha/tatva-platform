// P8.5-02 (DISCOVERY-017, PERF-02): list and search at 10,000 profiles. Local only, against an
// API on the throwaway database seeded by seed-10k.sql. Run: k6 run infra/load/discovery.js
// (BASE_URL defaults to http://127.0.0.1:4010/api/v1). The mix mirrors run.mjs.
import http from 'k6/http';
import { check } from 'k6';

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:4010/api/v1';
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

export const options = {
  vus: 20,
  duration: '60s',
  thresholds: {
    'http_req_duration{kind:list}': ['p(95)<500'],
    'http_req_duration{kind:search}': ['p(95)<500'],
  },
};

export function setup() {
  const cats = http
    .get(`${BASE}/taxonomy/categories?listed=true`)
    .json('data')
    .map((c) => c.id);
  const locs = http
    .get(`${BASE}/locations`)
    .json('data')
    .map((l) => l.id);
  return { cats, locs };
}

export default function (data) {
  const r = Math.random();
  if (r < 0.6) {
    const q = [];
    if (Math.random() < 0.6) q.push(`category=${pick(data.cats)}`);
    if (Math.random() < 0.6) q.push(`locality=${pick(data.locs)}`);
    if (Math.random() < 0.2) q.push('years_min=5');
    const res = http.get(`${BASE}/professionals${q.length ? `?${q.join('&')}` : ''}`, {
      tags: { kind: 'list' },
    });
    check(res, { 'list 200': (x) => x.status === 200 });
  } else {
    const body = { q: pick(TERMS) };
    if (Math.random() < 0.3) body.locality = [pick(data.locs)];
    const res = http.post(`${BASE}/professionals/search`, JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json' },
      tags: { kind: 'search' },
    });
    check(res, { 'search 200': (x) => x.status === 200 });
  }
}
