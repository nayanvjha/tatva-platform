import { randomUUID } from 'node:crypto';
import { LegalNoticeList, OtpVerifyResult, RoleAddResult } from '@tatva/contracts';
import request from 'supertest';
import type { DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import type { Harness } from './harness';

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** A consented, named member with the given first role. Phones are unique per call. */
export function memberFactory(h: Harness, prefix: string) {
  let seq = 0;
  return async (name: string, role: 'professional' | 'homeowner' = 'professional') => {
    const server = h.app.getHttpServer();
    const sms = h.app.get<DevLogSmsSender>(SMS_SENDER);
    const phone = `${prefix}${String(seq++).padStart(10 - prefix.length, '0')}`;
    await request(server).post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    const first = OtpVerifyResult.parse(
      (
        await request(server)
          .post('/api/v1/auth/otp/verify')
          .send({ phone, code: sms.sent.at(-1)!.code })
          .expect(200)
      ).body,
    );
    const token = first.session.token;
    const notices = LegalNoticeList.parse(
      (await request(server).get('/api/v1/legal/notices/current').expect(200)).body,
    );
    await request(server)
      .post('/api/v1/me/consents')
      .set(bearer(token))
      .set('Idempotency-Key', randomUUID())
      .send({
        action: 'given',
        consents: notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
      })
      .expect(201);
    await request(server).patch('/api/v1/me').set(bearer(token)).send({ name }).expect(200);
    const added = RoleAddResult.parse(
      (
        await request(server)
          .patch('/api/v1/me/roles')
          .set(bearer(token))
          .send({ add: role })
          .expect(200)
      ).body,
    );
    return { token: added.session.token, userId: first.user.id };
  };
}
