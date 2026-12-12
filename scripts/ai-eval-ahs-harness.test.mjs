// AHS-P10.3: tests of the `ahs-harness` mode of ai-eval.mjs. No network, no database, no model: every
// request goes to a fake fetch and every database call to a fake. The 200-command set below is a
// TEST CONSTRUCT built in memory to exercise the gates; it is not the evaluation set and is never
// written to disk. Needs `@tatva/contracts` and `@tatva/design` built (CI builds before this step).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ESTIMATE_PAISE_PER_RUN,
  INSERT_EVAL_RUN_SQL,
  harnessGates,
  loadSet,
  main,
  parseHarnessArgs,
  toolCallsOf,
} from './ai-eval-ahs-harness.mjs';

const design = (await import('../packages/design/dist/index.js')).default;
const FIXTURE = 'apps/api/test/ai/ahs-harness/fixture.manifest.json';
const STAGING = 'https://edge-staging-32ac.up.railway.app/api/v1';
const OUT = '/tmp/ahs-harness-test-out';
const PLAN_ID = '0b9f5c1e-6a2d-4c3b-9e8f-1a2b3c4d5e6f';
const RUN_ID = (n) => `3f8e8a4e-2b1c-4d8e-9a57-${String(n).padStart(12, '0')}`;

const box = (min, max) => ({ min, max });
const table = (W, D, H, T = 25) => ({
  top: box([0, 0, H - T], [W, D, H]),
  leg_bl: box([25, 25, 0], [75, 75, H - T]),
  leg_br: box([W - 75, 25, 0], [W - 25, 75, H - T]),
  leg_fl: box([25, D - 75, 0], [75, D - 25, H - T]),
  leg_fr: box([W - 75, D - 75, 0], [W - 25, D - 25, H - T]),
});

/** TEST CONSTRUCT (in memory only): 10 sessions of 20 commands, to pass the size and language gates. */
function constructSet() {
  const sessions = [];
  let n = 0;
  for (let s = 0; s < 10; s++) {
    const commands = [];
    let h = 450;
    for (let i = 0; i < 20; i++) {
      n += 1;
      const lang = n % 4 === 0 ? 'hi-en' : 'en';
      if (i % 4 === 0) {
        h += 10;
        commands.push({
          id: `t${n}`,
          category: 'edit',
          language: lang,
          injection: false,
          text: `Make it ${h} mm tall`,
          expect: {
            kind: 'proposal',
            parts: table(1200, 600, h),
            tol_mm: 0.01,
            preserve: [],
            after_params: { overall_width: 1200, overall_depth: 600, table_height: h },
          },
        });
      } else if (i % 4 === 1)
        commands.push({
          id: `t${n}`,
          category: 'clarify',
          language: lang,
          injection: false,
          text: 'Make it nicer',
          expect: { kind: 'question', reasons: ['ask_user', 'missing'] },
        });
      else
        commands.push({
          id: `t${n}`,
          category: 'route',
          language: lang,
          injection: false,
          text: 'Move it to the left',
          expect: { kind: 'route', route: 'placement' },
        });
    }
    sessions.push({
      id: `s${s}`,
      family: 'table',
      start_params: { overall_width: 1200, overall_depth: 600, table_height: 450 },
      commands,
    });
  }
  return {
    set: 'ahs-harness/test-construct',
    kind: 'evaluation',
    note: 'TEST CONSTRUCT in memory, not the evaluation set.',
    frame: 'piece_local_mm',
    frozen_at: '2026-12-12T00:00:00Z',
    authors: [{ name: 'Construct Author One' }, { name: 'Construct Author Two' }],
    reviewers: [{ name: 'Construct Reviewer' }],
    blind_scorer: { name: 'Construct Scorer' },
    arm: 'product',
    prompt_version: 'p1',
    runs_per_command: 1,
    sessions,
  };
}

function reader(manifest, lockPatch = {}) {
  const raw = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  const sha256 = createHash('sha256').update(raw).digest('hex');
  const lock = {
    set: manifest.set,
    sha256,
    frozen_at: manifest.frozen_at,
    recorded_by: 'Construct Reviewer',
    ...lockPatch,
  };
  return (p) => (p.endsWith('.lock.json') ? JSON.stringify(lock) : raw);
}

const ENV = {
  AHS_HARNESS_BASE_URL: STAGING,
  APP_ENV: 'staging',
  OTP_TEST_CODE: 'not-a-real-code',
  DATABASE_URL: 'postgres://fake/never-opened',
  AHS_HARNESS_TARGETS: JSON.stringify({
    table: { phone: '9000000011', plan_id: PLAN_ID, object_id: 'table_1' },
  }),
};
const LIVE = ['--run', '--confirm-spend', 'D-AHS-14', '--max-runs', '200', '--out', OUT];
const quiet = () => {
  const lines = [];
  return { lines, log: (s) => lines.push(s), error: (s) => lines.push(s) };
};
const throwingFetch = () => {
  throw new Error('no request may be made');
};
const throwingDb = {
  turnRuns: () => {
    throw new Error('no database call may be made');
  },
  writeEvalRun: () => {
    throw new Error('no database call may be made');
  },
};

test('flags: dry run by default, values read, unknown flags refused', () => {
  const o = parseHarnessArgs(['staging', 'm.json']);
  assert.equal(o.run, false);
  assert.equal(o.arm, 'product');
  const l = parseHarnessArgs(['staging', 'm.json', ...LIVE, '--exclude', 'Me']);
  assert.equal(l.confirmSpend, 'D-AHS-14');
  assert.equal(l.maxRuns, 200);
  assert.deepEqual(l.exclude, ['Me']);
  assert.throws(() => parseHarnessArgs(['staging', 'm.json', '--host', 'x']), /Unknown flag/);
  assert.throws(() => parseHarnessArgs(['staging']), /usage/);
});

test('the TEST FIXTURE is refused for a live run, and its lock matches its bytes', async () => {
  const set = await loadSet(FIXTURE);
  assert.equal(set.lock.sha256, set.sha256);
  const g = harnessGates(parseHarnessArgs(['staging', FIXTURE]), ENV, set, design);
  assert.ok(g.reasons.includes('Refused: this set is a test fixture, not the evaluation set'));
});

test('the construct set passes every set gate; a changed byte or a missing reviewer is refused', async () => {
  const m = constructSet();
  const ok = await loadSet('x.json', reader(m));
  assert.deepEqual(
    harnessGates(parseHarnessArgs(['staging', 'x.json']), ENV, ok, design).reasons,
    [],
  );
  const changed = await loadSet('x.json', reader(m, { sha256: 'f'.repeat(64) }));
  assert.ok(
    harnessGates(parseHarnessArgs(['staging', 'x.json']), ENV, changed, design).reasons.some((r) =>
      r.includes('changed after it was frozen'),
    ),
  );
  const noReviewer = await loadSet('x.json', reader({ ...m, reviewers: [m.authors[0]] }));
  assert.ok(
    harnessGates(parseHarnessArgs(['staging', 'x.json']), ENV, noReviewer, design).reasons.some(
      (r) => r.includes('reviewer who is not an author'),
    ),
  );
  const mine = harnessGates(
    parseHarnessArgs(['staging', 'x.json', '--exclude', 'construct author one']),
    ENV,
    ok,
    design,
  );
  assert.ok(mine.reasons.some((r) => r.includes('implementer')));
});

test('refuses production, other hosts, other targets and the research arms by name', async () => {
  const set = await loadSet('x.json', reader(constructSet()));
  const reasons = (argv, env = ENV) =>
    harnessGates(parseHarnessArgs(['staging', 'x.json', ...argv]), env, set, design).reasons;
  for (const url of [
    'https://edge-production-3bc2733e.up.railway.app/api/v1',
    'https://tatvaenvironment.com/api/v1',
    'https://edge-staging-32ac.up.railway.app.evil.example/api/v1',
    'http://edge-staging-32ac.up.railway.app/api/v1',
    'http://localhost:3000/api/v1',
  ])
    assert.ok(reasons([], { ...ENV, AHS_HARNESS_BASE_URL: url }).length > 0, url);
  assert.ok(reasons([], { ...ENV, APP_ENV: 'production' }).some((r) => r.includes('APP_ENV')));
  assert.ok(
    harnessGates(parseHarnessArgs(['production', 'x.json']), ENV, set, design).reasons.some((r) =>
      r.includes('staging only'),
    ),
  );
  assert.ok(reasons(['--arm', 'free-form']).some((r) => r.includes('research harness under R')));
  assert.ok(reasons(['--arm', 'hybrid']).some((r) => r.includes('research harness under R')));
});

test('a live run needs the spend flag, a run cap, the secrets and an out folder outside the repo', async () => {
  const set = await loadSet('x.json', reader(constructSet()));
  const g = (argv, env = ENV) =>
    harnessGates(parseHarnessArgs(['staging', 'x.json', ...argv]), env, set, design);
  assert.deepEqual(g(LIVE).reasons, []);
  assert.equal(g(LIVE).estimate_paise, 200 * ESTIMATE_PAISE_PER_RUN);
  assert.ok(
    g(['--run', '--max-runs', '200', '--out', OUT]).reasons.some((r) => r.includes('D-AHS-14')),
  );
  assert.ok(
    g(['--run', '--confirm-spend', 'yes', '--max-runs', '200', '--out', OUT]).reasons.some((r) =>
      r.includes('D-AHS-14'),
    ),
  );
  assert.ok(
    g(['--run', '--confirm-spend', 'D-AHS-14', '--max-runs', '10', '--out', OUT]).reasons.some(
      (r) => r.includes('--max-runs'),
    ),
  );
  assert.ok(
    g([
      '--run',
      '--confirm-spend',
      'D-AHS-14',
      '--max-runs',
      '200',
      '--out',
      'scripts',
    ]).reasons.some((r) => r.includes('outside the repository')),
  );
  assert.ok(
    g(LIVE, { ...ENV, OTP_TEST_CODE: '' }).reasons.some((r) => r.includes('OTP_TEST_CODE')),
  );
  assert.ok(g(LIVE, { ...ENV, DATABASE_URL: '' }).reasons.some((r) => r.includes('DATABASE_URL')));
  assert.ok(
    g(LIVE, {
      ...ENV,
      AHS_HARNESS_TARGETS: JSON.stringify({
        table: { phone: '9812345678', plan_id: PLAN_ID, object_id: 'table_1' },
      }),
    }).reasons.some((r) => r.includes('staging test number')),
  );
});

test('a dry run and every refusal make no request and no database call', async () => {
  const io = quiet();
  const read = reader(constructSet());
  const deps = { design, read, fetchImpl: throwingFetch, db: throwingDb };
  assert.equal(await main(['staging', 'x.json'], ENV, io, deps), 0);
  assert.ok(io.lines.some((l) => l.includes('Dry run: nothing was sent')));
  assert.equal(await main(['staging', 'x.json', '--run'], ENV, quiet(), deps), 1);
  assert.equal(
    await main(['staging', FIXTURE, ...LIVE], ENV, quiet(), {
      design,
      fetchImpl: throwingFetch,
      db: throwingDb,
    }),
    1,
  );
  assert.equal(
    await main(
      ['staging', 'x.json', ...LIVE],
      { ...ENV, AHS_HARNESS_BASE_URL: 'https://tatvaenvironment.com/api/v1' },
      quiet(),
      deps,
    ),
    1,
  );
});

/** A fake staging API holding one real plan scene (the real `@tatva/design` commands). */
function fakeApi({ disableAfter = Infinity } = {}) {
  let plan = design.applyPlanCommands(design.createBlankPlan('Harness'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5000,
      h_mm: 4000,
      name: 'D',
      room_type: 'living',
    },
  ]);
  plan = {
    ...plan,
    furniture: [
      {
        id: 'table_1',
        level_id: plan.levels[0].id,
        item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
        category: 'dining_table',
        x_mm: 1500,
        y_mm: 2000,
        rotation_deg: 0,
        size: {
          width_mm: 1200,
          depth_mm: 600,
          height_mm: 750,
          source: 'generic_standard',
          note: null,
        },
        elevation_mm: 0,
        front_access: 'none',
        floor_layer: false,
        layer_id: null,
        locked: false,
      },
    ],
  };
  let version = 1;
  let proposals = 0;
  const runs = new Map();
  const seen = [];
  const piece = () => plan.furniture[0];
  const json = (status, data) => ({ status, json: async () => data });
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    assert.equal(u.host, 'edge-staging-32ac.up.railway.app');
    const p = u.pathname.replace('/api/v1', '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    seen.push(`${init.method} ${p}`);
    if (p === '/auth/otp/request') return json(200, {});
    if (p === '/auth/otp/verify') return json(200, { session: { token: 'tok' } });
    if (p === `/plans/${PLAN_ID}/parts` && init.method === 'GET')
      return json(200, {
        plan_id: PLAN_ID,
        version,
        pieces: piece().part_spec
          ? [{ object_id: 'table_1', part_spec: piece().part_spec, checks: null }]
          : [],
      });
    if (p === `/plans/${PLAN_ID}/parts/apply`) {
      assert.ok(init.headers['Idempotency-Key']);
      plan = design.applyPlanCommands(plan, body.commands);
      version += 1;
      return json(200, { version, validation_record_ids: [], diff: [], piece: null });
    }
    if (p === `/plans/${PLAN_ID}/parts/proposals`) {
      proposals += 1;
      if (proposals > disableAfter) return json(503, { error: { code: 'AI_DISABLED' } });
      assert.equal(body.base_version, version);
      const id = RUN_ID(proposals);
      const m = /(\d+) mm tall/.exec(body.message);
      if (/Move/.test(body.message)) {
        runs.set(id, { tool_calls: [], route: 'placement', flags: { injection_suspected: false } });
        return json(201, {
          kind: 'route',
          run_id: id,
          route: 'placement',
          text: 'Placing is a plan change.',
        });
      }
      if (!m) {
        runs.set(id, { tool_calls: [], ask: 'Which size?', flags: { injection_suspected: false } });
        return json(201, {
          kind: 'question',
          run_id: id,
          reason: 'ask_user',
          question: 'Which size?',
          rule: null,
          repairs: 0,
        });
      }
      const call = {
        name: 'propose_part_edit',
        args: {
          object_id: 'table_1',
          changes: [
            { param: 'table_height', value: { value: Number(m[1]), unit: 'mm', quote: m[0] } },
          ],
          preserve: [],
        },
      };
      runs.set(id, { tool_calls: [call], flags: { injection_suspected: false } });
      const next = design.applyPlanCommands(plan, [
        {
          type: 'edit_part_params',
          furniture_id: 'table_1',
          params: { table_height: Number(m[1]) },
        },
      ]);
      return json(201, {
        kind: 'proposal',
        proposal: {
          proposal_id: id,
          plan_id: PLAN_ID,
          base_version: version,
          object_id: 'table_1',
          spec: next.furniture[0].part_spec,
          spec_hash: 'a'.repeat(64),
          diff: [],
          missing: [],
          expires_at: '2026-12-12T11:00:00.000Z',
        },
        summary: 'Height changed.',
        checks: { status: 'incomplete', checks_version: 'test', pieces: [], findings: [] },
        repairs: 0,
      });
    }
    throw new Error(`unexpected ${init.method} ${p}`);
  };
  const rows = [];
  const db = {
    turnRuns: async (id) => [
      {
        id,
        attempt: 0,
        output: runs.get(id),
        tokens_in: 900,
        tokens_out: 120,
        cost_paise: 5,
        latency_ms: 800,
        provider: 'anthropic',
        model_id: 'claude-sonnet-5-5',
        prompt_version: 'p1',
        status: 'done',
      },
    ],
    writeEvalRun: async (row) => {
      rows.push(row);
      return '11111111-2222-4333-8444-555555555555';
    },
  };
  return { fetchImpl, db, rows, seen };
}

test('a live run against a fake staging API scores every run and writes one ai_eval_runs row', async () => {
  const api = fakeApi();
  const files = [];
  const code = await main(['staging', 'x.json', ...LIVE], ENV, quiet(), {
    design,
    read: reader(constructSet()),
    fetchImpl: api.fetchImpl,
    db: api.db,
    sleep: async () => {},
    mkdir: () => {},
    write: (f, s) => files.push([f, s]),
  });
  assert.equal(code, 0);
  assert.equal(api.rows.length, 1);
  const row = api.rows[0];
  assert.equal(row.capability, 'part_model');
  assert.equal(row.set_version.length, 16);
  assert.equal(row.model_id, 'claude-sonnet-5-5');
  assert.equal(row.results.length, 200);
  assert.ok(!('cost_paise' in row.summary));
  assert.equal(row.summary.model_cost_paise_from_ai_runs, 1000);
  assert.equal(row.summary.metrics.correct.k, 200);
  assert.equal(row.summary.metrics.silent_wrong.k, 0);
  assert.equal(row.summary.metrics.dims_correct.k, 50);
  assert.equal(row.summary.metrics.route_recall.k, 100);
  assert.equal(row.summary.metrics.clarification_correct.k, 50);
  assert.ok(row.summary.metrics.silent_wrong.wilson95[1] > 0);
  assert.equal(row.summary.stopped, null);
  assert.ok(files[0][0].startsWith(OUT));
  assert.ok(!files[0][1].includes('not-a-real-code'));
  assert.ok(!files[0][1].includes('"tok"'));
  assert.ok(api.seen.includes(`POST /plans/${PLAN_ID}/parts/apply`));
  assert.match(INSERT_EVAL_RUN_SQL, /::text::jsonb/);
});

test('stops on AI_DISABLED and still writes the partial row', async () => {
  const api = fakeApi({ disableAfter: 3 });
  const io = quiet();
  const code = await main(['staging', 'x.json', ...LIVE], ENV, io, {
    design,
    read: reader(constructSet()),
    fetchImpl: api.fetchImpl,
    db: api.db,
    sleep: async () => {},
    mkdir: () => {},
    write: () => {},
  });
  assert.equal(code, 1);
  assert.equal(api.rows[0].results.length, 4);
  assert.equal(api.rows[0].summary.stopped, 'AI_DISABLED (503)');
  assert.ok(io.lines.some((l) => l.startsWith('STOPPED')));
});

test('tool calls are read from each model run output', () => {
  const calls = toolCallsOf([
    {
      id: 'r0',
      attempt: 0,
      output: { tool_calls: [{ name: 'propose_part_edit', args: { object_id: 'table_2' } }] },
    },
    { id: 'r1', attempt: 1, output: null },
  ]);
  assert.deepEqual(
    calls.map((c) => [c.name, c.object_id, c.attempt]),
    [['propose_part_edit', 'table_2', 0]],
  );
  assert.ok(readFileSync(FIXTURE, 'utf8').includes('TEST FIXTURE, NOT THE EVALUATION SET'));
});
