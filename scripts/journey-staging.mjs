#!/usr/bin/env node
/**
 * G-27: the product journey over HTTPS on staging, run by the founder only (it writes test data).
 *
 *   JOURNEY_HOST=https://edge-staging-32ac.up.railway.app \
 *   JOURNEY_PHONE=+91XXXXXXXXXX JOURNEY_OTP=123456 node scripts/journey-staging.mjs
 *
 * The host comes from JOURNEY_HOST (no hard-coded host, TD-68). The phone number is a test number
 * and the code is read from the environment; neither, nor any token or signed link, is ever printed.
 * Each step prints PASS, FAIL or SKIP with the gate. The test project is archived at the end.
 * Steps: Discover, Save, Open, (Generate variation), Send to Canvas, Edit board, (Generate video), Export.
 */
import { randomUUID } from 'node:crypto';

const HOST = process.env.JOURNEY_HOST;
const PHONE = process.env.JOURNEY_PHONE;
const OTP = process.env.JOURNEY_OTP;
if (!HOST || !PHONE || !OTP) {
  console.error('Set JOURNEY_HOST, JOURNEY_PHONE and JOURNEY_OTP.');
  process.exit(2);
}
const api = `${HOST.replace(/\/$/, '')}/api/v1`;
let token = null;
const results = [];
const say = (step, outcome, note = '') => {
  results.push({ step, outcome });
  console.log(`${outcome.padEnd(4)} ${step}${note ? `: ${note}` : ''}`);
};
async function call(method, path, body, key) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'idempotency-key': key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}
async function step(name, fn) {
  try {
    const r = await fn();
    if (r === 'skip') return;
    say(name, 'PASS');
  } catch (e) {
    say(name, 'FAIL', e instanceof Error ? e.message.slice(0, 120) : 'error');
  }
}

let item = null;
let projectId = null;
let assetId = null;
let docId = null;
await step('Sign in', async () => {
  const r = await call('POST', '/auth/otp/verify', { phone: PHONE, code: OTP });
  if (r.status !== 200) throw new Error(`verify answered ${r.status}`);
  token = r.json.session.token;
});
await step('1 Discover', async () => {
  const list = await call('GET', '/collections');
  const slug = list.json?.data?.[0]?.slug;
  if (!slug) throw new Error('no live collection');
  const items = await call('GET', `/collections/${slug}/items`);
  item = items.json?.data?.[0]?.id;
  if (!item) throw new Error('collection has no items');
});
await step('2 Save', async () => {
  const p = await call('POST', '/home-projects', {
    name: `Journey ${new Date().toISOString().slice(0, 16)}`,
  });
  if (p.status !== 201) throw new Error(`project answered ${p.status}`);
  projectId = p.json.id;
  const s = await call(
    'POST',
    `/collections/items/${item}/save-to-project`,
    { project_id: projectId },
    randomUUID(),
  );
  if (s.status !== 200) throw new Error(`save answered ${s.status}`);
  assetId = s.json.asset_id;
});
await step('3 Open', async () => {
  const a = await call('GET', `/home-projects/${projectId}/assets`);
  if (!a.json?.data?.some((x) => x.id === assetId)) throw new Error('asset not listed');
});
await step('4 Generate variation', async () => {
  const s = await call('GET', '/ai/status');
  if (!s.json?.capabilities?.room_redesign?.enabled) {
    say('4 Generate variation', 'SKIP', 'not_set_up (image key D-EC-03)');
    return 'skip';
  }
  say(
    '4 Generate variation',
    'SKIP',
    'run it from Studio on the phone walk; this script does not spend',
  );
  return 'skip';
});
await step('5 Send to Canvas', async () => {
  const d = await call(
    'POST',
    '/canvas/documents',
    { title: 'Journey board', home_project_id: projectId },
    randomUUID(),
  );
  if (d.status !== 201) throw new Error(`canvas answered ${d.status} (features.canvas_web?)`);
  docId = d.json.id;
  const i = await call('POST', `/canvas/documents/${docId}/import`, {
    source: 'project_asset',
    asset_id: assetId,
    x: 40,
    y: 40,
  });
  if (i.status !== 201) throw new Error(`import answered ${i.status}`);
});
await step('6 Edit board', async () => {
  const full = await call('GET', `/canvas/documents/${docId}`);
  const el = full.json.elements.find((e) => e.type === 'image');
  const o = await call('POST', `/canvas/documents/${docId}/ops`, {
    base_version: full.json.document.version,
    ops: [{ op: 'update', id: el.id, fields: { x: 120 } }],
  });
  if (o.status !== 200) throw new Error(`ops answered ${o.status}`);
});
say('7 Generate video', 'SKIP', 'video skipped by the founder (G-18 to G-20)');
await step('8 Export', async () => {
  const e = await call('POST', `/canvas/documents/${docId}/exports`, {
    format: 'pdf',
    scope: { kind: 'board' },
  });
  if (e.status !== 202) throw new Error(`export answered ${e.status} (features.canvas_export?)`);
});
await step('Clean up', async () => {
  if (projectId) await call('POST', `/home-projects/${projectId}/archive`);
});
const failed = results.filter((r) => r.outcome === 'FAIL').length;
console.log(
  failed ? `${failed} step(s) failed.` : 'Every step passed or was skipped with its gate.',
);
process.exit(failed ? 1 : 0);
