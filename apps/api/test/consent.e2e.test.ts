import { randomUUID } from 'node:crypto';
import {
  ConsentHistory,
  ConsentResult,
  ErrorEnvelope,
  LegalNoticeList,
  OtpVerifyResult,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { createHarness, type Harness } from './harness';

let h: Harness;
let sms: DevLogSmsSender;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  sms = h.app.get(SMS_SENDER);
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let phoneSeq = 100;
const newPhone = () => `98767${String(phoneSeq++).padStart(5, '0')}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;

let notices: LegalNoticeList;
async function member() {
  const phone = newPhone();
  await request(server()).post('/api/v1/auth/otp/request').send({ phone }).expect(202);
  const verified = OtpVerifyResult.parse(
    (
      await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ phone, code: sms.sent.at(-1)!.code })
        .expect(200)
    ).body,
  );
  const token = verified.session.token;
  notices = LegalNoticeList.parse(
    (await request(server()).get('/api/v1/legal/notices/current').expect(200)).body,
  );
  await consents(
    token,
    'given',
    notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
  ).expect(201);
  return { token, userId: verified.user.id };
}

function consents(
  token: string,
  action: 'given' | 'withdrawn',
  items: { notice_id: string; purposes: string[] }[],
  key = randomUUID(),
) {
  return request(server())
    .post('/api/v1/me/consents')
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send({ action, consents: items });
}

const privacy = () => notices.data.find((n) => n.kind === 'privacy')!;

describe('consent withdrawal (REQ-CNS-006)', () => {
  it('withdraws an optional purpose; the account carries on and history shows both rows', async () => {
    const m = await member();
    const res = await consents(m.token, 'withdrawn', [
      { notice_id: privacy().id, purposes: ['analytics'] },
    ]).expect(201);
    const result = ConsentResult.parse(res.body);
    expect(result.next).toBeNull();
    expect(result.consents[0]).toMatchObject({ action: 'withdrawn', purposes: ['analytics'] });

    const history = ConsentHistory.parse(
      (await request(server()).get('/api/v1/me/consents').set(bearer(m.token)).expect(200)).body,
    );
    expect(history.data.map((c) => c.action)).toEqual(['withdrawn', 'given', 'given']);
    const held = history.current.find((c) => c.notice.kind === 'privacy')!;
    expect(held.purposes).not.toContain('analytics');
    expect(held.purposes).toContain('account');
    expect(held.essential_purposes).toEqual(['account']);

    const audit = await h.db.sql`
      SELECT 1 FROM audit_log WHERE action = 'consent.withdrawn' AND entity_id = ${m.userId}`;
    expect(audit.length).toBe(1);
  });

  it('withdrawing an essential purpose routes to account deletion', async () => {
    const m = await member();
    const res = await consents(m.token, 'withdrawn', [
      { notice_id: privacy().id, purposes: ['account'] },
    ]).expect(201);
    expect(ConsentResult.parse(res.body).next).toBe('delete_account');
  });

  it('refuses purposes not currently held, and a replay changes nothing', async () => {
    const m = await member();
    const key = randomUUID();
    const item = [{ notice_id: privacy().id, purposes: ['messaging'] }];
    await consents(m.token, 'withdrawn', item, key).expect(201);
    const replay = await consents(m.token, 'withdrawn', item, key).expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const again = await consents(m.token, 'withdrawn', item).expect(400);
    expect(errorCode(again.body)).toBe('VALIDATION_FAILED');
    const rows = await h.db.sql`
      SELECT 1 FROM consents WHERE user_id = ${m.userId} AND action = 'withdrawn'`;
    expect(rows.length).toBe(1);
  });

  it('pages the history with a cursor and rejects a forged one', async () => {
    const m = await member();
    await consents(m.token, 'withdrawn', [
      { notice_id: privacy().id, purposes: ['analytics'] },
    ]).expect(201);
    const first = ConsentHistory.parse(
      (await request(server()).get('/api/v1/me/consents?limit=2').set(bearer(m.token)).expect(200))
        .body,
    );
    expect(first.data.length).toBe(2);
    expect(first.next_cursor).not.toBeNull();
    const second = ConsentHistory.parse(
      (
        await request(server())
          .get(`/api/v1/me/consents?limit=2&cursor=${first.next_cursor}`)
          .set(bearer(m.token))
          .expect(200)
      ).body,
    );
    expect(second.data.length).toBe(1);
    expect(second.next_cursor).toBeNull();
    const ids = new Set([...first.data, ...second.data].map((c) => c.id));
    expect(ids.size).toBe(3);
    const bad = await request(server())
      .get('/api/v1/me/consents?cursor=bm90LWEtY3Vyc29y')
      .set(bearer(m.token))
      .expect(400);
    expect(errorCode(bad.body)).toBe('INVALID_CURSOR');
  });

  it('cannot withdraw before the first consent', async () => {
    const phone = newPhone();
    await request(server()).post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    const fresh = OtpVerifyResult.parse(
      (
        await request(server())
          .post('/api/v1/auth/otp/verify')
          .send({ phone, code: sms.sent.at(-1)!.code })
          .expect(200)
      ).body,
    );
    const res = await consents(fresh.session.token, 'withdrawn', [
      { notice_id: privacy().id, purposes: ['analytics'] },
    ]).expect(409);
    expect(errorCode(res.body)).toBe('INVALID_STATE');
  });
});
