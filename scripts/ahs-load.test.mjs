// AHS-P10.5: unit tests for the load harness's pure parts, and for the dry run and one short live
// step against a fake fetch. Nothing here reaches a network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULTS,
  STAGING_HOST,
  UsageError,
  finishPartial,
  freshParams,
  main,
  parseArgs,
  percentile,
  readEnv,
  resolveBase,
  resolveOut,
  runLoad,
  stepPlan,
  stopReason,
  summarise,
} from './ahs-load.mjs';

const CODE = 'c0deSeCrEt42';
const TOKEN = 'tOkEnSeCrEt99';
const plan = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const targets = (n, phones = n) =>
  Array.from({ length: n }, (_, i) => ({
    phone: `90000000${String(10 + (i % phones)).padStart(2, '0')}`,
    plan_id: plan(i + 1),
    object_id: 'table_1',
  }));
const ENV = {
  AHS_LOAD_BASE_URL: `https://${STAGING_HOST}/api/v1`,
  AHS_LOAD_TARGETS: JSON.stringify(targets(20, 10)),
  OTP_TEST_CODE: CODE,
};

test('resolveBase allows only the staging host over https', () => {
  const base = `https://${STAGING_HOST}/api/v1`;
  assert.equal(resolveBase(`https://${STAGING_HOST}`), base);
  assert.equal(resolveBase(`https://${STAGING_HOST}/api/v1/`), base);
  assert.equal(resolveBase(`https://${STAGING_HOST.toUpperCase()}/api/v1`), base);
});

test('resolveBase refuses production, lookalikes and odd URLs', () => {
  for (const bad of [
    'https://edge-production-3bc2733e.up.railway.app/api/v1',
    'https://edge-production-1.up.railway.app',
    'https://tatvaenvironment.com/api/v1',
    'https://app.tatvaenvironment.com/api/v1',
    `https://${STAGING_HOST}.evil.example/api/v1`,
    `https://evil.example/${STAGING_HOST}/api/v1`,
    `https://evil.example/api/v1?h=${STAGING_HOST}`,
    `https://${STAGING_HOST}@evil.example/api/v1`,
    `https://user:pw@${STAGING_HOST}/api/v1`,
    `http://${STAGING_HOST}/api/v1`,
    `https://${STAGING_HOST}:8443/api/v1`,
    `https://${STAGING_HOST}/admin`,
    `https://${STAGING_HOST}/api/v1?x=1`,
    'http://localhost:4000/api/v1',
    '',
    undefined,
    'not a url',
  ])
    assert.throws(() => resolveBase(bad), UsageError, String(bad));
  assert.throws(
    () => resolveBase('https://edge-production-3bc2733e.up.railway.app', { allowLocal: true }),
    /Production is never allowed/,
  );
  assert.throws(() => resolveBase('https://tatvaenvironment.com'), /Production is never allowed/);
});

test('resolveBase allows localhost only when asked', () => {
  assert.equal(
    resolveBase('http://localhost:4000', { allowLocal: true }),
    'http://localhost:4000/api/v1',
  );
  assert.equal(
    resolveBase('http://127.0.0.1:4010/api/v1', { allowLocal: true }),
    'http://127.0.0.1:4010/api/v1',
  );
  assert.throws(() => resolveBase('http://10.0.0.5:4000', { allowLocal: true }), UsageError);
});

test('parseArgs: a dry run by default, --run needs --out, host flags refused', () => {
  const o = parseArgs([]);
  assert.equal(o.run, false);
  assert.equal(o.scenario, 'S1');
  assert.deepEqual(o.steps, [1, 5, 10, 20]);
  assert.equal(o.stepSeconds, 300);
  assert.deepEqual(parseArgs(['--scenario', 's4', '--steps', '2,4']).steps, [2, 4]);
  assert.throws(() => parseArgs(['--run']), /--out/);
  assert.equal(parseArgs(['--run', '--out', '/tmp/x']).run, true);
  assert.throws(() => parseArgs(['--host', STAGING_HOST]), /AHS_LOAD_BASE_URL/);
  assert.throws(() => parseArgs(['--scenario', 'S5']), /model/);
  assert.throws(() => parseArgs(['--scenario', 'S3']), /not built/);
  assert.throws(() => parseArgs(['--scenario', 'S9']), UsageError);
  assert.throws(() => parseArgs(['--steps', '1,2.5']), UsageError);
  assert.throws(() => parseArgs(['--poll-ms', '1']), UsageError);
  assert.throws(() => parseArgs(['--bogus']), UsageError);
});

test('resolveOut refuses a folder inside the repository', () => {
  assert.throws(() => resolveOut('/repo/x', '/repo'), /outside the repository/);
  assert.throws(() => resolveOut('/repo', '/repo'), UsageError);
  assert.equal(resolveOut('/research/p10-5', '/repo'), '/research/p10-5');
  assert.equal(resolveOut('/repo-other/p10-5', '/repo'), '/repo-other/p10-5');
});

test('readEnv checks targets and never quotes the code', () => {
  const cfg = readEnv(ENV);
  assert.equal(cfg.targets.length, 20);
  assert.throws(() => readEnv({ ...ENV, OTP_TEST_CODE: '' }), /OTP_TEST_CODE/);
  assert.equal(readEnv({ ...ENV, OTP_TEST_CODE: '' }, { needCode: false }).code, '');
  const bad = (t) => readEnv({ ...ENV, AHS_LOAD_TARGETS: JSON.stringify(t) });
  assert.throws(() => bad([{ ...targets(1)[0], phone: '9876543210' }]), /test number/);
  assert.throws(() => bad([{ ...targets(1)[0], plan_id: 'x' }]), /uuid/);
  assert.throws(() => bad([{ ...targets(1)[0], object_id: '../x' }]), /piece id/);
  assert.throws(() => bad([targets(1)[0], targets(1)[0]]), /own plan/);
  assert.throws(() => bad([]), /non-empty/);
  assert.throws(() => readEnv({ ...ENV, AHS_LOAD_TARGETS: '{' }), /JSON/);
  try {
    readEnv({ ...ENV, AHS_LOAD_BASE_URL: 'https://tatvaenvironment.com' });
  } catch (e) {
    assert.ok(!String(e.message).includes(CODE));
  }
});

test('stepPlan paces writes per test user under the L-PLAN budget', () => {
  const p = stepPlan({
    steps: [1, 5, 10, 20],
    stepSeconds: 300,
    scenario: 'S1',
    targets: targets(20, 10),
  });
  assert.equal(p.length, 4);
  // One plan per test user up to step 10: 2 writes an iteration, 50 a minute, one per 2.4 s.
  assert.equal(p[0].min_iteration_ms, 2400);
  assert.equal(p[2].min_iteration_ms, 2400);
  // Step 20 on 10 test users (the sign-in limit): two plans each, so one iteration per 4.8 s.
  assert.equal(p[3].min_iteration_ms, 4800);
  assert.equal(p[3].users, 10);
  assert.equal(p[3].max_iterations, 20 * 62);
  assert.equal(p[3].max_writes, 20 * 62 * 2);
  assert.equal(p[3].max_polls_per_user_per_min, 240);
  for (const s of p) assert.ok(s.max_writes_per_user_per_min <= DEFAULTS.writeBudgetPerMin);
});

test('stepPlan slows users that share one phone', () => {
  // 10 plans on 5 phones: two virtual users per phone at step 10.
  const p = stepPlan({ steps: [5, 10], stepSeconds: 60, scenario: 'S4', targets: targets(10, 5) });
  assert.equal(p[0].max_vus_per_user, 1);
  assert.equal(p[1].max_vus_per_user, 2);
  assert.equal(p[1].min_iteration_ms, Math.ceil((2 * 3 * 60_000) / 50));
  assert.ok(p[1].max_writes_per_user_per_min <= 50);
  assert.equal(
    stepPlan({ steps: [1], stepSeconds: 60, scenario: 'S2', targets: targets(1) })[0]
      .min_iteration_ms,
    1200,
  );
});

test('stepPlan refuses too few targets', () => {
  assert.throws(
    () => stepPlan({ steps: [1, 5], stepSeconds: 60, scenario: 'S1', targets: targets(4) }),
    /needs 5 targets/,
  );
});

test('percentile is nearest-rank, like percentile_disc', () => {
  const v = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
  assert.equal(percentile(v, 50), 5);
  assert.equal(percentile(v, 95), 10);
  assert.equal(percentile(v, 90), 9);
  assert.equal(percentile(v, 10), 1);
  assert.equal(percentile(v, 0), 1);
  assert.equal(percentile(v, 100), 10);
  assert.deepEqual(v, [5, 1, 4, 2, 3, 10, 9, 8, 7, 6]);
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([7], 95), 7);
  assert.equal(percentile([1, 2], 50), 1);
  assert.equal(percentile([1, 2, NaN], 100), 2);
  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(hundred, 95), 95);
  assert.equal(percentile(hundred, 99), 99);
});

test('summarise groups by step and kind and leaves errors out of the timings', () => {
  const s = summarise([
    { step: 1, kind: 'enqueue_fresh', ms: 10, ok: true },
    { step: 1, kind: 'enqueue_fresh', ms: 30, ok: true },
    { step: 1, kind: 'enqueue_fresh', ms: 9999, ok: false },
    { step: 2, kind: 'enqueue_fresh', ms: 20, ok: true },
  ]);
  assert.deepEqual(s[0], {
    step: 1,
    kind: 'enqueue_fresh',
    count: 3,
    errors: 1,
    p50_ms: 10,
    p95_ms: 30,
    p99_ms: 30,
    max_ms: 30,
  });
  assert.equal(s[1].step, 2);
});

test('stopReason: kill switch, switch off, 429, 5xx burst and error rate', () => {
  const calm = { requests: 10, errors: 0, run5xx: 0 };
  assert.equal(stopReason({ status: 200 }, calm), null);
  assert.match(stopReason({ status: 503, code: 'AI_DISABLED' }, calm), /AI_DISABLED/);
  assert.match(stopReason({ status: 404, geometry: true }, calm), /part_model/);
  assert.equal(stopReason({ status: 404, geometry: false }, calm), null);
  assert.match(stopReason({ status: 429 }, calm), /L-PLAN/);
  assert.match(stopReason({ status: 502 }, { ...calm, run5xx: 3 }), /in a row/);
  // 1 error in 49 requests is not judged yet; 1 in 100 is 1 %, not above it; 2 in 100 is.
  assert.equal(stopReason({ status: 500 }, { requests: 49, errors: 1, run5xx: 1 }), null);
  assert.equal(stopReason({ status: 500 }, { requests: 100, errors: 1, run5xx: 1 }), null);
  assert.match(stopReason({ status: 500 }, { requests: 100, errors: 2, run5xx: 1 }), /2\.0 %/);
});

test('freshParams gives a new table spec for every edit in a run', () => {
  const seen = new Set();
  for (let k = 0; k < 5000; k += 1) {
    const p = freshParams(k);
    assert.ok(p.table_height >= 250 && p.table_height <= 1100);
    seen.add(JSON.stringify(p));
  }
  assert.equal(seen.size, 5000);
});

test('the dry run prints the plan and makes no request', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('network used in a dry run');
  };
  const logs = [];
  try {
    const code = await main(['--scenario', 'S1'], ENV, {
      log: (l) => logs.push(l),
      error: (l) => logs.push(l),
    });
    assert.equal(code, 0);
  } finally {
    globalThis.fetch = original;
  }
  const text = logs.join('\n');
  assert.match(text, /dry run/);
  assert.match(text, new RegExp(STAGING_HOST));
  assert.ok(!text.includes(CODE));
  assert.ok(!text.includes('9000000010'));
});

test('main refuses production before anything else', async () => {
  const logs = [];
  const code = await main(
    ['--run', '--out', '/tmp/ahs-load-never'],
    { ...ENV, AHS_LOAD_BASE_URL: 'https://edge-production-3bc2733e.up.railway.app/api/v1' },
    { log: (l) => logs.push(l), error: (l) => logs.push(l) },
  );
  assert.equal(code, 2);
  assert.match(logs.join('\n'), /Production is never allowed/);
});

/** A fake API: sign-in, the plan, apply, enqueue (fresh) and a job that is done on the 2nd poll. */
function fakeApi({ enqueueStatus = 202, enqueueBody } = {}) {
  const calls = [];
  let polls = 0;
  let version = 2;
  const json = (status, body) => ({ status, json: async () => body });
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const p = u.pathname.replace('/api/v1', '');
    calls.push({ method: init.method, path: p, headers: init.headers, body: init.body });
    if (p === '/auth/otp/request') return json(200, { ok: true });
    if (p === '/auth/otp/verify') return json(200, { session: { token: TOKEN } });
    if (init.method === 'GET' && /^\/plans\/[^/]+$/.test(p))
      return json(200, { current_version: version });
    if (p.endsWith('/parts/apply')) return json(200, { version: (version += 1) });
    if (init.method === 'POST' && p.endsWith('/geometry-jobs'))
      return json(
        enqueueStatus,
        enqueueBody ?? { job_id: plan(99), status: 'queued', simplified: false },
      );
    if (init.method === 'GET' && p.includes('/geometry-jobs/')) {
      polls += 1;
      return json(200, {
        job_id: plan(99),
        status: polls % 2 === 0 ? 'done' : 'running',
        error_code: null,
        simplified: false,
      });
    }
    return json(404, { error: { code: 'NOT_FOUND' } });
  };
  return { calls, fetchImpl };
}

function clock() {
  let t = 1_800_000_000_000;
  return { now: () => t, sleep: async (ms) => void (t += ms) };
}

test('runLoad S1: apply, a fresh enqueue, polls to done, paced, no secret kept', async () => {
  const api = fakeApi();
  const c = clock();
  const opts = { ...parseArgs(['--steps', '1', '--step-seconds', '10']), pollMs: 250 };
  const env = readEnv(ENV);
  const r = await runLoad(opts, env, { fetchImpl: api.fetchImpl, ...c, specOffset: 0 });
  assert.equal(r.stopped, null);
  const kinds = new Set(r.samples.map((s) => s.kind));
  for (const k of ['plan', 'apply', 'enqueue_fresh', 'to_done_fresh']) assert.ok(kinds.has(k), k);
  const iterations = r.samples.filter((s) => s.kind === 'to_done_fresh');
  // 10 s at one iteration per 2.4 s.
  assert.ok(iterations.length >= 4 && iterations.length <= 5, String(iterations.length));
  assert.ok(iterations.every((s) => s.ok && s.job_status === 'done' && s.ms === 500));
  const applies = api.calls.filter((x) => x.path.endsWith('/parts/apply'));
  assert.ok(applies.every((x) => x.headers['Idempotency-Key']));
  const bodies = applies.map((x) => JSON.parse(x.body));
  assert.equal(
    new Set(bodies.map((b) => JSON.stringify(b.commands[0].params))).size,
    bodies.length,
  );
  assert.ok(api.calls.every((x) => !x.path.includes('proposals')));
  assert.ok(api.calls.every((x) => !(x.body ?? '').includes('proposal_id')));
  const text = JSON.stringify(r);
  assert.ok(!text.includes(CODE) && !text.includes(TOKEN));
});

test('runLoad stops at the first 503 AI_DISABLED', async () => {
  const api = fakeApi({
    enqueueStatus: 503,
    enqueueBody: { error: { code: 'AI_DISABLED', details: { reason: 'paused' } } },
  });
  const c = clock();
  const opts = parseArgs(['--steps', '1,5', '--step-seconds', '60']);
  const r = await runLoad(opts, readEnv(ENV), { fetchImpl: api.fetchImpl, ...c });
  assert.match(r.stopped.reason, /AI_DISABLED/);
  assert.equal(r.stopped.step, 1);
  assert.ok(r.samples.every((s) => s.step === 1));
});

test('runLoad S2 records cache hits apart from fresh builds', async () => {
  const api = fakeApi({
    enqueueStatus: 200,
    enqueueBody: { job_id: plan(98), status: 'done', simplified: true },
  });
  const opts = parseArgs(['--scenario', 'S2', '--steps', '1', '--step-seconds', '5']);
  const r = await runLoad(opts, readEnv(ENV), { fetchImpl: api.fetchImpl, ...clock() });
  assert.ok(r.samples.some((s) => s.kind === 'enqueue_cached' && s.simplified === true));
  assert.ok(!r.samples.some((s) => s.kind === 'enqueue_fresh' || s.kind === 'apply'));
  assert.ok(r.samples.filter((s) => s.kind === 'to_done_cached').every((s) => s.ms === 0));
});

test('stepPlan refuses more sign-ins than the per-address limit, and too-fast polling', () => {
  assert.throws(
    () => stepPlan({ steps: [11], stepSeconds: 60, scenario: 'S1', targets: targets(11) }),
    /per-address limit is 10/,
  );
  assert.throws(
    () =>
      stepPlan({
        steps: [4],
        stepSeconds: 60,
        scenario: 'S1',
        targets: targets(4, 1),
        pollMs: 500,
      }),
    /poll 480 times a minute/,
  );
  assert.equal(
    stepPlan({
      steps: [4],
      stepSeconds: 60,
      scenario: 'S1',
      targets: targets(4, 1),
      pollMs: 1000,
    })[0].max_polls_per_user_per_min,
    240,
  );
});

test('runLoad stops when jobs keep failing, and paces failed iterations', async () => {
  const api = fakeApi();
  const failing = async (url, init) => {
    const r = await api.fetchImpl(url, init);
    if (init.method === 'GET' && url.includes('/geometry-jobs/'))
      return {
        status: 200,
        json: async () => ({ job_id: plan(99), status: 'failed', error_code: 'TIMED_OUT' }),
      };
    return r;
  };
  const opts = parseArgs(['--steps', '1,5', '--step-seconds', '600']);
  const r = await runLoad(opts, readEnv(ENV), { fetchImpl: failing, ...clock() });
  assert.match(r.stopped.reason, /error rate/);
  assert.equal(r.stopped.step, 1);
  const jobs = r.samples.filter((s) => s.kind === 'to_done_fresh');
  assert.ok(jobs.every((s) => !s.ok && s.error_code === 'TIMED_OUT'));
});

test('runLoad stops after jobs that never end, and paces failed applies', async () => {
  const api = fakeApi();
  const stuck = async (url, init) => {
    if (init.method === 'GET' && url.includes('/geometry-jobs/'))
      return { status: 200, json: async () => ({ job_id: plan(99), status: 'queued' }) };
    return api.fetchImpl(url, init);
  };
  const opts = parseArgs(['--steps', '1', '--step-seconds', '600']);
  const r = await runLoad(opts, readEnv(ENV), { fetchImpl: stuck, ...clock() });
  assert.match(r.stopped.reason, /did not end/);
  assert.equal(r.samples.filter((s) => s.kind === 'to_done_fresh').length, 3);

  // Every apply answers 422 (an error, but not a 5xx), so the run must still wait
  // min_iteration_ms between tries instead of retrying at once.
  const c = clock();
  const t0 = c.now();
  const applyFails = async (url, init) =>
    url.endsWith('/parts/apply')
      ? { status: 422, json: async () => ({ error: { code: 'PART_SPEC_INVALID' } }) }
      : api.fetchImpl(url, init);
  const r2 = await runLoad(parseArgs(['--steps', '1', '--step-seconds', '60']), readEnv(ENV), {
    fetchImpl: applyFails,
    ...c,
  });
  const applies = r2.samples.filter((s) => s.kind === 'apply');
  // 60 s at one try per 2.4 s; the error-rate rule may stop it sooner, never later.
  assert.ok(applies.length <= 26, String(applies.length));
  assert.ok(c.now() - t0 >= (applies.length - 1) * 2400);
});

test('a stop by hand keeps every sample measured so far', async () => {
  const api = fakeApi();
  let live = null;
  const c = clock();
  let stopAt = null;
  const sleep = async (ms) => {
    await c.sleep(ms);
    // Stand in for Ctrl-C part way through the first step: read the live object.
    if (!stopAt && live && live.samples.length >= 6) stopAt = live.samples.length;
  };
  const opts = parseArgs(['--steps', '1', '--step-seconds', '30']);
  await runLoad(opts, readEnv(ENV), {
    fetchImpl: api.fetchImpl,
    now: c.now,
    sleep,
    onPartial: (r) => (live = r),
  });
  assert.ok(stopAt >= 6, 'the live object was handed over before the first step ended');
  const partial = finishPartial(
    { ...live, samples: live.samples.slice(0, stopAt), stopped: null },
    new Date(0),
  );
  assert.equal(partial.stopped.reason, 'stopped by hand');
  assert.ok(partial.summary.length > 0);
  assert.equal(partial.finished_at, '1970-01-01T00:00:00.000Z');
});
