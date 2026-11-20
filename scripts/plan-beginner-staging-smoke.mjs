#!/usr/bin/env node
// BF-180: smoke test of the beginner Plan Studio on STAGING ONLY. It reads four addresses and prints
// one line per step: PASS, FAIL or SKIP, the step name, the HTTP status and a short reason. It never
// prints a cookie, a key, a token or any header value, and it refuses every host but staging.
//
// Usage (from tatva-platform):
//   node scripts/plan-beginner-staging-smoke.mjs --host edge-staging-32ac.up.railway.app
//   node scripts/plan-beginner-staging-smoke.mjs --host localhost:3000 --allow-local   (tests only)
//
// Exits 1 on any FAIL. Writes nothing anywhere.
import { fileURLToPath } from 'node:url';

export const STAGING_HOST = 'edge-staging-32ac.up.railway.app';
export const HOME_HEADING = 'What would you like to build?';
const LOCAL = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

export class UsageError extends Error {}

/** The base URL for a host, or a UsageError: only staging, or localhost with `allowLocal`. */
export function baseUrl(host, { allowLocal = false } = {}) {
  const h = String(host ?? '')
    .trim()
    .toLowerCase();
  if (!h) throw new UsageError('Pass --host with the staging host.');
  if (h.includes('production')) throw new UsageError('Production is never allowed.');
  if (h === STAGING_HOST) return `https://${h}`;
  if (allowLocal && LOCAL.test(h)) return `http://${h}`;
  throw new UsageError(`Only ${STAGING_HOST} is allowed.`);
}

export function parseArgs(argv) {
  let host;
  let allowLocal = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--host') host = argv[(i += 1)];
    else if (argv[i] === '--allow-local') allowLocal = true;
    else throw new UsageError(`Unknown argument ${argv[i]}.`);
  }
  return { host, allowLocal };
}

function line(result, name, status, reason) {
  return `${result} ${name} ${status ?? '-'} ${reason}`;
}

/** Runs the steps with the given fetch. Returns `{ lines, ok }`; never includes a header value. */
export async function runSmoke(base, fetchImpl = fetch) {
  const lines = [];
  let ok = true;
  const step = (result, name, status, reason) => {
    if (result === 'FAIL') ok = false;
    lines.push(line(result, name, status, reason));
  };
  const get = async (path) => {
    try {
      return await fetchImpl(`${base}${path}`, { redirect: 'manual' });
    } catch {
      return null;
    }
  };

  const health = await get('/healthz');
  if (!health) step('FAIL', 'healthz', null, 'no answer');
  else if (health.status === 200) step('PASS', 'healthz', 200, 'web is up');
  else step('FAIL', 'healthz', health.status, 'expected 200');

  const page = await get('/studio/plan');
  if (!page) {
    step('FAIL', 'studio-plan', null, 'no answer');
    step('FAIL', 'simple-switch', null, 'no page');
  } else {
    const robots = page.headers.get('x-robots-tag') ?? '';
    const csp = page.headers.get('content-security-policy') ?? '';
    if (page.status !== 200) step('FAIL', 'studio-plan', page.status, 'expected 200');
    else if (robots !== 'noindex, nofollow')
      step('FAIL', 'studio-plan', 200, 'X-Robots-Tag is not "noindex, nofollow"');
    else if (!/'nonce-[A-Za-z0-9+/=_-]+'/.test(csp))
      step('FAIL', 'studio-plan', 200, 'no CSP with a nonce');
    else step('PASS', 'studio-plan', 200, 'noindex, nofollow and a CSP nonce');
    const html = page.status === 200 ? await page.text() : '';
    // The home heading (HOME_HEADING) is drawn in the browser, so the server's page carries only
    // the switch in its page data; the browser journey proves the heading itself (D-BF-1803).
    if (/\\?"simple\\?":true/.test(html))
      step('PASS', 'simple-switch', page.status, 'PLAN_STUDIO_SIMPLE is on in the page data');
    else
      step('FAIL', 'simple-switch', page.status, 'PLAN_STUDIO_SIMPLE is not on in the page data');
    if (/\bAI (estimate|suggestion|generated)\b/.test(html))
      step('FAIL', 'honesty', page.status, 'a model label is on the home page');
    else step('PASS', 'honesty', page.status, 'no model label on the home page');
  }

  const status = await get('/api/v1/plans/status');
  if (!status) step('FAIL', 'plans-status', null, 'no answer');
  else if (status.status !== 200) step('FAIL', 'plans-status', status.status, 'expected 200');
  else {
    let body = null;
    try {
      body = await status.json();
    } catch {
      body = null;
    }
    if (body && typeof body.enabled === 'boolean' && Object.keys(body).length === 1)
      step('PASS', 'plans-status', 200, `enabled ${body.enabled}`);
    else step('FAIL', 'plans-status', 200, 'not { enabled: boolean }');
  }
  return { lines, ok };
}

async function main() {
  try {
    const { host, allowLocal } = parseArgs(process.argv.slice(2));
    const base = baseUrl(host, { allowLocal });
    const { lines, ok } = await runSmoke(base);
    for (const l of lines) console.log(l);
    process.exit(ok ? 0 : 1);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exit(2);
    }
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
