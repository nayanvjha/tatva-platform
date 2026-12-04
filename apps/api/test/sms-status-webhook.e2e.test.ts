import { ErrorEnvelope, SmsStatusAck } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseSmsReport } from '../src/modules/notifications/notice-sms.service';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';

/**
 * Scenario 2 W4.06: POST /api/v1/webhooks/msg91/sms-status, the MSG91 delivery report (AC-05,
 * AC-06). No session; the shared secret in `x-tatva-webhook-secret` is the only key. The payload
 * shapes here are the assumed MSG91 ones (D-S2-4607); they are checked against a real report only
 * after D-RM-10. The secret is a plainly fake test value; numbers are made-up test numbers.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
const server = () => h.app.getHttpServer();
const URL = '/api/v1/webhooks/msg91/sms-status';
const SECRET = 'test-only-webhook-secret-not-a-real-one';
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;

beforeAll(async () => {
  process.env.SMS_NOTICE_PROVIDER = 'fake';
  process.env.MSG91_NOTICE_TEMPLATES = JSON.stringify({ 'NTF-99': 'tmpl-handover' });
  process.env.MSG91_SMS_WEBHOOK_SECRET = SECRET;
  h = await createHarness({ valkeyDb: 7 });
  k = conversationKit(h, '9782');
});
afterAll(async () => {
  delete process.env.SMS_NOTICE_PROVIDER;
  delete process.env.MSG91_NOTICE_TEMPLATES;
  delete process.env.MSG91_SMS_WEBHOOK_SECRET;
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let n = 0;
/** A sent SMS row with a request id, as the worker leaves it. */
async function sentSms(ref = `req-${Date.now()}-${n++}`) {
  const ho = await k.homeowner('Priya Kapoor', 'homeowner');
  const [row] = await h.db.sql<{ id: string }[]>`
    WITH nn AS (
      INSERT INTO notifications (user_id, event_code, event_group, title)
      VALUES (${ho.userId}, 'NTF-99', 'messages', 'Ankit requested handover for Kitchen') RETURNING id)
    INSERT INTO notification_deliveries (notification_id, channel, template_version, status, attempts,
                                         provider_ref, sent_at)
    SELECT id, 'sms', 1, 'sent', 1, ${ref}, now() FROM nn RETURNING id`;
  return { id: row!.id, ref };
}

const state = async (id: string) =>
  (
    await h.db.sql<
      {
        status: string;
        provider_status: string | null;
        delivered: boolean;
        delivered_at: string | null;
        reason_code: string | null;
      }[]
    >`
      SELECT status::text AS status, provider_status, delivered_at IS NOT NULL AS delivered,
             delivered_at::text AS delivered_at, reason_code
        FROM notification_deliveries WHERE id = ${id}`
  )[0]!;

const report = (ref: string, status: string, desc: string) => ({
  data: [
    {
      requestId: ref,
      report: [{ date: '2026-12-04 10:00:00', number: '919811100001', status, desc }],
    },
  ],
});

const post = (body: unknown, secret: string | null = SECRET) => {
  const r = request(server()).post(URL);
  return (secret === null ? r : r.set('x-tatva-webhook-secret', secret)).send(body as object);
};

describe('the delivery report webhook (W4.06)', () => {
  it('AC-05: a valid secret and a known ref set delivered_at and provider_status; a repeat changes nothing', async () => {
    const sms = await sentSms();
    const res = await post(report(sms.ref, '1', 'DELIVERED')).expect(200);
    expect(SmsStatusAck.parse(res.body)).toEqual({ ok: true });
    const first = await state(sms.id);
    expect(first).toMatchObject({ status: 'sent', provider_status: 'DELIVERED', delivered: true });
    await post(report(sms.ref, '1', 'DELIVERED')).expect(200);
    const again = await state(sms.id);
    expect(again.delivered_at).toBe(first.delivered_at);
    // A late failure after delivery is ignored (delivered_at only on a sent row, 0124).
    await post(report(sms.ref, '2', 'FAILED')).expect(200);
    expect(await state(sms.id)).toMatchObject({ status: 'sent', delivered: true });
  });

  it('AC-06: a wrong or missing secret answers 401 and no row changes', async () => {
    const sms = await sentSms();
    const wrong = await post(report(sms.ref, '1', 'DELIVERED'), 'x'.repeat(SECRET.length)).expect(
      401,
    );
    expect(errorCode(wrong.body)).toBe('UNAUTHENTICATED');
    await post(report(sms.ref, '1', 'DELIVERED'), 'short').expect(401);
    await post(report(sms.ref, '1', 'DELIVERED'), null).expect(401);
    expect(await state(sms.id)).toMatchObject({
      status: 'sent',
      provider_status: null,
      delivered: false,
    });
    // The 401 body never echoes the payload.
    expect(JSON.stringify(wrong.body)).not.toContain('919811100001');
  });

  it('a failed report fails a row not yet delivered; an in-between status only records the word', async () => {
    const pending = await sentSms();
    await post(report(pending.ref, '8', 'Submitted to carrier')).expect(200);
    expect(await state(pending.id)).toMatchObject({
      status: 'sent',
      provider_status: 'SUBMITTED_TO_CARRIER',
      delivered: false,
    });
    // Code 8 with "delivery" in its text is not a delivery: still in between.
    await post(report(pending.ref, '8', 'Submitted for delivery')).expect(200);
    expect(await state(pending.id)).toMatchObject({
      status: 'sent',
      provider_status: 'SUBMITTED_FOR_DELIVERY',
      delivered: false,
    });
    const failed = await sentSms();
    await post(report(failed.ref, '16', 'Rejected by DLT')).expect(200);
    expect(await state(failed.id)).toMatchObject({
      status: 'failed',
      provider_status: 'REJECTED_BY_DLT',
      reason_code: 'dlr_failed',
      delivered: false,
    });
  });

  it('unknown refs are ignored with 200; odd bodies are taken without a change; form posts are 415', async () => {
    const sms = await sentSms();
    expect((await post(report('req-unknown-0001', '1', 'DELIVERED')).expect(200)).body).toEqual({
      ok: true,
    });
    await post({ hello: 'world' }).expect(200);
    await post([]).expect(200);
    // A ref that is a phone number's shape is not a ref we stored; a status word with a number is
    // never stored either.
    await post(report(sms.ref, '1', 'DELIVERED to 919811100001')).expect(200);
    const s = await state(sms.id);
    expect(s.provider_status).toBe('DELIVERED');
    expect(s.delivered).toBe(true);
    await request(server())
      .post(URL)
      .set('x-tatva-webhook-secret', SECRET)
      .type('form')
      .send('data=x')
      .expect(415);
  });

  it('accepts the top-level array and single-object shapes too (tolerant parser)', async () => {
    const a = await sentSms();
    const b = await sentSms();
    await post([{ requestId: a.ref, status: 'delivered' }]).expect(200);
    await post({ request_id: b.ref, status: 'failed', desc: 'Invalid number' }).expect(200);
    expect(await state(a.id)).toMatchObject({ delivered: true });
    expect(await state(b.id)).toMatchObject({
      status: 'failed',
      provider_status: 'INVALID_NUMBER',
    });
    expect(parseSmsReport({ data: 'nope' })).toEqual([]);
    expect(parseSmsReport(null)).toEqual([]);
    expect(parseSmsReport({ requestId: '+919811100001', status: '1' })).toEqual([]);
  });

  it('is rate limited per address from limits.rate.sms_status_webhook_per_ip_min', async () => {
    await h.db.sql`UPDATE settings SET value = value || '{"sms_status_webhook_per_ip_min":2}'::jsonb
                    WHERE key = 'limits.rate'`;
    try {
      await post({}).expect(200);
      await post({}).expect(200);
      await post({}).expect(429);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"sms_status_webhook_per_ip_min":600}'::jsonb
                      WHERE key = 'limits.rate'`;
    }
  });
});
