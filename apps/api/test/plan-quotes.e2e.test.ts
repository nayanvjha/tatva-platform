import { randomUUID } from 'node:crypto';
import {
  PlanDetail,
  PlanQuoteLink,
  PlanQuoteList,
  QuoteAcceptance,
  QuoteCompare,
  quotationTotals,
  type QuotationBody,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * DS-058 items 7 to 11 run by BF-131: vendor quotes linked to a plan version. A homeowner links a
 * quotation a professional sent in their own conversation; the professional's figures are copied
 * as sent; compare; accept and withdraw with an append-only history; no money moves. Behind
 * `features.plan_quotes` (seeded off). The figures in the quotations are TEST FIXTURES.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let stranger: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let pro2: { token: string; userId: string; proId: string };
let conversationId = '';
let conversation2 = '';
let planId = '';
const server = () => h.app.getHttpServer();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

const body = (rate: number, validUntil = '2099-12-31'): QuotationBody => ({
  groups: [
    {
      name: 'Flooring',
      lines: [
        {
          description: 'Vitrified tiles, TEST FIXTURE',
          unit: 'sq_m',
          qty: 8.32,
          rate_paise: rate,
          to_be_confirmed: false,
        },
        {
          description: 'Skirting',
          unit: 'running_m',
          qty: 11,
          rate_paise: null,
          to_be_confirmed: true,
        },
      ],
    },
  ],
  gst_mode: 'exclusive',
  gst_rate_percent: 18,
  inclusions: '',
  exclusions: '',
  terms: '',
  valid_until: validUntil,
});

async function document(
  conv: string,
  author: string,
  opts: {
    rate?: number;
    sent?: boolean;
    tool?: string;
    replaces?: string;
    version?: number;
    validUntil?: string;
  } = {},
) {
  const [row] = await h.db.sql<{ id: string }[]>`
    INSERT INTO pro_documents (conversation_id, author_user_id, tool, version, title, body,
                               replaces_document_id, sent_at)
    VALUES (${conv}, ${author}, ${opts.tool ?? 'quotation'}::pro_tool, ${opts.version ?? 1},
            'Flooring quote', ${JSON.stringify(body(opts.rate ?? 50_000, opts.validUntil))}::jsonb,
            ${opts.replaces ?? null}, ${opts.sent === false ? null : new Date().toISOString()})
    RETURNING id`;
  return row!.id;
}

const Q = () => `/api/v1/plans/${planId}/quotes`;
const link = (token: string, docId: string, version = 1, key = randomUUID()) =>
  request(server())
    .post(Q())
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send({ pro_document_id: docId, plan_version: version });
const accept = (token: string, id: string) =>
  request(server())
    .post(`${Q()}/${id}/accept`)
    .set(bearer(token))
    .send({ confirm: true, wording_version: 'qa-1' });
const withdraw = (token: string, id: string) =>
  request(server())
    .post(`${Q()}/${id}/withdraw-acceptance`)
    .set(bearer(token))
    .send({ confirm: true });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  k = conversationKit(h, '98133');
  await setFlag('features.plan_studio', true);
  ho = await k.homeowner('Quote Owner', 'homeowner');
  stranger = await k.homeowner('Quote Stranger', 'homeowner');
  pro = await k.verifiedPro('Fixture Builders');
  pro2 = await k.verifiedPro('Second Fixture Studio');
  conversationId = (await k.enquire(ho.token, pro.proId)).conversation.id;
  conversation2 = (await k.enquire(ho.token, pro2.proId)).conversation.id;
  const scene = applyPlanCommand(createBlankPlan('Quote flat'), {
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
});

afterAll(async () => {
  await h?.close();
});

describe('switch (seeded off)', () => {
  it('every quote route is 404 while features.plan_quotes is off', async () => {
    const doc = await document(conversationId, pro.userId);
    expect((await request(server()).get(Q()).set(bearer(ho.token))).status).toBe(404);
    expect((await link(ho.token, doc)).status).toBe(404);
    await setFlag('features.plan_quotes', true);
  });
});

describe('linking (DS-058 item 7)', () => {
  let docId = '';
  let linkId = '';

  it("links a sent quotation from the owner's conversation, copying the figures as sent", async () => {
    docId = await document(conversationId, pro.userId);
    const res = await link(ho.token, docId);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const l = PlanQuoteLink.parse(res.body);
    linkId = l.id;
    expect(l.professional_name).toBe('Fixture Builders');
    expect(l.body).toEqual(body(50_000));
    expect(l.totals).toEqual(quotationTotals(body(50_000)));
    expect(l.status).toBe('linked');
    expect(l.snapshot_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('replays the same key, and refuses a second link of the same document', async () => {
    const key = randomUUID();
    const d = await document(conversationId, pro.userId, { rate: 60_000 });
    const first = await link(ho.token, d, 1, key);
    const again = await link(ho.token, d, 1, key);
    expect(first.status).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.id).toBe(first.body.id);
    const dup = await link(ho.token, docId);
    expect(dup.status).toBe(409);
    expect(errorOf(dup.body).code).toBe('PLAN_QUOTE_LINKED');
  });

  it('is 404 for a draft, for another tool, for a stranger, and for a missing version', async () => {
    const draft = await document(conversationId, pro.userId, { sent: false });
    expect((await link(ho.token, draft)).status).toBe(404);
    const brief = await document(conversationId, pro.userId, { tool: 'client_update' });
    expect((await link(ho.token, brief)).status).toBe(404);
    expect((await link(stranger.token, docId)).status).toBe(404);
    expect((await link(ho.token, docId, 9)).status).toBe(404);
  });

  it('a newer sent version supersedes the older link (DS-058 item 8)', async () => {
    const older = await document(conversationId, pro.userId, { rate: 70_000 });
    const olderLink = PlanQuoteLink.parse((await link(ho.token, older)).body);
    const newer = await document(conversationId, pro.userId, {
      rate: 65_000,
      replaces: older,
      version: 2,
    });
    const listed = PlanQuoteList.parse(
      (await request(server()).get(Q()).set(bearer(ho.token)).expect(200)).body,
    );
    expect(listed.data.find((l) => l.id === olderLink.id)!.newer_document_id).toBe(newer);
    expect((await link(ho.token, newer)).status).toBe(201);
    const after = PlanQuoteList.parse(
      (await request(server()).get(Q()).set(bearer(ho.token)).expect(200)).body,
    );
    expect(after.data.find((l) => l.id === olderLink.id)!.status).toBe('superseded');
  });

  it('refuses a link across a block', async () => {
    const d = await document(conversation2, pro2.userId);
    await h.db
      .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${ho.userId}, ${pro2.userId})`;
    const res = await link(ho.token, d);
    expect(errorOf(res.body).code).toBe('BLOCKED');
    await h.db.sql`DELETE FROM blocks WHERE blocker_user_id = ${ho.userId}`;
  });

  it('compares up to four, beside the plan quantities, and refuses more', async () => {
    const d2 = await document(conversation2, pro2.userId, { rate: 55_000 });
    const second = PlanQuoteLink.parse((await link(ho.token, d2)).body);
    const res = await request(server())
      .get(`${Q()}/compare?ids=${linkId},${second.id}`)
      .set(bearer(ho.token));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const cmp = QuoteCompare.parse(res.body);
    expect(cmp.quotes.map((q) => q.professional_name)).toEqual([
      'Fixture Builders',
      'Second Fixture Studio',
    ]);
    expect(cmp.quotes[0]!.groups[0]!.lines[0]!.amount_paise).toBe(Math.round(8.32 * 50_000));
    expect(cmp.quotes[0]!.groups[0]!.lines[1]!.amount_paise).toBeNull();
    expect(cmp.boq.find((b) => b.category === 'flooring')!.quantity).toBe(8.32);
    const five = Array.from({ length: 5 }, () => randomUUID()).join(',');
    expect(
      (await request(server()).get(`${Q()}/compare?ids=${five}`).set(bearer(ho.token))).status,
    ).toBe(400);
    expect(
      (await request(server()).get(`${Q()}/compare?ids=${linkId}`).set(bearer(stranger.token)))
        .status,
    ).toBe(404);
  });

  it('accepts once per plan version, records it, withdraws, and keeps the history append-only', async () => {
    const res = await accept(ho.token, linkId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const a = QuoteAcceptance.parse(res.body);
    expect(a.wording).toMatch(
      /^I accept this quotation from Fixture Builders dated \d{4}-\d{2}-\d{2} for plan Quote flat version 1\. This records my choice in Tatva\. It is not a payment and Tatva is not a party to any agreement\.$/,
    );
    // A second quote for the same version cannot be accepted while one is.
    const list = PlanQuoteList.parse((await request(server()).get(Q()).set(bearer(ho.token))).body);
    const another = list.data.find((l) => l.status === 'linked' && l.id !== linkId)!;
    const second = await accept(ho.token, another.id);
    expect(second.status).toBe(409);
    expect(second.body.error.details.reason).toBe('another_accepted');
    // Accepted cannot be unlinked; withdraw first.
    const del = await request(server()).delete(`${Q()}/${linkId}`).set(bearer(ho.token));
    expect(del.status).toBe(409);
    expect((await withdraw(ho.token, linkId)).status).toBe(200);
    expect((await withdraw(ho.token, linkId)).status).toBe(409);
    const history = await h.db.sql<
      { action: string; by_user_id: string; wording_version: string }[]
    >`
      SELECT action, by_user_id, wording_version FROM plan_quote_acceptances
       WHERE quote_id = ${linkId} ORDER BY at`;
    expect(history).toEqual([
      { action: 'accepted', by_user_id: ho.userId, wording_version: 'qa-1' },
      { action: 'withdrawn', by_user_id: ho.userId, wording_version: 'qa-1' },
    ]);
    await expect(
      h.db.sql`UPDATE plan_quote_acceptances SET action = 'accepted' WHERE quote_id = ${linkId}`,
    ).rejects.toThrow(/append-only/);
    // W0.04 (AC-02, AC-09): each decision wrote exactly one approvals row; the plan's home project
    // (or none) is the row's project, and the existing flow answered as before.
    const [plan] = await h.db.sql<{ project_id: string | null }[]>`
      SELECT project_id FROM home_plans WHERE id = ${planId}`;
    const rows = await h.db.sql<
      {
        decision: string;
        scope: string;
        approver_role: string;
        subject_version: number;
        content_hash: string;
        home_project_id: string | null;
        supersedes_id: string | null;
      }[]
    >`
      SELECT decision, scope, approver_role, subject_version, content_hash, home_project_id, supersedes_id
        FROM approvals WHERE subject_kind = 'plan_quote' AND subject_id = ${linkId}
       ORDER BY decided_at`;
    expect(rows.map((r) => [r.decision, r.scope, r.approver_role, r.subject_version])).toEqual([
      ['approved', 'commercial', 'homeowner', 1],
      ['withdrawn', 'commercial', 'homeowner', 1],
    ]);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.content_hash))).toBe(true);
    expect(rows.every((r) => r.home_project_id === (plan!.project_id ?? null))).toBe(true);
    expect(rows[1]!.supersedes_id).not.toBeNull();
    // The confirmation must be the fixed wording version with a tick.
    const bare = await request(server())
      .post(`${Q()}/${linkId}/accept`)
      .set(bearer(ho.token))
      .send({ confirm: false, wording_version: 'qa-1' });
    expect(bare.status).toBe(400);
  });

  it('refuses an expired quotation, and a professional cannot accept', async () => {
    const old = await document(conversationId, pro.userId, {
      rate: 40_000,
      validUntil: '2020-01-01',
    });
    const l = PlanQuoteLink.parse((await link(ho.token, old)).body);
    const res = await accept(ho.token, l.id);
    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('expired');
    expect((await accept(pro.token, l.id)).status).toBe(403);
  });

  it('unlinks a linked quote (not shown afterwards); no money row exists anywhere', async () => {
    const res = await request(server()).delete(`${Q()}/${linkId}`).set(bearer(ho.token));
    expect(res.status).toBe(204);
    const list = PlanQuoteList.parse((await request(server()).get(Q()).set(bearer(ho.token))).body);
    expect(list.data.some((l) => l.id === linkId)).toBe(false);
    const money = await h.db.sql<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name ~ '(payment|ledger|invoice|escrow|deposit)'
         -- G-24: AI credits are a usage allowance, not money (no payments until MVP-D-002).
         AND table_name <> 'credit_ledger'`;
    expect(money).toEqual([]);
  });
});

describe('W0.02 stale quotes and the accept audit trail', () => {
  const save = async () => {
    const cur = PlanDetail.parse(
      (await request(server()).get(`/api/v1/plans/${planId}`).set(bearer(ho.token)).expect(200))
        .body,
    );
    await request(server())
      .put(`/api/v1/plans/${planId}`)
      .set(bearer(ho.token))
      .send({
        base_version: cur.current_version,
        scene: { ...cur.scene, name: `Quote flat ${cur.current_version + 1}` },
      })
      .expect(200);
    return cur.current_version + 1;
  };
  const auditOf = (linkId: string) =>
    h.db.sql<{ action: string; after: Record<string, unknown> }[]>`
      SELECT action, after FROM audit_log WHERE entity_type = 'plan_quote' AND entity_id = ${linkId}
       ORDER BY created_at`;

  it('AC-08: accepting a quote for the current version records it and writes plan_quote.accepted; withdrawing writes plan_quote.withdrawn', async () => {
    const cur = PlanDetail.parse(
      (await request(server()).get(`/api/v1/plans/${planId}`).set(bearer(ho.token)).expect(200))
        .body,
    );
    const doc = await document(conversation2, pro2.userId, { rate: 47_000 });
    const l = PlanQuoteLink.parse((await link(ho.token, doc, cur.current_version)).body);
    expect((await accept(ho.token, l.id)).status).toBe(200);
    expect((await withdraw(ho.token, l.id)).status).toBe(200);
    const audit = await auditOf(l.id);
    expect(audit.map((a) => a.action)).toEqual(['plan_quote.accepted', 'plan_quote.withdrawn']);
    expect(audit[0]!.after).toMatchObject({ plan_id: planId, plan_version: cur.current_version });
    const [names] = await h.db.sql<{ linker: string | null; accepter: string | null }[]>`
      SELECT q.linked_by_name_snapshot AS linker,
             (SELECT by_name_snapshot FROM plan_quote_acceptances WHERE quote_id = q.id ORDER BY at LIMIT 1) AS accepter
        FROM plan_quotes q WHERE q.id = ${l.id}`;
    expect(names).toEqual({ linker: 'Quote Owner', accepter: 'Quote Owner' });
    await request(server()).delete(`${Q()}/${l.id}`).set(bearer(ho.token)).expect(204);
  });

  it('I16 (register 5) stale quote refused: a quote for version 2 on a plan at version 5 is 409 QUOTE_STALE, nothing accepted, one audit row and one notice', async () => {
    // Bring the plan to version 2, link there, then save three more times to reach version 5.
    while ((await save()) < 2);
    const doc = await document(conversation2, pro2.userId, { rate: 46_000 });
    const l = PlanQuoteLink.parse((await link(ho.token, doc, 2)).body);
    let v = 2;
    while (v < 5) v = await save();
    expect(v).toBe(5);
    const res = await accept(ho.token, l.id);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(errorOf(res.body)).toMatchObject({
      code: 'QUOTE_STALE',
      details: { quote_version: 2, current_version: 5 },
    });
    const [q] = await h.db.sql<{ status: string; accepted_at: Date | null }[]>`
      SELECT status, accepted_at FROM plan_quotes WHERE id = ${l.id}`;
    expect(q).toEqual({ status: 'linked', accepted_at: null });
    expect(
      await h.db.sql`SELECT 1 FROM plan_quote_acceptances WHERE quote_id = ${l.id}`,
    ).toHaveLength(0);
    const audit = await auditOf(l.id);
    expect(audit).toEqual([
      {
        action: 'plan_quote.accept_refused_stale',
        after: { plan_id: planId, quote_version: 2, current_version: 5 },
      },
    ]);
    const notices = await h.db.sql<{ event_code: string; body: string }[]>`
      SELECT event_code, body FROM notifications
       WHERE user_id = ${ho.userId} AND dedupe_key LIKE ${`planquote:${l.id}:stale:%`}`;
    expect(notices).toEqual([
      {
        event_code: 'NTF-90',
        body: 'This quote is for version 2; the plan is now at version 5. Ask for a new quote.',
      },
    ]);
  });
});
