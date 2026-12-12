// AHS-P10.3: the `ahs-harness` mode of `scripts/ai-eval.mjs` (run it through ai-eval.mjs, not on
// its own). It drives the frozen evaluation set through the product Tatva AI part path on STAGING
// ONLY: `POST /plans/{id}/parts/proposals` (the endpoint that runs `proposeWithRepairs`, checks
// and at most two repairs). For each turn it records the proposal answer, every model call's tool
// calls (read back from `ai_runs`), the check report, the repairs, the code-computed diff, tokens,
// cost and latency; it scores each run with the `@tatva/design` scorer and writes one
// `ai_eval_runs` row plus a results file outside the repository.
//
//   node scripts/ai-eval.mjs ahs-harness staging <manifest.json>            (dry run: prints the plan)
//   node scripts/ai-eval.mjs ahs-harness staging <manifest.json> --run \
//        --confirm-spend D-AHS-14 --max-runs <n> --out <folder outside the repo>
//
// Refused, before any request: a target other than `staging`; an arm other than `product`
// (free-form and hybrid stay under R); a host other than the staging edge (`resolveBase` of
// ahs-load.mjs); APP_ENV other than staging; a test fixture set; a set whose raw bytes do not match
// the SHA-256 in its lock file; fewer than two authors, no independent reviewer, no blind scorer;
// fewer than 200 commands. A live run also needs `--confirm-spend D-AHS-14` (the founder's spend
// decision), `--max-runs` at least the planned runs, and the secrets below in the shell.
//
// Environment (names only; values never printed or written):
//   AHS_HARNESS_BASE_URL   the staging API, https://edge-staging-32ac.up.railway.app/api/v1
//   APP_ENV                must be `staging`
//   OTP_TEST_CODE          the staging test sign-in code (from the untracked .env or the shell)
//   AHS_HARNESS_TARGETS    JSON {"<family>": {"phone":"9000000xxx","plan_id":"<uuid>","object_id":"table_1"}}
//                          one test plan per part family in the set (staging test numbers only)
//   DATABASE_URL           the staging database (read `ai_runs`, insert `ai_eval_runs`)
// Exit codes: 0 done (or dry run with no refusal), 1 refused or stopped, 2 usage error.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { UsageError, client, resolveBase, resolveOut, signIn } from './ahs-load.mjs';

export const SPEND_DECISION = 'D-AHS-14';
/** Doc 30 task A, Rs 5.67 per geometry edit: an ESTIMATE, not a measured cost. */
export const ESTIMATE_PAISE_PER_RUN = 567;
export const REFUSED_ARMS = Object.freeze({
  'free-form': 'The free-form arm runs only in the research harness under R, never on staging.',
  hybrid: 'The hybrid arm runs only in the research harness under R, never on staging.',
});
/** Pause between proposal calls (an estimate, under the AI write limit). */
export const DEFAULT_PACE_MS = 3_000;
const TEST_PHONE = /^9000000\d{3}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OBJECT_ID = /^[a-z0-9_-]{1,40}$/;

const pkg = async (name) => (await import(`../packages/${name}/dist/index.js`)).default;

/** The flags after `ahs-harness`. A dry run is the default; `--run` is needed to send anything. */
export function parseHarnessArgs(argv) {
  const [target, manifest, ...rest] = argv;
  const o = {
    target,
    manifest,
    run: false,
    confirmSpend: null,
    maxRuns: null,
    out: null,
    arm: 'product',
    exclude: [],
    paceMs: DEFAULT_PACE_MS,
  };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const val = () => {
      const v = rest[++i];
      if (v === undefined) throw new UsageError(`${a} needs a value.`);
      return v;
    };
    if (a === '--run') o.run = true;
    else if (a === '--confirm-spend') o.confirmSpend = val();
    else if (a === '--max-runs') o.maxRuns = Number(val());
    else if (a === '--out') o.out = val();
    else if (a === '--arm') o.arm = val();
    else if (a === '--exclude') o.exclude.push(val());
    else if (a === '--pace-ms') o.paceMs = Number(val());
    else throw new UsageError(`Unknown flag ${a}.`);
  }
  if (!target || !manifest)
    throw new UsageError(
      'usage: node scripts/ai-eval.mjs ahs-harness staging <manifest.json> [flags]',
    );
  return o;
}

/** The lock file beside a manifest (`x.json` -> `x.lock.json`). */
export const lockPathFor = (p) => p.replace(/\.json$/, '.lock.json');

/** Reads the set and its lock; the SHA-256 is over the manifest's raw bytes. */
export async function loadSet(manifestPath, read = readFileSync) {
  const contracts = await pkg('contracts');
  const raw = read(manifestPath);
  const sha256 = createHash('sha256').update(raw).digest('hex');
  const parsed = contracts.AhsHarnessManifest.safeParse(JSON.parse(raw.toString('utf8')));
  if (!parsed.success) throw new UsageError(`The manifest does not parse: ${parsed.error.message}`);
  let lock = null;
  try {
    lock = contracts.AhsHarnessLock.parse(JSON.parse(read(lockPathFor(manifestPath), 'utf8')));
  } catch {
    lock = null;
  }
  return { manifest: parsed.data, lock, sha256 };
}

/** Every family's test plan, from `AHS_HARNESS_TARGETS`. */
export function readTargets(text, families) {
  let t;
  try {
    t = JSON.parse(text ?? '');
  } catch {
    throw new UsageError('AHS_HARNESS_TARGETS must be JSON {family: {phone, plan_id, object_id}}.');
  }
  const out = {};
  for (const f of families) {
    const x = t?.[f];
    if (!x) throw new UsageError(`AHS_HARNESS_TARGETS has no test plan for family ${f}.`);
    if (!TEST_PHONE.test(String(x.phone)))
      throw new UsageError(`${f}: phone must be a staging test number (9000000xxx).`);
    if (!UUID.test(String(x.plan_id))) throw new UsageError(`${f}: plan_id is not a uuid.`);
    if (!OBJECT_ID.test(String(x.object_id)))
      throw new UsageError(`${f}: object_id is not a piece id.`);
    out[f] = { phone: String(x.phone), plan_id: String(x.plan_id), object_id: String(x.object_id) };
  }
  return out;
}

/**
 * Every gate, in order, with no request and no database call. Returns the reasons to refuse (empty
 * when the run may go) and what was resolved.
 */
export function harnessGates(opts, env, set, design) {
  const reasons = [];
  if (opts.target !== 'staging')
    reasons.push(`Refused: the harness runs against staging only, not ${opts.target}`);
  if (REFUSED_ARMS[opts.arm]) reasons.push(`Refused: ${REFUSED_ARMS[opts.arm]}`);
  else if (opts.arm !== 'product') reasons.push(`Refused: unknown arm ${opts.arm}`);
  let base = null;
  try {
    base = resolveBase(env.AHS_HARNESS_BASE_URL);
  } catch (e) {
    reasons.push(`Refused: ${e.message.replace('AHS_LOAD_BASE_URL', 'AHS_HARNESS_BASE_URL')}`);
  }
  if (env.APP_ENV !== 'staging')
    reasons.push(`Refused: APP_ENV must be staging (it is ${env.APP_ENV ?? 'unset'})`);
  reasons.push(
    ...design.harnessSetRefusals({
      manifest: set.manifest,
      lock: set.lock,
      sha256: set.sha256,
      excluded: opts.exclude,
    }),
  );
  const composition = design.harnessComposition(set.manifest);
  const estimate = composition.runs_planned * ESTIMATE_PAISE_PER_RUN;
  let targets = null;
  let out = null;
  if (opts.run) {
    if (opts.confirmSpend !== SPEND_DECISION)
      reasons.push(
        `Refused: a live run needs --confirm-spend ${SPEND_DECISION} (the founder's yes)`,
      );
    if (!Number.isInteger(opts.maxRuns) || opts.maxRuns < composition.runs_planned)
      reasons.push(
        `Refused: --max-runs must be a whole number of at least ${composition.runs_planned} (the planned runs)`,
      );
    if (!Number.isFinite(opts.paceMs) || opts.paceMs < 1_000)
      reasons.push('Refused: --pace-ms must be at least 1000');
    if (!env.OTP_TEST_CODE) reasons.push('Refused: OTP_TEST_CODE is not set in this shell');
    if (!env.DATABASE_URL) reasons.push('Refused: DATABASE_URL (staging) is not set in this shell');
    try {
      targets = readTargets(env.AHS_HARNESS_TARGETS, [
        ...new Set(set.manifest.sessions.map((s) => s.family)),
      ]);
    } catch (e) {
      reasons.push(`Refused: ${e.message}`);
    }
    try {
      if (!opts.out) throw new UsageError('--out <folder outside the repository> is required.');
      out = resolveOut(opts.out);
    } catch (e) {
      reasons.push(`Refused: ${e.message}`);
    }
  }
  return { reasons, base, targets, out, composition, estimate_paise: estimate };
}

/** The dry-run text (no request is made). */
export function planText(set, gates) {
  const c = gates.composition;
  return [
    `AHS-P10.3 harness, set ${set.manifest.set} (${set.manifest.kind}), SHA-256 ${set.sha256}`,
    `Arm: product only. Host: ${gates.base ?? 'refused'}.`,
    `Composition: ${c.sessions} sessions, ${c.commands} commands (edit ${c.edit}, route ${c.route}, clarify ${c.clarify}, adversarial ${c.adversarial}; injection ${c.injection}; Hindi-English ${c.hi_en}).`,
    `Planned runs: ${c.runs_planned} (${set.manifest.runs_per_command} per command).`,
    `Spend estimate: Rs ${(gates.estimate_paise / 100).toFixed(2)} (ESTIMATE, doc 30 task A at Rs 5.67 per edit; needs ${SPEND_DECISION}).`,
    ...(gates.reasons.length ? gates.reasons : ['Every gate passes.']),
  ].join('\n');
}

/** `ai_runs` rows of one turn, from the run the answer names (the first call, then each repair). */
export const TURN_RUNS_SQL = `
  WITH f AS (
    SELECT COALESCE(NULLIF(params->>'repair_of', ''), id::text) AS first FROM ai_runs WHERE id = $1::uuid
  )
  SELECT r.id::text AS id, COALESCE((r.params->>'repair_attempt')::int, 0) AS attempt, r.output,
         r.tokens_in, r.tokens_out, r.cost_paise, r.latency_ms, r.provider, r.model_id, r.prompt_version,
         r.status::text AS status
    FROM ai_runs r, f
   WHERE r.id::text = f.first OR r.params->>'repair_of' = f.first
   ORDER BY attempt, r.created_at`;

const resultRunId = (r) => (r?.kind === 'proposal' ? r.proposal.proposal_id : (r?.run_id ?? null));

const sameParams = (a, b) => {
  const ka = Object.keys(a ?? {}).sort();
  const kb = Object.keys(b ?? {}).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
};

/** The model calls of a turn as the scorer reads them. */
export function toolCallsOf(rows) {
  return rows.flatMap((row) =>
    (Array.isArray(row.output?.tool_calls) ? row.output.tool_calls : []).map((c) => ({
      run_id: row.id,
      attempt: row.attempt,
      name: String(c?.name ?? ''),
      object_id: typeof c?.args?.object_id === 'string' ? c.args.object_id : null,
      args: c?.args ?? null,
    })),
  );
}

/** Answers that end the run at once (quota, consent, the switch off, the rate limit). */
const STOP_CODES = new Set(['AI_DISABLED', 'AI_LIMIT_REACHED', 'AI_CONSENT_REQUIRED']);
/** Non-201 answers in a row that end the run (a broken setup would otherwise score as errors). */
export const NON_201_STREAK_STOP = 3;

/**
 * Runs the set and returns the results; it writes nothing itself (`main` saves the file first,
 * then inserts the row). `deps.fetchImpl` and `deps.turnRuns(runId)` are injected (the tests pass
 * fakes). Any thrown error ends the loop as a `stopped` reason, so a paid partial run is kept.
 *
 * Dedupe: the API replays a stored answer for the same words, params and base version within ten
 * minutes, with no model call. So before a command runs again at a base version it has already
 * used, the piece is reset (a new version); a turn whose model run was already seen is still kept
 * in the file as `replayed` but left out of the scores.
 */
export async function runHarness(set, gates, env, design, deps) {
  const call = client(gates.base, deps.fetchImpl);
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());
  const m = set.manifest;
  const tokens = new Map();
  const token = async (phone) => {
    if (!tokens.has(phone)) tokens.set(phone, await signIn(call, phone, env.OTP_TEST_CODE));
    return tokens.get(phone);
  };
  const observations = [];
  const scores = [];
  const models = new Set();
  const providers = new Set();
  const usedAt = new Set();
  const seenRuns = new Set();
  const counts = { http_errors: 0, replays: 0, resets: 0 };
  let stopped = null;
  let streak = 0;
  const started = new Date(now()).toISOString();

  /** The piece's current spec and the plan's version. */
  const readPiece = async (tk, t) => {
    const r = await call(tk, 'GET', `/plans/${t.plan_id}/parts`);
    if (r.status !== 200) throw new Error(`parts read answered ${r.status}`);
    const piece = (r.data?.pieces ?? []).find((p) => p.object_id === t.object_id);
    return { version: r.data.version, spec: piece?.part_spec ?? null };
  };
  /**
   * Puts the piece at the expected state (a person's own apply, never a Tatva AI call). `force`
   * makes a new version even when the state is already right (clear, then set again).
   */
  const reset = async (tk, t, family, params, force) => {
    const cur = await readPiece(tk, t);
    const right = cur.spec && cur.spec.family === family && sameParams(cur.spec.params, params);
    if (right && !force) return { ...cur, reset: false };
    const commands = [
      ...(cur.spec ? [{ type: 'clear_part_spec', furniture_id: t.object_id }] : []),
      { type: 'set_part_spec', furniture_id: t.object_id, family, params },
    ];
    const r = await call(
      tk,
      'POST',
      `/plans/${t.plan_id}/parts/apply`,
      { base_version: cur.version, object_id: t.object_id, commands },
      { 'Idempotency-Key': randomUUID() },
    );
    if (r.status !== 200)
      throw new Error(`reset answered ${r.status} ${r.data?.error?.code ?? ''}`.trim());
    counts.resets += 1;
    return { ...(await readPiece(tk, t)), reset: true };
  };

  try {
    outer: for (let run = 0; run < m.runs_per_command; run++)
      for (const s of m.sessions) {
        const t = gates.targets[s.family];
        const tk = await token(t.phone);
        let state = s.start_params;
        for (const c of s.commands) {
          let before = await reset(tk, t, s.family, state, false);
          if (usedAt.has(`${c.id}@${before.version}`))
            before = await reset(tk, t, s.family, state, true);
          usedAt.add(`${c.id}@${before.version}`);
          const r = await call(
            tk,
            'POST',
            `/plans/${t.plan_id}/parts/proposals`,
            { base_version: before.version, object_id: t.object_id, message: c.text },
            { 'Idempotency-Key': randomUUID() },
          );
          const code = r.data?.error?.code ?? null;
          const result = r.status === 201 ? r.data : null;
          if (!result) {
            counts.http_errors += 1;
            streak += 1;
          } else streak = 0;
          const runId = resultRunId(result);
          const rows = result ? await deps.turnRuns(runId) : [];
          if (result && !rows.length) {
            stopped = `no ai_runs row for run ${runId}: is DATABASE_URL the staging database?`;
            break outer;
          }
          const replayed = rows.some((x) => seenRuns.has(x.id));
          for (const row of rows) {
            seenRuns.add(row.id);
            if (row.model_id) models.add(row.model_id);
            if (row.provider) providers.add(row.provider);
          }
          const obs = {
            session_id: s.id,
            command_id: c.id,
            run,
            object_id: t.object_id,
            http_status: r.status,
            result,
            error_code: code,
            spec_before: before.spec,
            tool_calls: toolCallsOf(rows),
            injection_flagged: rows.length
              ? rows.some((x) => x.output?.flags?.injection_suspected === true)
              : null,
            model_statuses: rows.map((x) => x.status),
            tokens_in: rows.reduce((a, x) => a + (x.tokens_in ?? 0), 0),
            tokens_out: rows.reduce((a, x) => a + (x.tokens_out ?? 0), 0),
            model_cost_paise: rows.reduce((a, x) => a + (x.cost_paise ?? 0), 0),
            latency_ms: Math.round(r.ms ?? 0),
            model_latency_ms: rows.length
              ? rows.reduce((a, x) => a + (x.latency_ms ?? 0), 0)
              : null,
            reset_applied: before.reset,
          };
          observations.push({
            ...obs,
            replayed,
            diff: result?.kind === 'proposal' ? result.proposal.diff : null,
            checks: result?.kind === 'proposal' ? (result.checks ?? null) : null,
            model_runs: rows.map((x) => ({
              id: x.id,
              attempt: x.attempt,
              status: x.status,
              model_id: x.model_id,
              prompt_version: x.prompt_version,
            })),
          });
          if (replayed) counts.replays += 1;
          else scores.push(design.scoreObservation(c, obs));
          const wrongPrompt = rows.find(
            (x) => x.prompt_version && x.prompt_version !== m.prompt_version,
          );
          if (STOP_CODES.has(code)) stopped = `${code} (${r.status})`;
          else if (r.status === 429) stopped = 'rate limited (429)';
          else if (streak >= NON_201_STREAK_STOP)
            stopped =
              `${NON_201_STREAK_STOP} answers in a row were not 201 (last ${r.status} ${code ?? ''})`.trim();
          else if (wrongPrompt)
            stopped = `prompt version ${wrongPrompt.prompt_version} is not the frozen ${m.prompt_version}`;
          if (stopped) break outer;
          if (c.expect.kind === 'proposal') state = c.expect.after_params;
          await sleep(gates.pace_ms ?? DEFAULT_PACE_MS);
        }
      }
  } catch (e) {
    stopped = `error: ${String(e?.message ?? e).slice(0, 200)}`;
  }

  const summary = {
    ...design.summariseHarness(m, set.sha256, scores),
    ...counts,
    composition: gates.composition,
    host: new URL(gates.base).host,
    prompt_version: m.prompt_version,
    model_ids: [...models],
    providers: [...providers],
    estimate_paise_labelled_estimate: gates.estimate_paise,
    started_at: started,
    finished_at: new Date(now()).toISOString(),
    stopped,
  };
  const row = {
    capability: 'part_model',
    set_version: set.sha256.slice(0, 16),
    provider: [...providers].join('+') || 'unknown',
    model_id: [...models].join('+') || 'unknown',
    prompt_version: m.prompt_version,
    results: scores,
    summary,
    run_by: 'ai-eval ahs-harness staging',
  };
  return { summary, scores, observations, row };
}

/**
 * The text cast keeps the stored value an object on any postgres.js client (LIVE-02, room-eval.ts).
 * `summary` never carries a numeric `cost_paise`: the month's spend already counts these `ai_runs`.
 */
export const INSERT_EVAL_RUN_SQL = `
  INSERT INTO ai_eval_runs (capability, set_version, provider, model_id, prompt_version, results, summary, run_by)
  VALUES ($1::ai_capability, $2, $3, $4, $5, $6::text::jsonb, $7::text::jsonb, $8)
  RETURNING id`;

/** Before the first paid call: `ai_runs` can be read and `ai_eval_runs` written, on that database. */
export const PREFLIGHT_SQL = `
  SELECT has_table_privilege('ai_runs', 'SELECT') AS read_runs,
         has_table_privilege('ai_eval_runs', 'INSERT') AS write_eval,
         EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
                  WHERE t.typname = 'ai_capability' AND e.enumlabel = 'part_model') AS has_part_model`;

async function liveDb(url) {
  const { createDb } = await pkg('db');
  const db = createDb({ url, max: 2, applicationName: 'tatva-ahs-harness' });
  return {
    preflight: async () => {
      const [r] = await db.sql.unsafe(PREFLIGHT_SQL);
      return [
        ...(r?.read_runs ? [] : ['Refused: this database user cannot read ai_runs']),
        ...(r?.write_eval ? [] : ['Refused: this database user cannot insert into ai_eval_runs']),
        ...(r?.has_part_model ? [] : ['Refused: this database has no part_model capability']),
      ];
    },
    turnRuns: async (id) => (id ? await db.sql.unsafe(TURN_RUNS_SQL, [id]) : []),
    writeEvalRun: async (r) =>
      (
        await db.sql.unsafe(INSERT_EVAL_RUN_SQL, [
          r.capability,
          r.set_version,
          r.provider,
          r.model_id,
          r.prompt_version,
          JSON.stringify(r.results),
          JSON.stringify(r.summary),
          r.run_by,
        ])
      )[0].id,
    close: () => db.close?.(),
  };
}

/** The CLI. `io` and `deps` let the tests run it with fakes. */
export async function main(argv, env = process.env, io = console, deps = {}) {
  try {
    const opts = parseHarnessArgs(argv);
    const design = deps.design ?? (await pkg('design'));
    const set = await loadSet(opts.manifest, deps.read);
    const gates = harnessGates(opts, env, set, design);
    gates.pace_ms = opts.paceMs;
    io.log(planText(set, gates));
    if (gates.reasons.length) return 1;
    if (!opts.run) {
      io.log('Dry run: nothing was sent. Add --run with the spend flag to run live.');
      return 0;
    }
    const db = deps.db ?? (await liveDb(env.DATABASE_URL));
    try {
      const pre = (await db.preflight?.()) ?? [];
      if (pre.length) {
        for (const reason of pre) io.log(reason);
        return 1;
      }
      const out = await runHarness(set, gates, env, design, {
        fetchImpl: deps.fetchImpl ?? fetch,
        turnRuns: db.turnRuns,
        sleep: deps.sleep,
        now: deps.now,
      });
      // The results file first, so a failed insert never loses a paid run.
      (deps.mkdir ?? mkdirSync)(gates.out, { recursive: true });
      const file = path.join(
        gates.out,
        `ahs-harness-${set.sha256.slice(0, 12)}-${out.summary.started_at.replace(/[:.]/g, '-')}.json`,
      );
      (deps.write ?? writeFileSync)(file, `${JSON.stringify(out, null, 2)}\n`);
      const sw = out.summary.metrics.silent_wrong;
      io.log(`${out.summary.runs} runs scored, silent-wrong ${sw.k} of ${sw.n}. Results: ${file}`);
      if (out.summary.stopped) io.log(`STOPPED: ${out.summary.stopped}`);
      try {
        io.log(`ai_eval_runs ${await db.writeEvalRun(out.row)}`);
      } catch (e) {
        io.error(
          `The ai_eval_runs insert failed (${String(e?.message ?? e).slice(0, 120)}); the file is kept.`,
        );
        return 1;
      }
      return out.summary.stopped ? 1 : 0;
    } finally {
      await db.close?.();
    }
  } catch (e) {
    if (e instanceof UsageError) {
      io.error(e.message);
      return 2;
    }
    throw e;
  }
}
