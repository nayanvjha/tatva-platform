// MB-4 Ideas load (prompt 05 MB-4-T14): concurrent clients for N seconds against a LOCAL API on the
// 10,000-profile seed plus seed-10k-images.sql. Mix: 50% page 1, 20% page 5 (cursor chain), 20% a room
// filter, 10% detail. p50, p95, p99 per kind and bytes per page. Local only.
// Run: node infra/load/ideas-run.mjs [baseUrl] [seconds] [clients] [--members N]
// TC14.1: with --members N (run from the repository root with the API's environment, members.mjs) half
// the requests are signed in, so blocks and "Not for me" apply; their kinds end in `_member`, and 5%
// of member requests add a hide POST and DELETE pair.
import {
  auth,
  maybeHidePair,
  membersArg,
  positional,
  recorder,
  signInMembers,
  viewerPicker,
} from './members.mjs';

const ARGS = positional();
const BASE = ARGS[0] ?? 'http://127.0.0.1:4010/api/v1';
const SECONDS = Number(ARGS[1] ?? 60);
const CLIENTS = Number(ARGS[2] ?? 20);
const members = membersArg() > 0 ? await signInMembers(membersArg()) : [];
const viewer = viewerPicker(members);
const hides = recorder(SECONDS);
const ROOMS = ['living', 'bedroom', 'kitchen', 'dining', 'bathroom', 'pooja', 'balcony'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

async function page5Cursor() {
  let cursor = null;
  for (let i = 0; i < 4; i += 1) {
    const body = await (
      await fetch(`${BASE}/ideas${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)
    ).json();
    cursor = body.next_cursor;
  }
  return cursor;
}

const first = await (await fetch(`${BASE}/ideas`)).json();
const ids = first.data.map((i) => i.id);
const cursor5 = await page5Cursor();
const tileBytes = first.data.length; // sizes come from the saved SQL; JSON size measured below
const jsonBytes = new TextEncoder().encode(JSON.stringify(first)).length;

const times = { page1: [], page5: [], room: [], detail: [] };
const errors = { page1: 0, page5: 0, room: 0, detail: 0 };
const end = Date.now() + SECONDS * 1000;

async function client() {
  while (Date.now() < end) {
    const r = Math.random();
    const base = r < 0.5 ? 'page1' : r < 0.7 ? 'page5' : r < 0.9 ? 'room' : 'detail';
    const member = viewer();
    const kind = member ? `${base}_member` : base;
    times[kind] ??= [];
    errors[kind] ??= 0;
    const url =
      base === 'page1'
        ? `${BASE}/ideas`
        : base === 'page5'
          ? `${BASE}/ideas?cursor=${encodeURIComponent(cursor5)}`
          : base === 'room'
            ? `${BASE}/ideas?room=${pick(ROOMS)}`
            : `${BASE}/ideas/${pick(ids)}`;
    const t0 = performance.now();
    const res = await fetch(url, { headers: auth(member) });
    await res.arrayBuffer();
    const ms = performance.now() - t0;
    if (res.status !== 200) errors[kind] += 1;
    else times[kind].push(ms);
    await maybeHidePair(hides, BASE, member, `ideas/${pick(ids)}`);
  }
}

await Promise.all(Array.from({ length: CLIENTS }, client));
const q = (a, p) => {
  if (a.length === 0) return null;
  const s = [...a].sort((x, y) => x - y);
  return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]);
};
const out = {
  clients: CLIENTS,
  seconds: SECONDS,
  page_json_bytes: jsonBytes,
  tiles_on_page: tileBytes,
  members: members.length,
  hides: hides.summary().kinds,
};
out.requests_per_second = Math.round(
  Object.keys(times).reduce((n, k) => n + times[k].length + errors[k], 0) / SECONDS,
);
for (const k of Object.keys(times)) {
  out[k] = {
    n: times[k].length,
    p50: q(times[k], 0.5),
    p95: q(times[k], 0.95),
    p99: q(times[k], 0.99),
    errors: errors[k],
  };
}
console.log(JSON.stringify(out, null, 2));
