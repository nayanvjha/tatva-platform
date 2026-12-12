#!/usr/bin/env node
// AHS-P10.5: geometry preview load harness for STAGING ONLY. It drives `geom-eval` preview
// requests (`POST /plans/{id}/geometry-jobs`, then a poll of `GET .../geometry-jobs/{jid}`) at
// stepped concurrency and writes every timing to one JSON results file. It never calls a Tatva AI
// model: it never sends `proposal_id` and never calls `/parts/proposals`.
//
// Everything that names a host or a person comes from the environment, never from flags:
//   AHS_LOAD_BASE_URL   the staging API, for example https://edge-staging-32ac.up.railway.app/api/v1
//   OTP_TEST_CODE       the staging test sign-in code (never printed, never written)
//   AHS_LOAD_TARGETS    JSON: [{"phone":"9000000011","plan_id":"<uuid>","object_id":"table_1"}, ...]
//                       one entry per virtual user; each plan is that test user's own, with a
//                       table piece `object_id` (see the runbook in BENCHMARK-OUTPUTS/p10-5)
//   AHS_LOAD_ALLOW_LOCAL=1  also allow http://localhost or 127.0.0.1 (a local API only)
//
// Usage (from tatva-platform):
//   node scripts/ahs-load.mjs --scenario S1                       (dry run: prints the plan only)
//   node scripts/ahs-load.mjs --scenario S1 --run --out <folder>  (in an announced window only)
// Flags: --scenario S1|S2|S4, --steps 1,5,10,20, --step-seconds 300, --poll-ms 500,
//        --poll-timeout-ms 30000, --out <folder outside the repository>, --run.
//
// Scenarios (AHS-P10.5 section 13): S1 a fresh edit and its preview (`parts/apply`, then the
// preview job; each edit is a new spec, so the worker really builds), S2 a cache hit (the same
// version again), S4 cancel mid-run (a fresh edit, its job, then DELETE at once). S3 (whole-home
// batch) and S5 (mixed with a Tatva AI image run) are not built here: S5 calls a model.
//
// Every threshold below is an estimate (doc 30 section 6 and the AHS-P10.5 prompt), not a
// measured value. Exit codes: 0 done, 1 stopped by a stop rule, 2 usage error.
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const STAGING_HOST = 'edge-staging-32ac.up.railway.app';
/** Named only to give a clear refusal; the allow-list above is what really decides. */
export const PRODUCTION_HOSTS = ['edge-production-3bc2733e.up.railway.app', 'tatvaenvironment.com'];
export const SCENARIOS = ['S1', 'S2', 'S4'];
const NOT_BUILT = {
  S3: 'S3 (whole-home batch) is not built in this harness yet.',
  S5: 'S5 runs a Tatva AI image run beside the load; it calls a model and needs the founder yes.',
};
const LOCAL = new Set(['localhost', '127.0.0.1']);
const TEST_PHONE = /^9000000\d{3}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OBJECT_ID = /^[a-z0-9_-]{1,40}$/;
const TERMINAL = new Set(['done', 'failed', 'cancelled']);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Defaults; every number is an estimate or a proposal, labelled so in the results file. */
export const DEFAULTS = Object.freeze({
  steps: [1, 5, 10, 20], // AHS-P10.5 section 13 ramp (proposed)
  stepSeconds: 300, // 5 minutes per step (proposed)
  pollMs: 500, // poll interval (estimate); time to done is known only to this resolution
  pollTimeoutMs: 30_000, // a poll gives up after this (estimate; the job kill is 10 s)
  writeBudgetPerMin: 50, // POST and DELETE per test user per minute, under L-PLAN 60/60 s
  maxErrorRate: 0.01, // stop above 1 % errors (proposed)
  minRequestsForRate: 50, // the error rate is judged only after this many requests (estimate)
  burst5xx: 3, // stop at this many 5xx answers in a row (estimate)
  burstUnfinished: 3, // stop at this many jobs in a row that did not end in time (estimate)
  // GET and other calls per test user per minute, under limits.rate.authenticated_default_per_min
  // (300 in seed 001, PROPOSED there); polls are most of them.
  readBudgetPerMin: 240,
  // Sign-ins from one address per hour: auth.otp.per_ip_hour is 10 in seed 001. Each test user
  // signs in once; a stopped run should not be restarted for an hour (and 3 codes per number in
  // 15 minutes, auth.otp.per_phone_15min).
  maxSignIns: 10,
});

/** Writes (rate-limited POST or DELETE) one iteration of each scenario makes. */
export const WRITES_PER_ITERATION = Object.freeze({ S1: 2, S2: 1, S4: 3 });

export class UsageError extends Error {}

/**
 * The API base for `raw`, or a UsageError. Only the staging host over https (or localhost over
 * http with `allowLocal`) is allowed; production is refused by name first for a clear message.
 */
export function resolveBase(raw, { allowLocal = false } = {}) {
  const text = String(raw ?? '').trim();
  if (!text) throw new UsageError('Set AHS_LOAD_BASE_URL to the staging API.');
  let u;
  try {
    u = new URL(text);
  } catch {
    throw new UsageError('AHS_LOAD_BASE_URL is not a URL.');
  }
  const host = u.hostname.toLowerCase();
  if (
    host.includes('production') ||
    PRODUCTION_HOSTS.some((p) => host === p || host.endsWith(`.${p}`))
  )
    throw new UsageError('Production is never allowed.');
  if (u.username || u.password) throw new UsageError('No user name or password in the URL.');
  if (u.search || u.hash) throw new UsageError('No query or fragment in the URL.');
  const pathName = u.pathname.replace(/\/+$/, '');
  if (pathName !== '' && pathName !== '/api/v1')
    throw new UsageError('The path must be empty or /api/v1.');
  if (host === STAGING_HOST) {
    if (u.protocol !== 'https:' || u.port) throw new UsageError('Staging is https on port 443.');
    return `https://${STAGING_HOST}/api/v1`;
  }
  if (allowLocal && LOCAL.has(host) && u.protocol === 'http:') return `http://${u.host}/api/v1`;
  throw new UsageError(`Only ${STAGING_HOST} is allowed.`);
}

/** The flags. A dry run is the default; `--run` is required to send anything. */
export function parseArgs(argv) {
  const o = {
    scenario: 'S1',
    steps: [...DEFAULTS.steps],
    stepSeconds: DEFAULTS.stepSeconds,
    pollMs: DEFAULTS.pollMs,
    pollTimeoutMs: DEFAULTS.pollTimeoutMs,
    out: null,
    run: false,
  };
  const num = (flag, v, min) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min) throw new UsageError(`${flag} needs a number >= ${min}.`);
    return n;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      const v = argv[(i += 1)];
      if (v === undefined) throw new UsageError(`${a} needs a value.`);
      return v;
    };
    if (a === '--run') o.run = true;
    else if (a === '--scenario') o.scenario = next().toUpperCase();
    else if (a === '--steps') {
      o.steps = next()
        .split(',')
        .map((s) => num('--steps', s, 1));
      if (o.steps.some((s) => !Number.isInteger(s)))
        throw new UsageError('--steps takes whole numbers.');
    } else if (a === '--step-seconds') o.stepSeconds = num(a, next(), 1);
    else if (a === '--poll-ms') o.pollMs = num(a, next(), 50);
    else if (a === '--poll-timeout-ms') o.pollTimeoutMs = num(a, next(), 1000);
    else if (a === '--out') o.out = next();
    else if (a === '--host' || a === '--base')
      throw new UsageError('The host comes only from AHS_LOAD_BASE_URL.');
    else throw new UsageError(`Unknown argument ${a}.`);
  }
  if (NOT_BUILT[o.scenario]) throw new UsageError(NOT_BUILT[o.scenario]);
  if (!SCENARIOS.includes(o.scenario))
    throw new UsageError(`--scenario must be one of ${SCENARIOS.join(', ')}.`);
  if (o.run && !o.out) throw new UsageError('--run needs --out <folder outside the repository>.');
  return o;
}

/** The results folder: never inside this (public) repository. */
export function resolveOut(out, repoRoot = REPO_ROOT) {
  const abs = path.resolve(out);
  const rel = path.relative(repoRoot, abs);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)))
    throw new UsageError('--out must be outside the repository (it is public).');
  return abs;
}

/** Reads the environment. Errors never quote the code or a token. */
export function readEnv(env, { needCode = true } = {}) {
  const base = resolveBase(env.AHS_LOAD_BASE_URL, { allowLocal: env.AHS_LOAD_ALLOW_LOCAL === '1' });
  let targets;
  try {
    targets = JSON.parse(env.AHS_LOAD_TARGETS ?? '');
  } catch {
    throw new UsageError('AHS_LOAD_TARGETS must be a JSON array of {phone, plan_id, object_id}.');
  }
  if (!Array.isArray(targets) || targets.length === 0)
    throw new UsageError('AHS_LOAD_TARGETS must be a non-empty JSON array.');
  const seen = new Set();
  targets = targets.map((t, i) => {
    if (!t || !TEST_PHONE.test(String(t.phone)))
      throw new UsageError(`Target ${i + 1}: phone must be a staging test number (9000000xxx).`);
    if (!UUID.test(String(t.plan_id)))
      throw new UsageError(`Target ${i + 1}: plan_id is not a uuid.`);
    if (!OBJECT_ID.test(String(t.object_id)))
      throw new UsageError(`Target ${i + 1}: object_id is not a piece id.`);
    if (seen.has(t.plan_id))
      throw new UsageError(`Target ${i + 1}: each virtual user needs its own plan.`);
    seen.add(t.plan_id);
    return { phone: String(t.phone), plan_id: String(t.plan_id), object_id: String(t.object_id) };
  });
  const code = env.OTP_TEST_CODE ?? '';
  if (needCode && !code) throw new UsageError('Set OTP_TEST_CODE in this shell (never in a file).');
  return { base, targets, code };
}

/**
 * The step plan (pure). Virtual user i uses target i; writes are paced per test user so that the
 * users sharing one phone stay under `writeBudgetPerMin` together.
 */
export function stepPlan({
  steps,
  stepSeconds,
  scenario,
  targets,
  writeBudgetPerMin = DEFAULTS.writeBudgetPerMin,
  pollMs = DEFAULTS.pollMs,
  readBudgetPerMin = DEFAULTS.readBudgetPerMin,
  maxSignIns = DEFAULTS.maxSignIns,
}) {
  const writes = WRITES_PER_ITERATION[scenario];
  if (!writes) throw new UsageError(`Unknown scenario ${scenario}.`);
  const need = Math.max(...steps);
  if (targets.length < need)
    throw new UsageError(
      `Step ${need} needs ${need} targets (one plan per virtual user); AHS_LOAD_TARGETS has ${targets.length}.`,
    );
  const phones = new Set(targets.slice(0, need).map((t) => t.phone)).size;
  if (phones > maxSignIns)
    throw new UsageError(
      `${phones} test users would sign in; the per-address limit is ${maxSignIns} an hour. Give several plans to one test user.`,
    );
  return steps.map((vus, index) => {
    const perPhone = new Map();
    for (const t of targets.slice(0, vus)) perPhone.set(t.phone, (perPhone.get(t.phone) ?? 0) + 1);
    const maxVusPerPhone = Math.max(...perPhone.values());
    const pollsPerUserPerMin = Math.ceil((maxVusPerPhone * 60_000) / pollMs);
    if (pollsPerUserPerMin > readBudgetPerMin)
      throw new UsageError(
        `Step ${index + 1}: ${maxVusPerPhone} virtual users on one test user poll ${pollsPerUserPerMin} times a minute, above ${readBudgetPerMin}; raise --poll-ms or add test users.`,
      );
    const minIterationMs = Math.ceil((maxVusPerPhone * writes * 60_000) / writeBudgetPerMin);
    const maxIterations = vus * Math.floor((stepSeconds * 1000) / minIterationMs);
    return {
      step: index + 1,
      vus,
      seconds: stepSeconds,
      users: perPhone.size,
      max_vus_per_user: maxVusPerPhone,
      min_iteration_ms: minIterationMs,
      max_writes_per_user_per_min: Math.floor((maxVusPerPhone * writes * 60_000) / minIterationMs),
      max_polls_per_user_per_min: pollsPerUserPerMin,
      max_iterations: maxIterations,
      max_writes: maxIterations * writes,
    };
  });
}

/** Nearest-rank percentile, the same as Postgres `percentile_disc`; null for no values. */
export function percentile(values, p) {
  const s = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (s.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[Math.min(s.length, rank) - 1];
}

/** p50, p95, p99 and the maximum of each kind of sample in each step (pure). */
export function summarise(samples) {
  const groups = new Map();
  for (const s of samples) {
    const key = `${s.step}|${s.kind}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const [step, kind] = key.split('|');
      const ok = list.filter((s) => s.ok).map((s) => s.ms);
      return {
        step: Number(step),
        kind,
        count: list.length,
        errors: list.filter((s) => !s.ok).length,
        p50_ms: round(percentile(ok, 50)),
        p95_ms: round(percentile(ok, 95)),
        p99_ms: round(percentile(ok, 99)),
        max_ms: round(ok.length ? Math.max(...ok) : null),
      };
    })
    .sort((a, b) => a.step - b.step || a.kind.localeCompare(b.kind));
}
const round = (v) => (v === null ? null : Math.round(v));

/**
 * The stop rules (pure), checked after every answer. `counts` holds the step's requests, errors
 * and the current run of 5xx answers. Returns the reason to stop, or null.
 */
export function stopReason(answer, counts, limits = DEFAULTS) {
  if (answer.status === 503 && answer.code === 'AI_DISABLED')
    return `503 AI_DISABLED (${answer.reason ?? 'paused'}): the kill switch, a pause or the envelope`;
  if (answer.status === 404 && answer.geometry)
    return '404 on a geometry route: features.part_model is off, or a target plan is wrong';
  if (answer.status === 429) return '429: the pacing broke L-PLAN; check the targets per user';
  if (counts.run5xx >= limits.burst5xx) return `${counts.run5xx} 5xx answers in a row`;
  if ((counts.runUnfinished ?? 0) >= limits.burstUnfinished)
    return `${counts.runUnfinished} jobs in a row did not end within the poll timeout`;
  if (
    counts.requests >= limits.minRequestsForRate &&
    counts.errors / counts.requests > limits.maxErrorRate
  )
    return `error rate ${((100 * counts.errors) / counts.requests).toFixed(1)} % is above ${100 * limits.maxErrorRate} %`;
  return null;
}

/**
 * The k-th fresh table spec (pure): table height and width walk a grid so that every edit of a
 * run is a new spec hash, and so a real build, unless an earlier run already built it.
 */
export function freshParams(k) {
  const height = 600 + (k % 301); // 600..900 mm, inside table@1's 250..1100
  const width = 1000 + (Math.floor(k / 301) % 401); // 1000..1400 mm
  return { overall_width: width, overall_depth: 600, table_height: height };
}

/** Prints the plan: no network, no sign-in, no secret. */
export function planText(opts, plan, { base, targets }) {
  const lines = [
    `AHS-P10.5 load plan (${opts.run ? 'live run' : 'dry run'}): scenario ${opts.scenario}`,
    `Host: ${new URL(base).host}. Targets: ${targets.length}, test users: ${new Set(targets.map((t) => t.phone)).size}.`,
    `Poll every ${opts.pollMs} ms, give up after ${opts.pollTimeoutMs} ms (estimates).`,
    `Stops: error rate above ${100 * DEFAULTS.maxErrorRate} % after ${DEFAULTS.minRequestsForRate} requests, ${DEFAULTS.burst5xx} 5xx in a row, any 429, any 503 AI_DISABLED, any 404 on a geometry route (all estimates).`,
    'step  vus  seconds  users  min-iteration-ms  max-writes/user/min  max-writes',
  ];
  for (const s of plan)
    lines.push(
      `${String(s.step).padEnd(6)}${String(s.vus).padEnd(5)}${String(s.seconds).padEnd(9)}${String(s.users).padEnd(7)}${String(s.min_iteration_ms).padEnd(18)}${String(s.max_writes_per_user_per_min).padEnd(21)}${s.max_writes}`,
    );
  lines.push(
    'No Tatva AI model is called. Add --run --out <folder> only inside an announced window.',
  );
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// The live part. Everything below sends requests; it runs only with --run.

class HttpError extends Error {
  constructor(status, code, reason) {
    super(`${status} ${code ?? ''}`.trim());
    this.status = status;
    this.code = code;
    this.reason = reason;
  }
}

/** A small client: Bearer session per test user, `redirect: 'manual'`, never logs a header. */
export function client(base, fetchImpl = fetch) {
  return async function call(token, method, p, body, extra = {}) {
    const t0 = performance.now();
    let res;
    try {
      res = await fetchImpl(`${base}${p}`, {
        method,
        redirect: 'manual',
        headers: {
          Accept: 'application/json',
          'X-Tatva-Platform': 'web',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...extra,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      return { ms: performance.now() - t0, status: 0, data: null };
    }
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    return { ms: performance.now() - t0, status: res.status, data };
  };
}

export async function signIn(call, phone, code) {
  const req = await call(null, 'POST', '/auth/otp/request', { phone });
  if (req.status >= 400) throw new HttpError(req.status, req.data?.error?.code);
  const ver = await call(null, 'POST', '/auth/otp/verify', { phone, code });
  const token = ver.data?.session?.token;
  if (ver.status >= 400 || !token) throw new HttpError(ver.status, ver.data?.error?.code);
  return token;
}

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs the plan. `deps` lets the tests pass a fake fetch, clock and sleep. Returns the results
 * object (never holding a code or a token). `onPartial` gets the live object once at the start, so
 * a stop by hand can always write what has been measured so far.
 */
export async function runLoad(opts, env, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? sleepReal;
  const now = deps.now ?? (() => Date.now());
  const limits = { ...DEFAULTS, ...(deps.limits ?? {}) };
  const plan = stepPlan({ ...opts, targets: env.targets });
  const call = client(env.base, fetchImpl);
  const samples = [];
  const results = {
    part: 'AHS-P10.5',
    scenario: opts.scenario,
    host: new URL(env.base).host,
    started_at: new Date(now()).toISOString(),
    finished_at: null,
    labels: {
      thresholds: 'estimates (doc 30 section 6, AHS-P10.5 prompt); not measured',
      time_to_done: `client-side, at poll resolution ${opts.pollMs} ms; queue wait comes from geometry_jobs`,
    },
    limits,
    plan,
    spec_offset: deps.specOffset ?? Math.floor(Math.random() * 120_000),
    samples,
    summary: [],
    stopped: null,
  };
  deps.onPartial?.(results);
  const tokens = new Map();
  for (const phone of new Set(env.targets.slice(0, Math.max(...opts.steps)).map((t) => t.phone)))
    tokens.set(phone, await signIn(call, phone, env.code));

  const versions = new Map();
  let k = 0;
  let stop = null;

  for (const s of plan) {
    if (stop) break;
    const counts = { requests: 0, errors: 0, run5xx: 0, runUnfinished: 0 };
    const end = now() + s.seconds * 1000;
    const record = (vu, kind, answer, extra = {}, okOverride = null) => {
      const ok = okOverride ?? (answer.status >= 200 && answer.status < 300);
      samples.push({ step: s.step, vu, kind, ms: answer.ms, status: answer.status, ok, ...extra });
      counts.requests += 1;
      if (!ok) counts.errors += 1;
      counts.run5xx = answer.status >= 500 || answer.status === 0 ? counts.run5xx + 1 : 0;
      const e = answer.data?.error;
      const why = stopReason(
        {
          status: answer.status,
          code: e?.code,
          reason: e?.details?.reason,
          geometry: kind !== 'plan',
        },
        counts,
        limits,
      );
      if (why && !stop) stop = { step: s.step, reason: why, at: new Date(now()).toISOString() };
      return ok;
    };

    /** A job's end, as seen by its poller: counted in the stop rules like an answer. */
    const outcome = (vu, kind, ms, job, final, gaveUp) => {
      const ended = TERMINAL.has(final.status);
      const ok = ended && (final.status === 'done' || opts.scenario === 'S4');
      samples.push({
        step: s.step,
        vu,
        kind,
        ms,
        status: ended ? 200 : 0,
        ok,
        job_id: job.job_id ?? null,
        job_status: final.status ?? null,
        error_code: final.error_code ?? null,
        simplified: final.simplified ?? null,
      });
      counts.requests += 1;
      if (!ok) counts.errors += 1;
      if (gaveUp) counts.runUnfinished += 1;
      else if (ended) counts.runUnfinished = 0;
      const why = stopReason({ status: 200 }, counts, limits);
      if (why && !stop) stop = { step: s.step, reason: why, at: new Date(now()).toISOString() };
    };

    /** One iteration. Returns false when this virtual user should end. */
    const once = async (i, t, token) => {
      const plansPath = `/plans/${t.plan_id}`;
      if (!versions.has(t.plan_id)) {
        const p = await call(token, 'GET', plansPath);
        if (!record(i, 'plan', p)) return false;
        versions.set(t.plan_id, p.data.current_version);
      }
      let version = versions.get(t.plan_id);
      if (opts.scenario !== 'S2') {
        const params = freshParams(results.spec_offset + k);
        k += 1;
        const a = await call(
          token,
          'POST',
          `${plansPath}/parts/apply`,
          {
            base_version: version,
            object_id: t.object_id,
            commands: [
              { type: 'set_part_spec', furniture_id: t.object_id, family: 'table', params },
            ],
          },
          { 'Idempotency-Key': randomUUID() },
        );
        if (a.status === 409) versions.delete(t.plan_id); // another writer moved the plan
        if (!record(i, 'apply', a)) return true;
        version = a.data.version;
        versions.set(t.plan_id, version);
      }
      const sent = now();
      const e = await call(token, 'POST', `${plansPath}/geometry-jobs`, {
        version,
        object_id: t.object_id,
      });
      const cached = e.status === 200;
      const job = e.data ?? {};
      const kind = cached ? 'enqueue_cached' : 'enqueue_fresh';
      const extra = { job_id: job.job_id ?? null, simplified: job.simplified ?? null };
      if (!record(i, kind, e, extra)) return true;
      if (opts.scenario === 'S4' && !TERMINAL.has(job.status)) {
        const d = await call(token, 'DELETE', `${plansPath}/geometry-jobs/${job.job_id}`);
        // 409 AI_RUN_NOT_CANCELLABLE means it ended first: a race, not a failure.
        const raced = d.status === 409 && d.data?.error?.code === 'AI_RUN_NOT_CANCELLABLE';
        record(i, 'cancel', d, { job_id: job.job_id, raced }, raced ? true : null);
      }
      let final = job;
      let pollFailed = false;
      while (!TERMINAL.has(final.status) && now() - sent < opts.pollTimeoutMs && !stop) {
        await sleep(opts.pollMs);
        const g = await call(token, 'GET', `${plansPath}/geometry-jobs/${job.job_id}`);
        if (g.status !== 200) {
          record(i, 'poll', g, { job_id: job.job_id });
          pollFailed = true;
          break;
        }
        final = g.data;
      }
      // A poll cut short by a stop elsewhere is not counted against the job.
      if (pollFailed || (stop && !TERMINAL.has(final.status))) return true;
      const gaveUp = !TERMINAL.has(final.status);
      outcome(i, cached ? 'to_done_cached' : 'to_done_fresh', now() - sent, job, final, gaveUp);
      return true;
    };

    const vu = async (i) => {
      const t = env.targets[i];
      const token = tokens.get(t.phone);
      while (!stop && now() < end) {
        const iterStart = now();
        const go = await once(i, t, token);
        if (!go) break;
        // Every iteration, failed or not, waits out its share of the L-PLAN budget.
        const wait = s.min_iteration_ms - (now() - iterStart);
        if (wait > 0 && !stop) await sleep(Math.min(wait, Math.max(0, end - now())));
      }
    };
    await Promise.all(Array.from({ length: s.vus }, (_, i) => vu(i)));
    if (!stop && counts.requests > 0 && counts.errors / counts.requests > limits.maxErrorRate)
      stop = {
        step: s.step,
        reason: `step error rate ${((100 * counts.errors) / counts.requests).toFixed(1)} % is above ${100 * limits.maxErrorRate} %`,
        at: new Date(now()).toISOString(),
      };
    results.summary = summarise(samples);
    deps.onPartial?.(results);
  }
  results.stopped = stop;
  results.finished_at = new Date(now()).toISOString();
  results.summary = summarise(samples);
  return results;
}

/** The live results with a fresh summary and a stop by hand marked (for SIGINT). */
export function finishPartial(results, at = new Date()) {
  results.summary = summarise(results.samples);
  results.stopped ??= { step: null, reason: 'stopped by hand', at: at.toISOString() };
  results.finished_at = at.toISOString();
  return results;
}

function write(outDir, results) {
  mkdirSync(outDir, { recursive: true });
  const stamp = results.started_at.replace(/[:.]/g, '-');
  const file = path.join(outDir, `ahs-load-${results.scenario}-${stamp}.json`);
  writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
  return file;
}

export async function main(argv = process.argv.slice(2), env = process.env, out = console) {
  try {
    const opts = parseArgs(argv);
    const cfg = readEnv(env, { needCode: opts.run });
    const plan = stepPlan({ ...opts, targets: cfg.targets });
    out.log(planText(opts, plan, cfg));
    if (!opts.run) return 0;
    const outDir = resolveOut(opts.out);
    let latest = null;
    const onSignal = () => {
      if (latest)
        out.log(`Stopped by hand. Partial results: ${write(outDir, finishPartial(latest))}`);
      process.exit(1);
    };
    process.once('SIGINT', onSignal);
    const results = await runLoad(opts, cfg, { onPartial: (r) => (latest = r) });
    process.off('SIGINT', onSignal);
    const file = write(outDir, results);
    for (const r of results.summary)
      out.log(
        `step ${r.step} ${r.kind}: ${r.count} (${r.errors} errors) p50 ${r.p50_ms} p95 ${r.p95_ms} p99 ${r.p99_ms} ms`,
      );
    out.log(results.stopped ? `STOPPED: ${results.stopped.reason}` : 'Finished every step.');
    out.log(`Results: ${file}`);
    return results.stopped ? 1 : 0;
  } catch (error) {
    if (error instanceof UsageError) {
      out.error(error.message);
      return 2;
    }
    if (error instanceof HttpError) {
      out.error(`Sign-in failed: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(await main());
