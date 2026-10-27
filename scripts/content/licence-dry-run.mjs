#!/usr/bin/env node
// licence-dry-run (MB-6-T14, OD-01 option B): asks Pixabay or Openverse what a licensed
// Inspiration layer WOULD contain, without loading any of it. For each result it checks the
// licence against Tatva's controlled list and whether every required rights field can be filled,
// then writes a CSV report. It downloads no image bytes, writes nothing to Tatva storage or the
// database, and refuses to run against production. Design: docs/content/licensed-ingestion.md.
//
// Usage (from tatva-platform, staging or local credentials only):
//   PIXABAY_API_KEY=... node scripts/content/licence-dry-run.mjs --source pixabay \
//     --queries "living room,kitchen,indian home" --cap 20 --out /tmp/pixabay-dry-run.csv
//   OPENVERSE_TOKEN=... node scripts/content/licence-dry-run.mjs --source openverse \
//     --queries "living room,kitchen" --cap 20 --out /tmp/openverse-dry-run.csv
//
// Without the key for the chosen source it prints SKIPPED and exits 0, so the phase record can
// show the gate (AC-8) without a failure.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const BANNER =
  'Licence dry run. This script loads nothing: no image bytes are downloaded and nothing is ' +
  'written to Tatva storage or the database.';

/** The controlled licence list (21/07 section 9.1, contracts `LicenceId`). */
export const LICENCES = [
  'pixabay',
  'pexels',
  'unsplash',
  'cc-by-4.0',
  'cc-by-sa-4.0',
  'cc0',
  'pdm',
  'tatva-commission',
  'tatva-assignment',
];

/** Rights fields a licensed file must carry before it can be public (core `RIGHTS_REQUIRED`). */
export const REQUIRED = [
  'licence_id',
  'source_url',
  'source_id',
  'author',
  'attribution_text',
  'pulled_at',
  'review_due_at',
];

/** Per-source API facts from 21/07 section 3. `minIntervalMs` keeps under the rate limit. */
export const SOURCES = {
  pixabay: {
    base: 'https://pixabay.com/api/',
    keyEnv: 'PIXABAY_API_KEY',
    // 100 requests per 60 seconds; one every 600 ms stays under it with margin for retries.
    minIntervalMs: 600,
    maxPerPage: 200,
  },
  openverse: {
    base: 'https://api.openverse.org/v1/images/',
    keyEnv: 'OPENVERSE_TOKEN',
    // Numeric limits are not published; one request a second is the polite default.
    minIntervalMs: 1000,
    maxPerPage: 20,
  },
};

const OPENVERSE_LICENCE = {
  'by@4.0': 'cc-by-4.0',
  'by-sa@4.0': 'cc-by-sa-4.0',
  'cc0@1.0': 'cc0',
  'pdm@1.0': 'pdm',
};

/**
 * The licence check. Pixabay content is under the Pixabay Content License. Openverse results
 * must map to a commercial CC licence on the list; NC and ND never pass, and other versions
 * (CC BY 2.0, 3.0) are outside the list until counsel adds them.
 */
export function validateLicence(source, item) {
  if (source === 'pixabay') return { ok: true, licence_id: 'pixabay' };
  if (source !== 'openverse') return { ok: false, reason: 'unknown_source' };
  const lic = String(item.license ?? '').toLowerCase();
  if (!lic) return { ok: false, reason: 'licence_missing' };
  if (lic.includes('nc') || lic.includes('nd'))
    return { ok: false, reason: 'licence_not_commercial' };
  const id = OPENVERSE_LICENCE[`${lic}@${item.license_version ?? ''}`];
  if (!id) return { ok: false, reason: 'licence_not_in_list' };
  return { ok: true, licence_id: id };
}

/** The rights record this item would get; only fields the API actually provides are filled. */
export function rightsFor(source, item, licenceId, now = new Date()) {
  const pulled = now.toISOString();
  const review = new Date(now.getTime() + 365 * 86_400_000).toISOString();
  if (source === 'pixabay') {
    return {
      licence_id: licenceId,
      source_url: item.pageURL || undefined,
      source_id: item.id === undefined ? undefined : String(item.id),
      author: item.user || undefined,
      author_url:
        item.user && item.user_id
          ? `https://pixabay.com/users/${item.user}-${item.user_id}/`
          : undefined,
      attribution_text: 'Image from Pixabay',
      pulled_at: pulled,
      review_due_at: review,
    };
  }
  return {
    licence_id: licenceId,
    source_url: item.foreign_landing_url || undefined,
    source_id: item.id ? String(item.id) : undefined,
    author: item.creator || undefined,
    author_url: item.creator_url || undefined,
    attribution_text: item.attribution || undefined,
    pulled_at: pulled,
    review_due_at: review,
  };
}

export const missingRights = (rights) => REQUIRED.filter((f) => !rights[f]);

/** The search URL. Only this URL is ever fetched; image URLs in results are never touched. */
export function searchUrl(source, query, page, perPage, key) {
  const s = SOURCES[source];
  const u = new URL(s.base);
  if (source === 'pixabay') {
    u.searchParams.set('key', key);
    u.searchParams.set('q', query);
    u.searchParams.set('image_type', 'photo');
    u.searchParams.set('safesearch', 'true');
  } else {
    u.searchParams.set('q', query);
    u.searchParams.set('license_type', 'commercial');
  }
  u.searchParams.set(source === 'pixabay' ? 'per_page' : 'page_size', String(perPage));
  u.searchParams.set('page', String(page));
  return u.toString();
}

const resultsOf = (source, body) => (source === 'pixabay' ? body?.hits : body?.results) ?? [];

/** Refuses production by any of the environment names the platform uses. */
export function isProduction(env) {
  return [
    env.APP_ENV,
    env.RAILWAY_ENVIRONMENT_NAME,
    env.NODE_ENV === 'production' ? 'production' : '',
  ]
    .map((v) => String(v ?? '').toLowerCase())
    .includes('production');
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_HEADER = [
  'source',
  'source_id',
  'page_url',
  'licence',
  'author',
  'attribution',
  'result',
  'reason',
];

export function toCsv(rows) {
  return [CSV_HEADER, ...rows.map((r) => CSV_HEADER.map((h) => r[h]))]
    .map((line) => line.map(csvCell).join(','))
    .join('\n');
}

/**
 * The dry run. `fetch` and `sleep` are injectable so the test can prove that only search URLs
 * are requested. Returns the report rows and a summary of counts.
 */
export async function run({
  source,
  queries,
  cap,
  env = process.env,
  fetch: get = globalThis.fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => new Date(),
  log = () => undefined,
}) {
  if (!SOURCES[source]) throw new Error(`Unknown source "${source}". Use pixabay or openverse.`);
  if (isProduction(env)) throw new Error('Refusing to run against production.');
  const s = SOURCES[source];
  const key = env[s.keyEnv];
  if (!key) return { skipped: `no ${s.keyEnv} in the environment`, rows: [], summary: null };

  const rows = [];
  const seen = new Set();
  let requests = 0;
  let last = 0;
  for (const query of queries) {
    let page = 1;
    while (rows.length < cap) {
      const wait = last + s.minIntervalMs - now().getTime();
      if (requests > 0 && wait > 0) await sleep(wait);
      const perPage = Math.min(s.maxPerPage, Math.max(3, cap - rows.length));
      const url = searchUrl(source, query, page, perPage, key);
      const headers = source === 'openverse' ? { authorization: `Bearer ${key}` } : {};
      last = now().getTime();
      requests += 1;
      const res = await get(url, { headers });
      if (!res.ok) throw new Error(`${source} answered ${res.status} for "${query}"`);
      const items = resultsOf(source, await res.json());
      if (items.length === 0) break;
      const before = rows.length;
      for (const item of items) {
        if (rows.length >= cap) break;
        const sid = String(item.id ?? '');
        if (seen.has(sid)) continue;
        seen.add(sid);
        const lic = validateLicence(source, item);
        const rights = lic.ok ? rightsFor(source, item, lic.licence_id, now()) : {};
        const missing = lic.ok ? missingRights(rights) : [];
        rows.push({
          source,
          source_id: sid,
          page_url: source === 'pixabay' ? item.pageURL : item.foreign_landing_url,
          licence: lic.ok ? lic.licence_id : (item.license ?? ''),
          author: source === 'pixabay' ? item.user : item.creator,
          attribution: rights.attribution_text ?? '',
          result: lic.ok && missing.length === 0 ? 'pass' : 'fail',
          reason: !lic.ok ? lic.reason : missing.length ? `missing:${missing.join('|')}` : '',
        });
      }
      log(`${query}: page ${page}, ${rows.length} of ${cap}`);
      // A page with nothing new means the source is repeating itself; move to the next query.
      if (rows.length === before) break;
      page += 1;
    }
    if (rows.length >= cap) break;
  }
  const summary = {
    source,
    requests,
    items: rows.length,
    pass: rows.filter((r) => r.result === 'pass').length,
    fail: rows.filter((r) => r.result === 'fail').length,
    image_fetches: 0,
  };
  return { rows, summary };
}

function args(argv) {
  const out = { cap: 20 };
  for (let i = 0; i < argv.length; i += 2) {
    const [k, v] = [argv[i], argv[i + 1]];
    if (k === '--source') out.source = v;
    else if (k === '--queries')
      out.queries = v
        .split(',')
        .map((q) => q.trim())
        .filter(Boolean);
    else if (k === '--cap') out.cap = Math.max(1, Math.min(500, Number(v) || 20));
    else if (k === '--out') out.out = v;
    else throw new Error(`Unknown option ${k}`);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(BANNER);
  try {
    const opts = args(process.argv.slice(2));
    if (!opts.source || !opts.queries?.length) {
      throw new Error('Pass --source pixabay|openverse and --queries "a,b,c".');
    }
    const result = await run({ ...opts, log: (m) => console.log(m) });
    if (result.skipped) {
      console.log(`SKIPPED: ${result.skipped}. Nothing was requested.`);
    } else {
      const out = opts.out ?? `licence-dry-run-${opts.source}.csv`;
      writeFileSync(out, `${toCsv(result.rows)}\n`);
      console.log(JSON.stringify(result.summary));
      console.log(`CSV written to ${out}`);
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
