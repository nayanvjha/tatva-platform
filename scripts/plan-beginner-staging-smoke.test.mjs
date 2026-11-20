// BF-180: unit tests for the staging smoke script, with a fake fetch.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HOME_HEADING,
  STAGING_HOST,
  UsageError,
  baseUrl,
  parseArgs,
  runSmoke,
} from './plan-beginner-staging-smoke.mjs';

const SECRET = 'nonce-SeCrEtVaLuE123';
const COOKIE = 'session=sEcReTcOoKiE';

function res(status, { headers = {}, text = '', json } = {}) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: (k) => h.get(k.toLowerCase()) ?? null },
    text: async () => text,
    json: async () => (json === undefined ? JSON.parse(text) : json),
  };
}

function fakeFetch(over = {}) {
  const routes = {
    '/healthz': res(200),
    '/studio/plan': res(200, {
      headers: {
        'x-robots-tag': 'noindex, nofollow',
        'content-security-policy': `default-src 'self'; script-src 'self' '${SECRET}'`,
        'set-cookie': COOKIE,
      },
      text: `<html><script>self.__next_f.push([1,"{\\"simple\\":true}"])</script><p>Tatva's guess, please check</p></html>`,
    }),
    '/api/v1/plans/status': res(200, { json: { enabled: true } }),
    ...over,
  };
  return async (url) => routes[new URL(url).pathname] ?? res(404);
}

test('refuses every host but staging, and production always', () => {
  assert.equal(baseUrl(STAGING_HOST), `https://${STAGING_HOST}`);
  assert.throws(() => baseUrl('edge-production-1.up.railway.app'), UsageError);
  assert.throws(
    () => baseUrl('edge-production-1.up.railway.app', { allowLocal: true }),
    UsageError,
  );
  assert.throws(() => baseUrl('tatvaenvironment.com'), UsageError);
  assert.throws(() => baseUrl('localhost:3000'), UsageError);
  assert.throws(() => baseUrl(undefined), UsageError);
  assert.equal(baseUrl('localhost:3000', { allowLocal: true }), 'http://localhost:3000');
  assert.throws(() => baseUrl('evil.localhost.example:3000', { allowLocal: true }), UsageError);
});

test('parses --host and --allow-local, refuses others', () => {
  assert.deepEqual(parseArgs(['--host', 'x', '--allow-local']), { host: 'x', allowLocal: true });
  assert.throws(() => parseArgs(['--prod']), UsageError);
});

test('passes every step on a good staging', async () => {
  const { lines, ok } = await runSmoke('https://s', fakeFetch());
  assert.equal(ok, true);
  assert.equal(lines.length, 5);
  for (const l of lines) assert.match(l, /^PASS /);
});

test('fails the switch check when Simple mode is off', async () => {
  const { lines, ok } = await runSmoke(
    'https://s',
    fakeFetch({
      '/studio/plan': res(200, {
        headers: {
          'x-robots-tag': 'noindex, nofollow',
          'content-security-policy': "script-src 'nonce-abc'",
        },
        text: '<script>{\\"simple\\":false}</script><h1>Draw your plan</h1>',
      }),
    }),
  );
  assert.equal(ok, false);
  assert.ok(lines.some((l) => l.startsWith('FAIL simple-switch')));
});

test('fails the header checks: indexable page, or no nonce', async () => {
  const indexable = await runSmoke(
    'https://s',
    fakeFetch({
      '/studio/plan': res(200, {
        headers: { 'x-robots-tag': 'index, follow', 'content-security-policy': "'nonce-a'" },
        text: HOME_HEADING,
      }),
    }),
  );
  assert.ok(indexable.lines.some((l) => l.startsWith('FAIL studio-plan')));
  const noNonce = await runSmoke(
    'https://s',
    fakeFetch({
      '/studio/plan': res(200, {
        headers: {
          'x-robots-tag': 'noindex, nofollow',
          'content-security-policy': "script-src 'self'",
        },
        text: HOME_HEADING,
      }),
    }),
  );
  assert.ok(noNonce.lines.some((l) => l.startsWith('FAIL studio-plan')));
});

test('fails the honesty check on a model label, and a bad status body', async () => {
  const { lines, ok } = await runSmoke(
    'https://s',
    fakeFetch({
      '/studio/plan': res(200, {
        headers: { 'x-robots-tag': 'noindex, nofollow', 'content-security-policy': "'nonce-a'" },
        text: `{\\"simple\\":true} AI estimate`,
      }),
      '/api/v1/plans/status': res(200, { json: { enabled: 'yes' } }),
    }),
  );
  assert.equal(ok, false);
  assert.ok(lines.some((l) => l.startsWith('FAIL honesty')));
  assert.ok(lines.some((l) => l.startsWith('FAIL plans-status')));
});

test('a network failure is a FAIL, not a crash', async () => {
  const { lines, ok } = await runSmoke('https://s', async () => {
    throw new Error('down');
  });
  assert.equal(ok, false);
  assert.ok(lines.every((l) => l.startsWith('FAIL')));
});

test('no output line holds a header value (nonce, cookie)', async () => {
  const { lines } = await runSmoke('https://s', fakeFetch());
  for (const l of lines) {
    assert.ok(!l.includes('SeCrEt'), l);
    assert.ok(!l.includes('sEcReT'), l);
  }
});
