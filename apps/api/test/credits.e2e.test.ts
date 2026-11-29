import { randomUUID } from 'node:crypto';
import { CreditBalance, CreditLedgerPage } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserActor } from '../src/common/access/current-user.decorator';
import { ModerationService } from '../src/modules/admin-ops/moderation.service';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * G-24: credits. Members read their balance and history; the AI gateway refuses a priced run the
 * available balance cannot cover and stores the price on the run; staff grant and revoke (super admin
 * only, C1 reason, audited `credits.grant` and `credits.revoke`), read a person's credits with an
 * access reason (audited `credits.view`) and change prices (audited `credits.price_update`).
 */
let h: Harness;
let ho: { token: string; userId: string };
let superCookie: string;
let opsCookie: string;
let gateway: AiGatewayService;
const server = () => h.app.getHttpServer();
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const reason = (t: string) => encodeURIComponent(t);
const admin = (cookie: string) => ({
  get: (p: string) =>
    request(server()).get(`/api/v1/admin${p}`).set('Origin', ADMIN_ORIGIN).set('Cookie', cookie),
  post: (p: string) =>
    request(server()).post(`/api/v1/admin${p}`).set('Origin', ADMIN_ORIGIN).set('Cookie', cookie),
  put: (p: string) =>
    request(server()).put(`/api/v1/admin${p}`).set('Origin', ADMIN_ORIGIN).set('Cookie', cookie),
});
const audits = (action: string, entity?: string) =>
  h.db.sql<{ reason: string; after: unknown }[]>`
    SELECT reason, after FROM audit_log WHERE action = ${action}
       ${entity ? h.db.sql`AND entity_id = ${entity}` : h.db.sql``} ORDER BY created_at`;
const actor = (userId: string) => ({ kind: 'user', userId }) as unknown as UserActor;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  gateway = h.app.get(AiGatewayService);
  ho = await memberFactory(h, '9824')('Ravi Kumar', 'homeowner');
  superCookie = await staffSession(h, 'credits-super@tatva.test', 'super_admin');
  opsCookie = await staffSession(h, 'credits-ops@tatva.test', 'ops');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await setting('features.ai', { enabled: true });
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
  // The ledger is append-only, so runs it names (the refund test) stay; finished runs block nothing.
  await h.db
    .sql`DELETE FROM ai_runs WHERE id NOT IN (SELECT ai_run_id FROM credit_ledger WHERE ai_run_id IS NOT NULL)`;
  await setting('ai.capabilities', { design_brief: true });
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('features.credits', { enabled: true });
});

describe('member credits', () => {
  it('starts at zero with nothing held, and lists no history', async () => {
    const b = CreditBalance.parse(
      (await request(server()).get('/api/v1/me/credits').set(bearer(ho.token)).expect(200)).body,
    );
    expect(b).toMatchObject({ balance: 0, held: 0, enabled: true });
    const l = CreditLedgerPage.parse(
      (await request(server()).get('/api/v1/me/credits/ledger').set(bearer(ho.token)).expect(200))
        .body,
    );
    expect(l.data).toEqual([]);
  });
});

describe('staff grants, views and prices', () => {
  it('refuses a grant to ops (super admin only) and without a reason', async () => {
    await admin(opsCookie)
      .post(`/credits/${ho.userId}/grants`)
      .set('X-Action-Reason', reason('Testing grants'))
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 5, reason: 'Test' })
      .expect(403);
    await admin(superCookie)
      .post(`/credits/${ho.userId}/grants`)
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 5, reason: 'Test' })
      .expect(400);
  });

  it('grants and revokes with a ledger row and an audit row each, and refuses going below zero', async () => {
    const key = randomUUID();
    const g = await admin(superCookie)
      .post(`/credits/${ho.userId}/grants`)
      .set('X-Action-Reason', reason('Founder test credits'))
      .set('Idempotency-Key', key)
      .send({ amount: 5, reason: 'Founder test credits for the phone walk' })
      .expect(201);
    expect(CreditBalance.parse(g.body).balance).toBe(5);
    // The same request twice is written once.
    await admin(superCookie)
      .post(`/credits/${ho.userId}/grants`)
      .set('X-Action-Reason', reason('Founder test credits'))
      .set('Idempotency-Key', key)
      .send({ amount: 5, reason: 'Founder test credits for the phone walk' })
      .expect(201);
    await admin(superCookie)
      .post(`/credits/${ho.userId}/grants`)
      .set('X-Action-Reason', reason('Correction'))
      .set('Idempotency-Key', randomUUID())
      .send({ amount: -2, reason: 'Given twice by mistake' })
      .expect(201);
    const big = await admin(superCookie)
      .post(`/credits/${ho.userId}/grants`)
      .set('X-Action-Reason', reason('Correction'))
      .set('Idempotency-Key', randomUUID())
      .send({ amount: -50, reason: 'Too much' })
      .expect(422);
    expect(big.body.error.code).toBe('CREDITS_BELOW_ZERO');
    expect((await audits('credits.grant', ho.userId)).map((a) => a.reason)).toEqual([
      'Founder test credits',
    ]);
    expect(await audits('credits.revoke', ho.userId)).toHaveLength(1);
    const mine = CreditLedgerPage.parse(
      (await request(server()).get('/api/v1/me/credits/ledger').set(bearer(ho.token)).expect(200))
        .body,
    );
    expect(mine.data.map((d) => [d.kind, d.amount, d.balance_after])).toEqual([
      ['revoke', -2, 3],
      ['grant', 5, 5],
    ]);
    // The member never sees the staff note; staff do, with an access reason (audited).
    expect(mine.data.every((d) => d.reason === null)).toBe(true);
    await admin(opsCookie).get(`/credits/${ho.userId}`).expect(400);
    const seen = await admin(opsCookie)
      .get(`/credits/${ho.userId}`)
      .set('X-Access-Reason', reason('Support ticket 77'))
      .expect(200);
    expect(seen.body.ledger.data[1].reason).toBe('Founder test credits for the phone walk');
    expect((await audits('credits.view', ho.userId)).map((a) => a.reason)).toEqual([
      'Support ticket 77',
    ]);
  });

  it('lets ops read prices and only super admin change one, audited', async () => {
    const list = await admin(opsCookie).get('/credits/prices').expect(200);
    const data = (list.body as { data: { capability: string }[] }).data;
    expect(data.find((p) => p.capability === 'room_redesign')).toMatchObject({
      credits: 2,
      provisional: true,
    });
    await admin(opsCookie)
      .put('/credits/prices/design_brief')
      .set('X-Action-Reason', reason('Price test'))
      .send({ credits: 3, provisional: true, basis: 'Test price' })
      .expect(403);
    const set = await admin(superCookie)
      .put('/credits/prices/design_brief')
      .set('X-Action-Reason', reason('Price test'))
      .send({ credits: 3, provisional: true, basis: 'Test price for the e2e' })
      .expect(200);
    expect(set.body).toMatchObject({ capability: 'design_brief', credits: 3 });
    expect((await audits('credits.price_update')).map((a) => a.reason)).toContain('Price test');
  });
});

describe('the gateway check (409 INSUFFICIENT_CREDITS)', () => {
  it('refuses a priced run the available balance cannot cover, holds the price of a running one, and stores it', async () => {
    await h.db.sql`UPDATE credit_prices SET credits = 2 WHERE capability = 'design_brief'`;
    await h.db.sql`UPDATE credit_accounts SET balance = 3 WHERE user_id = ${ho.userId}`;
    const first = await gateway.createRun(actor(ho.userId), {
      capability: 'design_brief',
      inputFileIds: [],
      userText: 'A brief for a 2BHK',
    });
    const [run] = await h.db.sql<
      { credit_price: number }[]
    >`SELECT credit_price FROM ai_runs WHERE id = ${first.runId}`;
    expect(run!.credit_price).toBe(2);
    const held = CreditBalance.parse(
      (await request(server()).get('/api/v1/me/credits').set(bearer(ho.token)).expect(200)).body,
    );
    expect(held).toMatchObject({ balance: 3, held: 2, available: 1 });
    await h.db
      .sql`UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = ${first.runId}`;
    await h.db.sql`UPDATE credit_accounts SET balance = 1 WHERE user_id = ${ho.userId}`;
    await expect(
      gateway.createRun(actor(ho.userId), {
        capability: 'design_brief',
        inputFileIds: [],
        userText: 'Another brief',
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_CREDITS', details: { price: 2, available: 1 } });
    // With credits switched off, nothing is checked or stored.
    await setting('features.credits', { enabled: false });
    const free = await gateway.createRun(actor(ho.userId), {
      capability: 'design_brief',
      inputFileIds: [],
      userText: 'A third brief',
    });
    const [r2] = await h.db.sql<
      { credit_price: number | null }[]
    >`SELECT credit_price FROM ai_runs WHERE id = ${free.runId}`;
    expect(r2!.credit_price).toBeNull();
  });
});

describe('refund after a takedown (G-24 gap)', () => {
  const outFile = async (): Promise<string> => {
    const id = randomUUID();
    const key = `files/${id}/display.jpg`;
    await h.db.sql`
      INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                         variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
      VALUES (${id}, ${ho.userId}, 'ai_output'::file_purpose, 'private', ${key}, 'image/jpeg', 100, 10, 10, ${'c'.repeat(64)},
              ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'approved', true, now(), 'ai_output')`;
    return id;
  };
  it('refunds the charge once, only when no picture from the run is left', async () => {
    await setting('features.credits', { enabled: true });
    await h.db.sql`UPDATE credit_prices SET credits = 2 WHERE capability = 'design_brief'`;
    await h.db.sql`UPDATE credit_accounts SET balance = 5 WHERE user_id = ${ho.userId}`;
    const { runId } = await gateway.createRun(actor(ho.userId), {
      capability: 'design_brief',
      inputFileIds: [],
      userText: 'A brief to take down',
    });
    await h.db
      .sql`UPDATE ai_runs SET status = 'done', finished_at = now(), credits_charged = 2 WHERE id = ${runId}`;
    await h.db.sql`UPDATE credit_accounts SET balance = 3 WHERE user_id = ${ho.userId}`;
    const outs: string[] = [];
    for (const i of [0, 1]) {
      const [o] = await h.db.sql<{ id: string }[]>`
        INSERT INTO ai_run_outputs (run_id, variant_index, file_id) VALUES (${runId}, ${i}, ${await outFile()}) RETURNING id`;
      outs.push(o!.id);
    }
    const moderation = h.app.get(ModerationService);
    const balance = async () =>
      (
        await h.db.sql<
          { balance: number }[]
        >`SELECT balance FROM credit_accounts WHERE user_id = ${ho.userId}`
      )[0]!.balance;
    // One of two pictures removed: the member still has one, so nothing comes back.
    await h.db.db.transaction((tx) => moderation.hideTarget(tx, 'ai_output', outs[0]!, 'other'));
    expect(await balance()).toBe(3);
    // The last one removed: the charge comes back once, even if the takedown is repeated.
    const change = await h.db.db.transaction((tx) =>
      moderation.hideTarget(tx, 'ai_output', outs[1]!, 'other'),
    );
    expect(change.after).toMatchObject({ credits_refunded: 2 });
    await h.db.db.transaction((tx) => moderation.hideTarget(tx, 'ai_output', outs[1]!, 'other'));
    expect(await balance()).toBe(5);
    const rows = await h.db.sql<{ kind: string; amount: number }[]>`
      SELECT kind, amount FROM credit_ledger WHERE ai_run_id = ${runId} AND kind = 'refund'`;
    expect(rows).toEqual([{ kind: 'refund', amount: 2 }]);
  });
});

describe('two paid runs at the same moment (G-27 gap, task 5)', () => {
  it('lets one through and refuses the other when the balance covers only one', async () => {
    await setting('features.credits', { enabled: true });
    await setting('ai.capabilities', { design_brief: true });
    await h.db.sql`UPDATE credit_prices SET credits = 2 WHERE capability = 'design_brief'`;
    await h.db.sql`UPDATE credit_accounts SET balance = 3 WHERE user_id = ${ho.userId}`;
    h.settings.invalidate();
    const results = await Promise.allSettled([
      gateway.createRun(actor(ho.userId), {
        capability: 'design_brief',
        inputFileIds: [],
        userText: 'Race brief one',
      }),
      gateway.createRun(actor(ho.userId), {
        capability: 'design_brief',
        inputFileIds: [],
        userText: 'Race brief two',
      }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    // The refusal is a credits answer or the one-active-run rule; never two runs held on 3 credits.
    expect(['INSUFFICIENT_CREDITS', 'AI_RUN_IN_PROGRESS']).toContain(
      (refused[0]!.reason as { code: string }).code,
    );
    const [held] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${ho.userId} AND credit_price IS NOT NULL AND status = 'queued'`;
    expect(held!.n).toBe(1);
  });
});
