#!/usr/bin/env node
// G-04 task 8: product captures for the public website.
//
// Takes Playwright screenshots of real staging screens (signed in as a staff TEST account with
// real data) at set widths, uploads each through the existing staff content library routes as a
// Tatva-owned image (source channel `tatva_editorial`, licence `tatva-assignment`, credit
// "Product capture, {date}"), and writes the file ids to
// apps/web/src/content/site/captures.json, which the site reads. Run by hand once per release.
//
// It NEVER runs against production: it refuses any host that is not a staging or local host, and
// it fails if a phone number pattern appears in the captured page (no member data in view).
//
// Usage (the operator supplies everything; nothing is stored):
//   CAPTURE_BASE=https://edge-staging-32ac.up.railway.app \
//   CAPTURE_MEMBER_COOKIE='__Host-tatva_member=...' \
//   CAPTURE_STAFF_COOKIE='...' CAPTURE_STAFF_CSRF='...' \
//   node scripts/site/capture.mjs [--dry-run]
//
// --dry-run takes the screenshots into scripts/site/out/ and uploads nothing.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MANIFEST = path.join(ROOT, 'apps/web/src/content/site/captures.json');
const OUT = path.join(ROOT, 'scripts/site/out');
const WIDTH = 1280;
const HEIGHT = 800;

/** Which screen stands for which module. Paths are on the public host. */
export const SHOTS = [
  {
    module: 'ideas',
    path: '/ideas',
    alt: 'The Ideas page in Tatva, showing rooms by verified professionals',
  },
  {
    module: 'products',
    path: '/products',
    alt: 'The Products page in Tatva, showing furniture and finishes',
  },
  {
    module: 'studio',
    path: '/studio/ai/workspace',
    alt: 'The Studio workspace in Tatva with a room photo',
  },
  {
    module: 'plan',
    path: '/studio/plan',
    alt: 'Plan Studio in Tatva with a house plan and its checks',
  },
  {
    module: 'professionals',
    path: '/professionals',
    alt: 'The list of verified professionals in Tatva',
  },
];

/** Hosts the script may capture: staging or local only. */
export function allowedBase(base) {
  let u;
  try {
    u = new URL(base);
  } catch {
    return false;
  }
  const h = u.hostname;
  if (h === 'localhost' || h === '127.0.0.1' || h.endsWith('.localhost') || h.endsWith('.test'))
    return true;
  return /(^|[.-])staging([.-]|$)/.test(h);
}

/** An Indian mobile number pattern (10 digits from 6 to 9, optional +91): member data in view. */
export const PHONE_PATTERN = /(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
export function sourceLine(d = new Date()) {
  const ist = new Date(d.getTime() + 330 * 60_000);
  return `Product capture, ${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()}`;
}

async function staff(base, method, p, body) {
  const res = await fetch(`${base}/api/v1/admin/studio/library${p}`, {
    method,
    headers: {
      'content-type': 'application/json',
      cookie: process.env.CAPTURE_STAFF_COOKIE ?? '',
      'x-tatva-csrf': process.env.CAPTURE_STAFF_CSRF ?? '',
      origin: base,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function upload(base, png, shot, source, ids) {
  const asset = await staff(base, 'POST', '/assets', {
    status: 'licensed',
    source_id: ids.source,
    licence_id: ids.licence,
    content_kind: 'editorial',
    title: `Tatva ${shot.module} screen`,
    summary: shot.alt,
    original_creator: 'Tatva Environment',
  });
  const sha256 = createHash('sha256').update(png).digest('hex');
  const opened = await staff(base, 'POST', `/assets/${asset.id}/upload`, {
    mime: 'image/png',
    size_bytes: png.length,
    sha256,
  });
  const form = new FormData();
  for (const [k, v] of Object.entries(opened.upload.fields)) form.append(k, v);
  form.append('file', new Blob([png], { type: 'image/png' }), `${shot.module}.png`);
  const put = await fetch(opened.upload.url, { method: 'POST', body: form });
  if (!put.ok) throw new Error(`upload ${shot.module}: ${put.status}`);
  await staff(base, 'POST', `/assets/${asset.id}/upload/complete`, {});
  return {
    module: shot.module,
    file_id: opened.file_id,
    alt: shot.alt,
    source,
    width: WIDTH,
    height: HEIGHT,
  };
}

async function main() {
  const base = (process.env.CAPTURE_BASE ?? '').replace(/\/+$/, '');
  const dry = process.argv.includes('--dry-run');
  if (!allowedBase(base)) {
    console.error(
      `Refusing to capture ${base || '(no CAPTURE_BASE)'}: staging or local hosts only, never production.`,
    );
    process.exit(2);
  }
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT } });
  const member = process.env.CAPTURE_MEMBER_COOKIE;
  if (member) {
    const [name, ...rest] = member.split('=');
    await context.addCookies([{ name, value: rest.join('='), url: base }]);
  }
  const source = sourceLine();
  const ids = dry
    ? null
    : {
        source: (
          await staff(base, 'POST', '/sources', {
            channel: 'tatva_editorial',
            name: `Tatva product captures ${source.slice(17)}`,
          })
        ).id,
        licence: null,
      };
  if (ids) {
    const review = new Date(Date.now() + 365 * 86_400_000).toISOString();
    ids.licence = (
      await staff(base, 'POST', '/licences', {
        source_id: ids.source,
        licence_type: 'tatva-assignment',
        rights_holder: 'Tatva Environment',
        allowed_commercial: true,
        allowed_edit: false,
        attribution_required: true,
        attribution_text: source,
        review_due_at: review,
      })
    ).id;
  }
  await mkdir(OUT, { recursive: true });
  const captures = [];
  for (const shot of SHOTS) {
    const page = await context.newPage();
    await page.goto(`${base}${shot.path}`, { waitUntil: 'networkidle' });
    const text = await page.evaluate(() => document.body.innerText);
    if (PHONE_PATTERN.test(text)) {
      console.error(
        `Stopped: a phone number pattern is visible on ${shot.path}. Use a test account with no member data in view.`,
      );
      await browser.close();
      process.exit(3);
    }
    const png = await page.screenshot({ type: 'png' });
    await writeFile(path.join(OUT, `${shot.module}.png`), png);
    if (!dry) captures.push(await upload(base, png, shot, source, ids));
    await page.close();
  }
  await browser.close();
  if (dry) {
    console.log(`Dry run: ${SHOTS.length} screenshots in ${OUT}; nothing uploaded.`);
    return;
  }
  const old = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const kept = old.captures.filter((c) => !captures.some((n) => n.module === c.module));
  await writeFile(MANIFEST, `${JSON.stringify({ captures: [...kept, ...captures] }, null, 2)}\n`);
  console.log(`Stored ${captures.length} captures (${source}); manifest updated.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
