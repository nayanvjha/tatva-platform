import { OtpVerifyResult } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { createHarness, type Harness } from './harness';

const TEST_NUMBER = '9876599901';
const TEST_CODE = '482915';
let h: Harness;
let sms: DevLogSmsSender;
const server = () => h.app.getHttpServer();
const client = { platform: 'ios', app_version: '0.1.0' };

beforeAll(async () => {
  process.env.OTP_TEST_NUMBERS = `${TEST_NUMBER},9876599902`;
  process.env.OTP_TEST_CODE = TEST_CODE;
  h = await createHarness({ valkeyDb: 12 });
  sms = h.app.get(SMS_SENDER);
});
afterAll(async () => {
  delete process.env.OTP_TEST_NUMBERS;
  delete process.env.OTP_TEST_CODE;
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

describe('test sign-in numbers (D-P0-01)', () => {
  it('signs a test number in with the fixed code and sends no SMS', async () => {
    const before = sms.sent.length;
    await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ phone: `+91 ${TEST_NUMBER}` })
      .expect(202);
    expect(sms.sent.length).toBe(before);
    const [challenge] = await h.db.sql<{ sms_status: string }[]>`
      SELECT sms_status FROM otp_challenges ORDER BY created_at DESC LIMIT 1`;
    expect(challenge!.sms_status).toBe('suppressed');
    const res = await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ phone: TEST_NUMBER, code: TEST_CODE, client })
      .expect(200);
    expect(OtpVerifyResult.parse(res.body).session.token).toBeTruthy();
  });

  it('still refuses a wrong code and still locks after five failures', async () => {
    await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ phone: '9876599902' })
      .expect(202);
    for (let i = 0; i < 5; i++) {
      await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ phone: '9876599902', code: '000001', client })
        .expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    }
    const locked = await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ phone: '9876599902', code: TEST_CODE, client });
    expect(locked.status).toBeGreaterThanOrEqual(400);
  });

  it('gives every other number a random code by SMS, never the test code', async () => {
    const before = sms.sent.length;
    await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ phone: '9876599977' })
      .expect(202);
    expect(sms.sent.length).toBe(before + 1);
    const sent = sms.sent.at(-1)!.code;
    expect(sent).toMatch(/^\d{6}$/);
    if (sent !== TEST_CODE) {
      await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ phone: '9876599977', code: TEST_CODE, client })
        .expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    }
  });
});
