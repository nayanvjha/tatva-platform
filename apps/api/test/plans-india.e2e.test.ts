import {
  GeneratePlanResult,
  HOME_KIND_MESSAGE,
  PlanDetail,
  type PlanBrief,
  type PlanScene,
} from '@tatva/contracts';
import { DEFAULT_BRIEF, generatePlans } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * DS-051 (section 8): the server checks a saved plan with the same India data as the engine:
 * sourced room minimums, and Vastu `info` preferences only when Vastu is on and the facing is
 * set, narrowed to the preferences the person kept on. The generate route takes the old brief
 * (no `vastu_preferences`) and the new one, and the two new home kinds.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
const BASE = '/api/v1/plans';
const server = () => k.server();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

const brief: PlanBrief = {
  ...DEFAULT_BRIEF,
  bedrooms: 3,
  bathrooms: 2,
  extras: ['pooja'],
  facing: 'east',
  vastu: true,
};

function scene(b: PlanBrief): PlanScene {
  const r = generatePlans(b);
  if (!r.ok) throw new Error(r.reason);
  return r.variants[0]!.scene;
}

const save = async (s: PlanScene) =>
  PlanDetail.parse(
    (await request(server()).post(BASE).set(bearer(ho.token)).send({ scene: s }).expect(201)).body,
  );

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9773');
  await setFlag('features.plan_studio', true);
  ho = await k.homeowner('Meera Pillai', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('plans API with the India data (DS-051)', () => {
  it('1. a saved plan has sourced room minimums and Vastu info findings only when on with a facing', async () => {
    const on = await save(scene(brief));
    for (const f of on.findings.filter((x) => /^RM-0/.test(x.rule_id))) {
      expect(f.basis).toBe('regulation');
      expect(f.source).toMatch(/Haryana Building Code 2017/);
    }
    for (const f of on.findings.filter((x) => x.rule_id.startsWith('PL-VASTU'))) {
      expect(f.severity).toBe('info');
      expect(f.basis).toBe('preference');
      expect(f.message).not.toMatch(/violation|non-compliant|\bmust\b|required/i);
    }
    const noFacing = scene(brief);
    const off = await save({
      ...noFacing,
      facing: null,
      brief: { ...noFacing.brief!, facing: null },
    });
    expect(off.findings.some((f) => f.rule_id.startsWith('PL-VASTU'))).toBe(false);
    const none = await save({ ...noFacing, brief: { ...noFacing.brief!, vastu_preferences: [] } });
    expect(none.findings.some((f) => f.rule_id.startsWith('PL-VASTU'))).toBe(false);
    const vastuOff = await save({ ...noFacing, brief: { ...noFacing.brief!, vastu: false } });
    expect(vastuOff.findings.some((f) => f.rule_id.startsWith('PL-VASTU'))).toBe(false);
  });

  it('2. generate takes the old brief and the new one with chosen preferences', async () => {
    for (const b of [brief, { ...brief, vastu_preferences: ['PL-VASTU-01'] }]) {
      const res = GeneratePlanResult.parse(
        (
          await request(server())
            .post(`${BASE}/generate`)
            .set(bearer(ho.token))
            .send({ brief: b, engine: 'v2' })
            .expect(200)
        ).body,
      );
      expect(res.variants.length).toBeGreaterThan(0);
      if (b.vastu_preferences)
        for (const v of res.variants)
          for (const f of v.findings.filter((x) => x.rule_id.startsWith('PL-VASTU')))
            expect(f.rule_id).toBe('PL-VASTU-01');
    }
  });

  it('3. generate takes row_house and villa; an unknown home kind is a 400', async () => {
    for (const home of ['row_house', 'villa'] as const) {
      const res = GeneratePlanResult.parse(
        (
          await request(server())
            .post(`${BASE}/generate`)
            .set(bearer(ho.token))
            .send({
              brief: { ...brief, home, plot_width_mm: 11_000, plot_depth_mm: 15_000 },
              engine: 'v2',
            })
            .expect(200)
        ).body,
      );
      expect(res.variants.length).toBeGreaterThan(0);
    }
    const bad = await request(server())
      .post(`${BASE}/generate`)
      .set(bearer(ho.token))
      .send({ brief: { ...brief, home: 'castle' } });
    expect(bad.status).toBe(400);
    // The API answers with field paths only (no messages); the plain message is the contract's.
    expect(bad.body.error.details.fields).toContainEqual({
      path: 'brief.home',
      rule: 'invalid_value',
    });
    expect(HOME_KIND_MESSAGE).toMatch(/row house or a villa/);
  });
});
