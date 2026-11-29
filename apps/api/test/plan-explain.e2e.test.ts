import { randomUUID } from 'node:crypto';
import { ErrorEnvelope, PlanDetail, PlanExplainResult, type PlanBrief } from '@tatva/contracts';
import { EXPLAIN_ADVICE_NOTE, generatePlans, validatePlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanAiService } from '../src/modules/plans/plan-ai.service';
import { planFixture } from './ai/plan-eval/plans';
import { FAKE_FALLBACK_MODEL, runsOf, useFallbackRoute } from './fallback-route';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * DS-046 (sub-task 8, D-DS-272): `POST /api/v1/plans/:id/explain` against the real database and
 * seeds. The server recomputes the finding from the stored version and refuses a rule id that the
 * checker does not raise there; with every seed the rule-table template answers and no model is
 * called; with `plan_explain` switched on in the test database the fake rewords it (one `ai_runs`
 * row); a misbehaving model output falls back to the template. Nothing is written to the plan.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let planId: string;
let genId: string;
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const URL = (id: string) => `/api/v1/plans/${id}/explain`;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
let seededCaps: Record<string, boolean>;
const scene = planFixture('apt_2bhk');
const finding = validatePlan(scene)[0]!;

const post = (token: string, body: object, id = planId) =>
  request(server()).post(URL(id)).set(bearer(token)).send(body);
const ok = async (body: object, id = planId) => {
  const res = await post(ho.token, body, id);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return PlanExplainResult.parse(res.body);
};
const explainRuns = async () =>
  (
    await h.db.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${ho.userId} AND capability = 'plan_explain'`
  )[0]!.n;
const target = { kind: 'finding', rule_id: finding.rule_id, element_ids: finding.element_ids };

const brief: PlanBrief = {
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 12_000,
  facing: 'east',
  bedrooms: 2,
  bathrooms: 2,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: false,
  budget: 'unknown',
};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  const member = memberFactory(h, '9857');
  ho = await member('Kavya Rao', 'homeowner');
  other = await member('Arjun Sethi', 'homeowner');
  const [caps] = await h.db.sql<{ value: Record<string, boolean> }[]>`
    SELECT value FROM settings WHERE key = 'ai.capabilities'`;
  seededCaps = caps!.value;
  await setting('features.plan_studio', { enabled: true });
  const create = async (s: unknown) =>
    PlanDetail.parse(
      (
        await request(server())
          .post('/api/v1/plans')
          .set(bearer(ho.token))
          .send({ scene: s })
          .expect((res) => expect(res.status, JSON.stringify(res.body)).toBe(201))
      ).body,
    ).id;
  planId = await create(scene);
  const gen = generatePlans(brief);
  if (!gen.ok) throw new Error('generator refused the test brief');
  expect(gen.variants[0]!.scene.brief).toBeTruthy();
  genId = await create(gen.variants[0]!.scene);
  await setting('features.ai', { enabled: true });
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing' AND language = 'en' AND effective_at <= now()
     ORDER BY effective_at DESC LIMIT 1`;
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
    .expect(201);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await setting('features.plan_studio', { enabled: true });
  await setting('features.ai', { enabled: false });
  await setting('ai.capabilities', seededCaps);
});

describe('POST /plans/:id/explain (DS-046)', () => {
  it('with every seed: the rule-table template for a recomputed finding, its catalogue entry and source, no model run', async () => {
    expect(seededCaps.plan_explain).toBe(false);
    const runs = await explainRuns();
    const r = await ok({ version: 1, target });
    expect(r.explanation.reader).toBe('rules');
    expect(r.fallback_reason).toBe('ai_off');
    expect(r.explanation.citations).toEqual([{ rule_id: finding.rule_id }]);
    expect(r.explanation.text.startsWith(finding.message)).toBe(true);
    expect(r.rules.map((e) => e.id)).toEqual([finding.rule_id]);
    expect(r.sources).toEqual([
      {
        rule_id: finding.rule_id,
        source: r.rules[0]!.source_from === 'none' ? null : finding.source,
      },
    ]);
    expect(r.explanation.text).not.toContain(EXPLAIN_ADVICE_NOTE);
    expect(await explainRuns()).toBe(runs);
  });

  it('explains a generated layout from the stored brief, and 404s an index out of range or a plan with no brief', async () => {
    const r = await ok({ version: 1, target: { kind: 'variant', index: 0 } }, genId);
    expect(r.explanation.citations[0]).toEqual({ rule_id: 'PL-GEN-ROOMS' });
    expect(r.explanation.text).toContain('faces east');
    expect(
      (await post(ho.token, { version: 1, target: { kind: 'variant', index: 5 } }, genId)).status,
    ).toBe(404);
    const noBrief = await post(ho.token, { version: 1, target: { kind: 'variant', index: 0 } });
    expect(noBrief.status).toBe(scene.brief ? 200 : 404);
  });

  it('refuses a rule id or element ids the checker does not raise on that version (404)', async () => {
    const foreign = await post(ho.token, {
      version: 1,
      target: { kind: 'finding', rule_id: 'PL-STAIR-01', element_ids: [] },
    });
    expect(foreign.status).toBe(404);
    expect(code(foreign.body)).toBe('NOT_FOUND');
    const moved = await post(ho.token, {
      version: 1,
      target: { ...target, element_ids: ['room99'] },
    });
    expect(moved.status).toBe(404);
  });

  it('is the owner’s only (404), needs a session (401), refuses a stale version (409) and a bad body (400)', async () => {
    expect((await post(other.token, { version: 1, target })).status).toBe(404);
    expect((await post(ho.token, { version: 1, target }, randomUUID())).status).toBe(404);
    expect((await request(server()).post(URL(planId)).send({ version: 1, target })).status).toBe(
      401,
    );
    const stale = await post(ho.token, { version: 2, target });
    expect(stale.status).toBe(409);
    expect(code(stale.body)).toBe('DESIGN_VERSION_CONFLICT');
    expect(
      (
        await post(ho.token, {
          version: 1,
          target: { kind: 'finding', rule_id: 'rm-02', element_ids: [] },
        })
      ).status,
    ).toBe(400);
    expect((await post(ho.token, { version: 1, target, finding })).status).toBe(400);
    await setting('features.plan_studio', { enabled: false });
    expect((await post(ho.token, { version: 1, target })).status).toBe(404);
  });

  it('switched on: the fake answers as the model with one ai_runs row and the template words', async () => {
    await setting('features.ai', { enabled: true });
    await setting('ai.capabilities', { ...seededCaps, plan_explain: true });
    const runs = await explainRuns();
    const r = await ok({ version: 1, target });
    expect(r.explanation.reader).toBe('model');
    expect(r.fallback_reason).toBeUndefined();
    expect(r.run_id).toBeTruthy();
    expect(r.explanation.citations).toEqual([{ rule_id: finding.rule_id }]);
    expect(await explainRuns()).toBe(runs + 1);
  });

  it('W0.05 AC-06: the primary fails, the fallback answers through callCapability, one run names it', async () => {
    await setting('features.ai', { enabled: true });
    await setting('ai.capabilities', { ...seededCaps, plan_explain: true });
    // Older runs out of the dedupe window, so this call asks the model again.
    await h.db
      .sql`UPDATE ai_runs SET created_at = created_at - interval '30 days' WHERE user_id = ${ho.userId}`;
    const before = (await runsOf(h, ho.userId, 'plan_explain')).length;
    const restore = await useFallbackRoute(h, 'plan_explain');
    try {
      const r = await ok({ version: 1, target });
      expect(r.explanation.reader).toBe('model');
      const runs = await runsOf(h, ho.userId, 'plan_explain');
      expect(runs).toHaveLength(before + 1);
      expect(runs[0]).toMatchObject({
        id: r.run_id,
        status: 'done',
        answered_model: FAKE_FALLBACK_MODEL,
      });
    } finally {
      await restore();
    }
  });

  it('switched on: a misbehaving model output falls back to the template, never an error', async () => {
    await setting('features.ai', { enabled: true });
    await setting('ai.capabilities', { ...seededCaps, plan_explain: true });
    const planAi = h.app.get(PlanAiService);
    const flags = { injection_suspected: false };
    const spy = vi.spyOn(planAi, 'call');
    spy.mockResolvedValueOnce({
      ok: true,
      run_id: randomUUID(),
      replayed: false,
      output: { explanations: [{ rule_id: 'RM-09', text: 'Small room.' }], flags },
    });
    const foreign = await ok({ version: 1, target });
    expect(foreign).toMatchObject({
      fallback_reason: 'model_refused',
      explanation: { reader: 'rules' },
    });
    spy.mockResolvedValueOnce({
      ok: true,
      run_id: randomUUID(),
      replayed: false,
      output: {
        explanations: [
          { rule_id: finding.rule_id, text: 'This is structurally safe and will be approved.' },
        ],
        flags,
      },
    });
    expect((await ok({ version: 1, target })).fallback_reason).toBe('model_refused');
    spy.mockResolvedValueOnce({
      ok: false,
      run_id: randomUUID(),
      refusal: 'blocked_policy',
      issues: [{ path: '$.explanations[0].text', rule: 'unsourced_number' }],
      error_code: 'POLICY_BLOCKED',
    });
    expect((await ok({ version: 1, target })).fallback_reason).toBe('model_refused');
    spy.mockResolvedValueOnce({
      ok: false,
      run_id: randomUUID(),
      refusal: 'unavailable',
      issues: [],
      error_code: 'TIMED_OUT',
    });
    const failed = await ok({ version: 1, target });
    expect(failed.fallback_reason).toBe('model_failed');
    expect(failed.explanation.text.startsWith(finding.message)).toBe(true);
  });
});
