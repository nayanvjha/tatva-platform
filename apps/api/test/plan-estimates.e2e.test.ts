import {
  AdminRateCard,
  PlanDetail,
  PlanEstimate,
  RateCardList,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * DS-058 run by BF-131: rate cards (staff entry, two-person publish, withdraw, audit) and the
 * estimate bands of a saved plan. SD-12 B, staged. Every figure below is a TEST FIXTURE, not a
 * rate: made up for the arithmetic, from no source.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ops: string;
let superAdmin: string;
let support: string;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let planId = '';

const server = () => h.app.getHttpServer();
const REASON = 'BF-131 rate card e2e (TEST FIXTURE)';
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const staffWrite = (cookie: string, path: string, body: object = {}, reason = REASON) => {
  const t = request(server())
    .post(`/api/v1/admin/studio/rate-cards${path}`)
    .set('Cookie', cookie)
    .set('Origin', ADMIN_ORIGIN);
  return (reason ? t.set('X-Action-Reason', encodeURIComponent(reason)) : t).send(body);
};

const HEADER = 'item_code,category,description,unit,budget_band,low_rupees,high_rupees,notes';
const CSV = [
  HEADER,
  'FX-FLOOR,flooring,TEST FIXTURE floor,sq_m,,100,150,fixture',
  'FX-SKIRT,skirting,TEST FIXTURE skirting,running_m,,10.50,20,',
  'FX-PAINT-B,wall_finish,TEST FIXTURE paint,sq_m,budget_friendly,10,12,',
  'FX-PAINT-P,wall_finish,TEST FIXTURE paint,sq_m,premium,25,40,',
].join('\n');

const card = (over: object = {}) => ({
  title: 'TEST FIXTURE, not a rate',
  source_kind: 'public_works_schedule',
  source_name: 'Test fixture schedule',
  source_url: 'https://example.test/fixture-schedule',
  edition: 'Fixture edition',
  city_slug: 'gurugram',
  effective_date: '2026-04-01',
  retrieved_on: '2026-11-01',
  review_by: '2027-03-31',
  band_method: 'Fixture: low and high made up for tests.',
  licence_note: 'Fixture: no licence; never shown to members.',
  csv: CSV,
  ...over,
});

function room(): PlanScene {
  return applyPlanCommand(createBlankPlan('Estimate flat'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
}

async function auditRows(action: string, entityId: string) {
  return h.db.sql<{ actor_type: string; reason: string }[]>`
    SELECT actor_type, reason FROM audit_log WHERE action = ${action} AND entity_id = ${entityId}`;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  k = conversationKit(h, '98131');
  ops = await staffSession(h, 'bf131-ops@tatva.test', 'ops');
  superAdmin = await staffSession(h, 'bf131-super@tatva.test', 'super_admin');
  support = await staffSession(h, 'bf131-support@tatva.test', 'support');
  await setFlag('features.plan_studio', true);
  ho = await k.homeowner('Rate Reader', 'homeowner');
  other = await k.homeowner('Other Reader', 'homeowner');
  planId = PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(ho.token))
        .send({ scene: room() })
        .expect(201)
    ).body,
  ).id;
});

afterAll(async () => {
  await h?.close();
});

describe('staff rate card entry (DS-058 item 5)', () => {
  it('refuses a file with any bad row and writes nothing', async () => {
    const bad = [
      HEADER,
      'FX-1,flooring,ok,sq_yard,,1,2,',
      'FX-2,flooring,=SUM(A1),sq_m,,1,2,',
      'FX-3,skirting,ok,running_m,,9,2,',
      'FX-4,area,ok,sq_m,,1,2,',
      'FX-5,doors,ok,nos,,1,2,',
      'FX-5,windows,ok,nos,,1,2,',
    ].join('\n');
    const res = await staffWrite(ops, '', card({ csv: bad }));
    expect(res.status).toBe(422);
    expect(errorOf(res.body).code).toBe('RATE_CARD_INVALID');
    const rows = (
      res.body.error.details.rows as { row: number; column: string; code: string }[]
    ).map((r) => `${r.row}:${r.column}:${r.code}`);
    expect(rows).toEqual([
      '2:unit:TYPE',
      '3:description:FORMULA',
      '4:low_rupees:RANGE',
      '5:category:TYPE',
      '7:item_code:DUPLICATE',
    ]);
    expect(await h.db.sql`SELECT 1 FROM rate_cards`).toHaveLength(0);
  });

  it('refuses a wrong header, a future retrieval date and an unlisted city', async () => {
    const header = await staffWrite(ops, '', card({ csv: 'a,b\n1,2' }));
    expect((header.body.error.details.rows as { code: string }[])[0]!.code).toBe('HEADER');
    expect((await staffWrite(ops, '', card({ retrieved_on: '2999-01-01' }))).status).toBe(400);
    expect((await staffWrite(ops, '', card({ city_slug: 'atlantis' }))).status).toBe(400);
    expect((await staffWrite(ops, '', card({ source_url: 'http://example.test/x' }))).status).toBe(
      400,
    );
  });

  it('needs a reason, and Support may read but not enter', async () => {
    expect((await staffWrite(ops, '', card(), '')).status).toBe(400);
    const s = await staffWrite(support, '', card());
    expect(errorOf(s.body).code).toBe('STAFF_ROLE_REQUIRED');
    await request(server())
      .get('/api/v1/admin/studio/rate-cards')
      .set('Cookie', support)
      .set('Origin', ADMIN_ORIGIN)
      .expect(200);
  });
});

describe('two-person publish, withdraw and audit (D-DS-329)', () => {
  let cardId = '';

  it('enters a draft (audited) that members cannot see', async () => {
    const res = await staffWrite(ops, '', card());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const created = AdminRateCard.parse(res.body);
    cardId = created.id;
    expect(created.status).toBe('draft');
    expect(created.item_count).toBe(4);
    expect(created.items.find((i) => i.item_code === 'FX-SKIRT')!.low_paise).toBe(1_050);
    expect(created.city_name).toBe('Gurugram');
    expect(await auditRows('rate_card.create', cardId)).toEqual([
      { actor_type: 'staff', reason: REASON },
    ]);
    await setFlag('features.plan_estimates', true);
    await setFlag('features.plan_estimates_display', true);
    const list = RateCardList.parse(
      (await request(server()).get('/api/v1/rate-cards?city=gurugram').expect(200)).body,
    );
    expect(list.data).toEqual([]);
  });

  it('refuses a publish by the staff member who entered it', async () => {
    const res = await staffWrite(ops, `/${cardId}/publish`);
    expect(res.status).toBe(409);
    expect(errorOf(res.body).code).toBe('RATE_CARD_STATE');
    expect(res.body.error.details.reason).toBe('same_staff');
    expect(await auditRows('rate_card.publish', cardId)).toEqual([]);
  });

  it('publishes by a second staff member (audited); then it cannot be published again', async () => {
    const res = await staffWrite(superAdmin, `/${cardId}/publish`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const published = AdminRateCard.parse(res.body);
    expect(published.status).toBe('published');
    expect(published.published_by).toBe('bf131-super@tatva.test');
    expect(published.entered_by).toBe('bf131-ops@tatva.test');
    expect(await auditRows('rate_card.publish', cardId)).toEqual([
      { actor_type: 'staff', reason: REASON },
    ]);
    expect((await staffWrite(superAdmin, `/${cardId}/publish`)).body.error.details.reason).toBe(
      'state',
    );
  });

  it('members read the published card with source, city and dates', async () => {
    const list = RateCardList.parse(
      (await request(server()).get('/api/v1/rate-cards?city=gurugram').expect(200)).body,
    );
    expect(list.data).toHaveLength(1);
    const c = list.data[0]!;
    expect([c.title, c.city_name, c.effective_date, c.source_name]).toEqual([
      'TEST FIXTURE, not a rate',
      'Gurugram',
      '2026-04-01',
      'Test fixture schedule',
    ]);
    // Staff-only fields never reach a member.
    expect(JSON.stringify(c)).not.toMatch(/licence_note|entered_by|bf131-/);
    expect(
      RateCardList.parse(
        (await request(server()).get('/api/v1/rate-cards?city=noida').expect(200)).body,
      ).data,
    ).toEqual([]);
  });

  it("gives the owner's plan bands from the card, no total, and 404 to anyone else", async () => {
    const res = await request(server())
      .get(`/api/v1/plans/${planId}/estimate?budget=premium`)
      .set(bearer(ho.token));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const est = PlanEstimate.parse(res.body);
    expect(est.label).toBe('estimate');
    expect(est.card.id).toBe(cardId);
    const floor = est.lines.find((l) => l.category === 'flooring')!;
    expect(floor.low_paise).toBe(Math.round(floor.rated_quantity * 100 * 100));
    expect(est.lines.find((l) => l.category === 'wall_finish')!.item_code).toBe('FX-PAINT-P');
    expect(est.not_covered.length).toBeGreaterThan(0);
    expect(JSON.stringify(est)).not.toMatch(/total/i);
    await request(server())
      .get(`/api/v1/plans/${planId}/estimate`)
      .set(bearer(other.token))
      .expect(404);
    const none = await request(server())
      .get(`/api/v1/plans/${planId}/estimate?city=noida`)
      .set(bearer(ho.token));
    expect(none.status).toBe(422);
    expect(errorOf(none.body).code).toBe('PLAN_ESTIMATE_NO_CARD');
  });

  it('withdraws (audited); the card stays for the record and members no longer get it', async () => {
    const res = await staffWrite(ops, `/${cardId}/withdraw`);
    expect(res.status).toBe(200);
    expect(AdminRateCard.parse(res.body).status).toBe('withdrawn');
    expect(await auditRows('rate_card.withdraw', cardId)).toEqual([
      { actor_type: 'staff', reason: REASON },
    ]);
    expect(
      RateCardList.parse(
        (await request(server()).get('/api/v1/rate-cards?city=gurugram').expect(200)).body,
      ).data,
    ).toEqual([]);
    const est = await request(server())
      .get(`/api/v1/plans/${planId}/estimate`)
      .set(bearer(ho.token));
    expect(errorOf(est.body).code).toBe('PLAN_ESTIMATE_NO_CARD');
    expect((await staffWrite(ops, `/${cardId}/withdraw`)).status).toBe(409);
    await setFlag('features.plan_estimates', false);
    await setFlag('features.plan_estimates_display', false);
  });
});

describe('no money movement and no AI (DS-058 items 10 and 11)', () => {
  const API = join(__dirname, '..');
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
    );

  it('the module imports no payment, ledger, invoice or AI code', () => {
    for (const f of files(join(API, 'src/modules/plan-estimates'))) {
      const src = readFileSync(f, 'utf8');
      const imports = src.match(/from '[^']+'/g) ?? [];
      for (const i of imports)
        expect(i, f).not.toMatch(/pay|ledger|invoice|escrow|\/ai\b|@tatva\/ai/i);
    }
  });

  it('no AI code references the new tables', () => {
    const dirs = [join(API, 'src/modules/ai'), join(API, '../../packages/ai/src')];
    for (const d of dirs)
      for (const f of files(d))
        expect(readFileSync(f, 'utf8'), f).not.toMatch(
          /rate_cards|rate_card_items|plan_quotes|plan_quote_acceptances/,
        );
  });
});
