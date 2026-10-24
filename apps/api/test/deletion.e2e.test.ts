import { randomUUID } from 'node:crypto';
import {
  DeletionPreview,
  DeletionRequest,
  DeletionRestoreResult,
  ErrorEnvelope,
  LegalNoticeList,
  Me,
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
  // Valkey 8 belongs to the worker tests, which run in parallel and flush it (D-P8-132).
  h = await createHarness({ valkeyDb: 1 });
  sms = h.app.get(SMS_SENDER);
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let phoneSeq = 100;
const newPhone = () => `98766${String(phoneSeq++).padStart(5, '0')}`;
const lastCode = () => sms.sent.at(-1)!.code;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

async function signIn(phone: string) {
  await request(server()).post('/api/v1/auth/otp/request').send({ phone }).expect(202);
  const res = await request(server())
    .post('/api/v1/auth/otp/verify')
    .send({ phone, code: lastCode(), client: { platform: 'android' } })
    .expect(200);
  return OtpVerifyResult.parse(res.body);
}

/** A signed-in, consented member. */
async function member(phone = newPhone()) {
  const first = await signIn(phone);
  const token = first.session.token;
  const notices = LegalNoticeList.parse(
    (await request(server()).get('/api/v1/legal/notices/current').expect(200)).body,
  );
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({
      action: 'given',
      consents: notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
    })
    .expect(201);
  return { phone, token, userId: first.user.id };
}

function stepUp(token: string) {
  return request(server())
    .post('/api/v1/auth/otp/request')
    .set(bearer(token))
    .send({ purpose: 'step_up', step_up_action: 'deletion_request' });
}

function deletionRequest(token: string, code: string, key: string | null = randomUUID()) {
  const req = request(server()).post('/api/v1/me/deletion-request').set(bearer(token));
  if (key) req.set('Idempotency-Key', key);
  return req.send({ otp_code: code });
}

const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;

describe('step-up code (08 §1.4)', () => {
  it('needs a session, never takes a phone, and goes to the account number as a step-up SMS', async () => {
    const m = await member();
    await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ purpose: 'step_up', step_up_action: 'deletion_request' })
      .expect(401);
    const withPhone = await request(server())
      .post('/api/v1/auth/otp/request')
      .set(bearer(m.token))
      .send({ purpose: 'step_up', step_up_action: 'deletion_request', phone: m.phone })
      .expect(400);
    expect(errorCode(withPhone.body)).toBe('VALIDATION_FAILED');

    await stepUp(m.token).expect(202);
    expect(sms.sent.at(-1)).toMatchObject({ phone: `+91${m.phone}`, kind: 'step_up' });
    const [row] = await h.db.sql<{ purpose: string; user_id: string; step_up_action: string }[]>`
      SELECT purpose, user_id, step_up_action FROM otp_challenges ORDER BY created_at DESC LIMIT 1`;
    expect(row).toEqual({
      purpose: 'step_up',
      user_id: m.userId,
      step_up_action: 'deletion_request',
    });
  });

  it('a step-up code cannot sign in, and a sign-in code cannot confirm deletion', async () => {
    const m = await member();
    await stepUp(m.token).expect(202);
    const stepUpCode = lastCode();
    const signInWithStepUp = await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ phone: m.phone, code: stepUpCode })
      .expect(401);
    expect(errorCode(signInWithStepUp.body)).toBe('OTP_EXPIRED');

    await h.valkey.flushdb();
    await request(server()).post('/api/v1/auth/otp/request').send({ phone: m.phone }).expect(202);
    const signInCode = lastCode();
    const res = await deletionRequest(m.token, signInCode === stepUpCode ? '000000' : signInCode);
    expect(res.status).toBe(401);
    expect(['OTP_INVALID', 'OTP_EXPIRED']).toContain(errorCode(res.body));
    const [user] = await h.db.sql<{ status: string }[]>`
      SELECT status FROM users WHERE id = ${m.userId}`;
    expect(user!.status).toBe('active');
  });
});

describe('account deletion (A-20)', () => {
  it('previews the grace period', async () => {
    const m = await member();
    const preview = DeletionPreview.parse(
      (await request(server()).get('/api/v1/me/deletion-preview').set(bearer(m.token)).expect(200))
        .body,
    );
    expect(preview.grace_days).toBe(14);
    const days = (Date.parse(preview.execute_after_if_requested_now) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(preview).toMatchObject({ is_professional: false, has_verified_email: false });
  });

  it('refuses a request without an Idempotency-Key before spending the code', async () => {
    const m = await member();
    await stepUp(m.token).expect(202);
    const code = lastCode();
    const res = await deletionRequest(m.token, code, null).expect(400);
    expect(errorCode(res.body)).toBe('IDEMPOTENCY_KEY_REQUIRED');
    await deletionRequest(m.token, code).expect(201);
  });

  it('a wrong code changes nothing', async () => {
    const m = await member();
    await stepUp(m.token).expect(202);
    const wrong = lastCode() === '123456' ? '654321' : '123456';
    const res = await deletionRequest(m.token, wrong).expect(401);
    expect(errorCode(res.body)).toBe('OTP_INVALID');
    const rows = await h.db.sql`SELECT 1 FROM data_requests WHERE user_id = ${m.userId}`;
    expect(rows.length).toBe(0);
  });

  it('starts the grace period, signs out every device and routes the next sign-in to restore', async () => {
    const m = await member();
    await h.valkey.flushdb();
    const other = await signIn(m.phone);
    await stepUp(m.token).expect(202);
    const created = DeletionRequest.parse(
      (await deletionRequest(m.token, lastCode()).expect(201)).body,
    );
    const days =
      (Date.parse(created.execute_after) - Date.parse(created.requested_at)) / 86_400_000;
    expect(days).toBeCloseTo(14, 5);

    for (const token of [m.token, other.session.token]) {
      const res = await request(server()).get('/api/v1/me').set(bearer(token)).expect(401);
      expect(errorCode(res.body)).toBe('SESSION_EXPIRED');
    }

    await h.valkey.flushdb();
    const again = await signIn(m.phone);
    expect(again.next).toBe('restore');
    expect(again.user.status).toBe('deletion_pending');
    expect(again.user.deletion).toMatchObject({
      request_id: created.request_id,
      status: 'pending',
      execute_after: created.execute_after,
    });

    const blocked = await request(server())
      .patch('/api/v1/me')
      .set(bearer(again.session.token))
      .send({ name: 'Asha' })
      .expect(403);
    expect(ErrorEnvelope.parse(blocked.body).error).toMatchObject({
      code: 'DELETION_PENDING',
      details: { execute_after: created.execute_after },
    });
    await request(server())
      .get('/api/v1/me/deletion-preview')
      .set(bearer(again.session.token))
      .expect(403);
    const twice = await stepUp(again.session.token).expect(403);
    expect(errorCode(twice.body)).toBe('DELETION_PENDING');

    const audits = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE actor_id = ${m.userId}
        AND action IN ('deletion.requested', 'auth.sign_out_all') ORDER BY id`;
    expect(audits.map((a) => a.action)).toEqual(['deletion.requested', 'auth.sign_out_all']);
  });

  it('restore cancels the request, reactivates the account and rotates the session', async () => {
    const m = await member();
    await stepUp(m.token).expect(202);
    await deletionRequest(m.token, lastCode()).expect(201);
    await h.valkey.flushdb();
    const grace = await signIn(m.phone);

    const restored = DeletionRestoreResult.parse(
      (
        await request(server())
          .delete('/api/v1/me/deletion-request')
          .set(bearer(grace.session.token))
          .expect(200)
      ).body,
    );
    expect(restored.user.status).toBe('active');
    expect(restored.user.deletion).toBeNull();
    await request(server()).get('/api/v1/me').set(bearer(grace.session.token)).expect(401);
    const me = Me.parse(
      (await request(server()).get('/api/v1/me').set(bearer(restored.session.token)).expect(200))
        .body,
    );
    expect(me.status).toBe('active');
    const again = await request(server())
      .delete('/api/v1/me/deletion-request')
      .set(bearer(restored.session.token))
      .expect(404);
    expect(errorCode(again.body)).toBe('NOT_FOUND');
    const [row] = await h.db.sql<{ status: string; cancelled_at: Date | null }[]>`
      SELECT status, cancelled_at FROM data_requests WHERE user_id = ${m.userId}`;
    expect(row!.status).toBe('cancelled');
    expect(row!.cancelled_at).not.toBeNull();
  });

  it('a suspended member signing in during the grace period still sees the hold (A-17)', async () => {
    const m = await member();
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = '2026-10-03T06:30:00Z',
                     suspension_reason_code = 'spam' WHERE id = ${m.userId}`;
    await stepUp(m.token).expect(202);
    await deletionRequest(m.token, lastCode()).expect(201);
    await h.valkey.flushdb();
    const grace = await signIn(m.phone);
    expect(grace.next).toBe('suspended');
    expect(grace.user.status).toBe('deletion_pending');
    expect(grace.user.suspension).toEqual({
      reason_code: 'spam',
      since: '2026-10-03T06:30:00.000Z',
    });
    expect(grace.user.deletion?.execute_after).not.toBeNull();
    const me = Me.parse(
      (await request(server()).get('/api/v1/me').set(bearer(grace.session.token)).expect(200)).body,
    );
    expect(me.suspension?.since).toBe('2026-10-03T06:30:00.000Z');
  });

  it('a member who was never suspended has no hold while deletion is pending', async () => {
    const m = await member();
    await stepUp(m.token).expect(202);
    await deletionRequest(m.token, lastCode()).expect(201);
    await h.valkey.flushdb();
    const grace = await signIn(m.phone);
    expect(grace.next).toBe('restore');
    expect(grace.user.suspension).toBeNull();
  });

  it('a suspended member may ask for deletion and stays suspended after restore', async () => {
    const m = await member();
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                     suspension_reason_code = 'spam' WHERE id = ${m.userId}`;
    await stepUp(m.token).expect(202);
    await deletionRequest(m.token, lastCode()).expect(201);
    await h.valkey.flushdb();
    const grace = await signIn(m.phone);
    const restored = DeletionRestoreResult.parse(
      (
        await request(server())
          .delete('/api/v1/me/deletion-request')
          .set(bearer(grace.session.token))
          .expect(200)
      ).body,
    );
    expect(restored.user.status).toBe('suspended');
  });
});
