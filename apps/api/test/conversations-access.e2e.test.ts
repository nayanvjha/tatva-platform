import { randomUUID } from 'node:crypto';
import { RoleAddResult } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { CONV, conversationKit, errorOf } from './conversations';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * P9 phase 4.2 access suite (T16; 08 §2.11; SEC-03; D-P9-24) in the style of the portfolio and
 * verification access suites: non-participants always 404, the other active role ROLE_REQUIRED,
 * suspended members read but cannot start, deletion pending and signed out refused, staff
 * sessions are not members. Phase 4.9 widens this to every route of Part 4.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let conversationId: string;
let messageId: string;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 3 });
  k = conversationKit(h, '9878');
  ho = await k.homeowner('Ritu Sharma', 'homeowner');
  pro = await k.verifiedPro('Meera Shah');
  const created = await k.enquire(ho.token, pro.proId);
  conversationId = created.conversation.id;
  messageId = created.message.id;
});

afterAll(async () => {
  await h?.close();
});

const idRoutes = () => [
  (t: string) => request(k.server()).get(`${CONV}/${conversationId}`).set(bearer(t)),
  (t: string) => request(k.server()).get(`${CONV}/${conversationId}/messages`).set(bearer(t)),
  (t: string) =>
    request(k.server())
      .post(`${CONV}/${conversationId}/read`)
      .set(bearer(t))
      .send({ last_read_message_id: messageId }),
];

describe('conversation access (SEC-03, D-P9-24)', () => {
  it('a participant reads on every id route', async () => {
    // W0.07 (AC-07): was [200, 204] for every route; each route has one answer: the two reads
    // 200, mark-read 204 (@HttpCode(204)).
    const expected = [200, 200, 204];
    for (const [i, call] of idRoutes().entries()) {
      expect((await call(ho.token)).status).toBe(expected[i]);
      expect((await call(pro.token)).status).toBe(expected[i]);
    }
  });

  it('another homeowner and another professional get 404, never 403', async () => {
    const otherHo = await k.homeowner('Asha Verma', 'homeowner');
    const otherPro = await k.verifiedPro('Kavya Rao');
    for (const call of idRoutes()) {
      for (const token of [otherHo.token, otherPro.token]) {
        const res = await call(token).expect(404);
        expect(errorOf(res.body).code).toBe('NOT_FOUND');
      }
    }
    // A malformed id reads the same as someone else's.
    await request(k.server()).get(`${CONV}/not-a-uuid`).set(bearer(ho.token)).expect(404);
    await request(k.server()).get(`${CONV}/${randomUUID()}`).set(bearer(ho.token)).expect(404);
    // Their lists do not contain it.
    for (const token of [otherHo.token, otherPro.token]) {
      const res = await request(k.server()).get(CONV).set(bearer(token)).expect(200);
      expect(JSON.stringify(res.body)).not.toContain(conversationId);
    }
  });

  it('a participant whose other role is active gets ROLE_REQUIRED (08 §2.11)', async () => {
    const dual = await k.homeowner('Dev Malhotra', 'homeowner');
    const created = await k.enquire(dual.token, pro.proId);
    const added = RoleAddResult.parse(
      (
        await request(k.server())
          .patch('/api/v1/me/roles')
          .set(bearer(dual.token))
          .send({ add: 'professional' })
          .expect(200)
      ).body,
    );
    await request(k.server())
      .patch('/api/v1/me/active-role')
      .set(bearer(added.session.token))
      .send({ role: 'professional' })
      .expect(200);
    const res = await request(k.server())
      .get(`${CONV}/${created.conversation.id}`)
      .set(bearer(added.session.token))
      .expect(403);
    expect(errorOf(res.body)).toMatchObject({
      code: 'ROLE_REQUIRED',
      details: { required_role: 'homeowner' },
    });
    // The professional-side inbox does not show it either.
    const list = await request(k.server()).get(CONV).set(bearer(added.session.token)).expect(200);
    expect(JSON.stringify(list.body)).not.toContain(created.conversation.id);
  });

  it('a suspended member reads but cannot start an enquiry (MVP-D-080)', async () => {
    const suspended = await k.homeowner('Neha Bhatia', 'homeowner');
    const created = await k.enquire(suspended.token, pro.proId);
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${suspended.userId}`;
    await request(k.server()).get(CONV).set(bearer(suspended.token)).expect(200);
    const detail = await k.detail(suspended.token, created.conversation.id);
    expect(detail).toMatchObject({ read_only_reason: 'account_suspended', can_send: false });
    await request(k.server())
      .get(`${CONV}/${created.conversation.id}/messages`)
      .set(bearer(suspended.token))
      .expect(200);
    const start = await k.start(suspended.token, k.enquiryBody(pro.proId)).expect(403);
    expect(errorOf(start.body).code).toBe('ACCOUNT_SUSPENDED');

    // The professional sees the thread read-only: the counterpart is unavailable (D-P9-21).
    const fromPro = await k.detail(pro.token, created.conversation.id);
    expect(fromPro).toMatchObject({ read_only_reason: 'counterpart_unavailable', can_send: false });
  });

  it('deletion pending is refused (08: active and suspended only)', async () => {
    const leaving = await k.homeowner('Kiran Rao', 'homeowner');
    await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${leaving.userId}`;
    const res = await request(k.server()).get(CONV).set(bearer(leaving.token)).expect(403);
    expect(errorOf(res.body).code).toBe('DELETION_PENDING');
  });

  it('signed out is 401 on every route', async () => {
    await request(k.server()).get(CONV).expect(401);
    await request(k.server()).post(CONV).send(k.enquiryBody(pro.proId)).expect(401);
    await request(k.server()).get(`${CONV}/${conversationId}`).expect(401);
    await request(k.server()).get(`${CONV}/${conversationId}/messages`).expect(401);
    await request(k.server())
      .post(`${CONV}/${conversationId}/read`)
      .send({ last_read_message_id: messageId })
      .expect(401);
  });

  it('a staff session is not a member: 401', async () => {
    await h.valkey.flushdb();
    const cookie = await staffSession(h, 'p9-ops@tatva.test', 'ops');
    const res = await request(k.server())
      .get(`${CONV}/${conversationId}`)
      .set('Cookie', cookie)
      .set('Origin', ADMIN_ORIGIN)
      .expect(401);
    expect(errorOf(res.body).code).toBe('UNAUTHENTICATED');
  });
});
