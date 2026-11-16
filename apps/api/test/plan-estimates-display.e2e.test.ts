import { PlanDetail } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * BF-131 requirement 4 (D-BF-1312): members get no rupee band without the display permission.
 * A published card (a TEST FIXTURE, not a rate) exists; with `features.plan_estimates` on and
 * `features.plan_estimates_display` off, both member reads stay 404. Only with both on do they
 * answer, and turning display off again hides them at once.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let planId = '';
const server = () => h.app.getHttpServer();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const reads = async () => [
  (await request(server()).get('/api/v1/rate-cards?city=gurugram')).status,
  (await request(server()).get(`/api/v1/plans/${planId}/estimate`).set(bearer(ho.token))).status,
];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  k = conversationKit(h, '98132');
  await setFlag('features.plan_studio', true);
  ho = await k.homeowner('Display Reader', 'homeowner');
  const scene = applyPlanCommand(createBlankPlan('Display flat'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
  planId = PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(ho.token))
        .send({ scene })
        .expect(201)
    ).body,
  ).id;
  const [a] = await h.db.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('bf131-d1@tatva.test', 'A', 'ops') RETURNING id`;
  const [b] = await h.db.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('bf131-d2@tatva.test', 'B', 'ops') RETURNING id`;
  const [card] = await h.db.sql<{ id: string }[]>`
    INSERT INTO rate_cards (title, source_kind, source_name, source_url, edition, city_slug,
                            effective_date, retrieved_on, review_by, band_method, licence_note,
                            entered_by_staff_id)
    VALUES ('TEST FIXTURE, not a rate', 'public_works_schedule', 'Fixture', 'https://example.test/d',
            'Fixture', 'gurugram', '2026-04-01', '2026-11-01', '2027-03-31', 'Fixture', 'Fixture',
            ${a!.id})
    RETURNING id`;
  await h.db.sql`
    INSERT INTO rate_card_items (card_id, item_code, category, description, unit, low_paise, high_paise)
    VALUES (${card!.id}, 'FX-1', 'flooring', 'TEST FIXTURE', 'sq_m', 100, 200)`;
  await h.db.sql`
    UPDATE rate_cards SET status = 'published', published_at = now(), published_by_staff_id = ${b!.id}
     WHERE id = ${card!.id}`;
});

afterAll(async () => {
  await h?.close();
});

describe('member bands need the display permission (D-BF-1312)', () => {
  it('is 404 with everything off (the seeded state)', async () => {
    expect(await reads()).toEqual([404, 404]);
  });

  it('is still 404 with estimates on but display off', async () => {
    await setFlag('features.plan_estimates', true);
    expect(await reads()).toEqual([404, 404]);
  });

  it('is still 404 with display on but estimates off', async () => {
    await setFlag('features.plan_estimates', false);
    await setFlag('features.plan_estimates_display', true);
    expect(await reads()).toEqual([404, 404]);
  });

  it('answers only with both on, and hides again when display goes off', async () => {
    await setFlag('features.plan_estimates', true);
    expect(await reads()).toEqual([200, 200]);
    await setFlag('features.plan_estimates_display', false);
    expect(await reads()).toEqual([404, 404]);
  });
});
