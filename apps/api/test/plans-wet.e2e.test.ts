import { PlanDetail, type PlanScene, type RoomType } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * DS-052 (section 8): the server re-checks a saved plan with the same engine, so the water and
 * air rules come back on save: a lone bathroom gives PL-WET-01 and a kitchen with no outside
 * window gives PL-VENT-02. No new route.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
const BASE = '/api/v1/plans';
const server = () => k.server();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

const rect = (p: PlanScene, x: number, y: number, name: string, type: RoomType) =>
  applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: x,
    y_mm: y,
    w_mm: 3_000,
    h_mm: 3_000,
    name,
    room_type: type,
  });

const save = async (s: PlanScene) =>
  PlanDetail.parse(
    (await request(server()).post(BASE).set(bearer(ho.token)).send({ scene: s }).expect(201)).body,
  );

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9778');
  await setFlag('features.plan_studio', true);
  ho = await k.homeowner('Kavya Rao', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('plans API with the water and air checks (DS-052)', () => {
  it('1. a lone bathroom returns PL-WET-01 with the plumber pointer', async () => {
    let p = createBlankPlan('Lone bath');
    p = rect(p, 0, 0, 'Bathroom', 'bathroom');
    p = rect(p, 3_000, 0, 'Bedroom', 'bedroom');
    p = rect(p, 6_000, 0, 'Living', 'living');
    p = rect(p, 9_000, 0, 'Kitchen', 'kitchen');
    const saved = await save(p);
    const wet = saved.findings.filter((f) => f.rule_id === 'PL-WET-01');
    expect(wet.length).toBe(2);
    for (const f of wet) {
      expect(f.severity).toBe('warning');
      expect(f.basis).toBe('assumption');
      expect(f.message).toMatch(/ask a plumber or engineer\.$/);
    }
  });

  it('2. a kitchen with no outside window returns PL-VENT-02 citing the Haryana code', async () => {
    let p = createBlankPlan('Inside kitchen');
    for (let i = 0; i < 9; i++)
      p = rect(
        p,
        (i % 3) * 3_000,
        Math.floor(i / 3) * 3_000,
        i === 4 ? 'Kitchen' : `Room ${i + 1}`,
        i === 4 ? 'kitchen' : 'other',
      );
    const saved = await save(p);
    const vent = saved.findings.filter((f) => f.rule_id === 'PL-VENT-02');
    expect(vent).toHaveLength(1);
    expect(vent[0]!.basis).toBe('regulation');
    expect(vent[0]!.source).toMatch(/Haryana Building Code 2017.*7\.4\(3\)\(iv\)/);
  });
});
