import { randomUUID } from 'node:crypto';
import { RoleAddResult } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { CONV, conversationKit, errorOf } from './conversations';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * P9.12-1 access sweep (phase 4.9; 08 §2.11; SEC-03; D-P9-24): all seven conversation routes
 * plus the call-link send, for every role and account state, each with its documented status
 * and code. Non-participants are always 404 on an id route; the decline route checks the role
 * first, so a homeowner meets ROLE_REQUIRED there before any lookup.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let pro: { token: string; userId: string; proId: string };
const NAMES = [
  'Asha Verma',
  'Bharat Joshi',
  'Chitra Menon',
  'Deepa Nair',
  'Eshan Gupta',
  'Farida Khan',
  'Girish Rao',
  'Hina Shaikh',
  'Indu Pillai',
  'Jatin Arora',
  'Komal Sethi',
];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  k = conversationKit(h, '9881');
  pro = await k.verifiedPro('Meera Shah');
});

afterAll(async () => {
  await h?.close();
});

type Call = (auth: (r: request.Test) => request.Test) => Promise<request.Response>;
type Route = 'list' | 'start' | 'detail' | 'messages' | 'read' | 'send' | 'decline' | 'call_link';

/** The eight calls for one conversation and its first message. */
function routes(conversationId: string, messageId: string): Record<Route, Call> {
  const s = () => request(k.server());
  return {
    list: (a) => a(s().get(CONV)),
    start: (a) =>
      a(s().post(CONV).set('Idempotency-Key', randomUUID())).send(k.enquiryBody(pro.proId)),
    detail: (a) => a(s().get(`${CONV}/${conversationId}`)),
    messages: (a) => a(s().get(`${CONV}/${conversationId}/messages`)),
    read: (a) =>
      a(s().post(`${CONV}/${conversationId}/read`)).send({ last_read_message_id: messageId }),
    send: (a) =>
      a(s().post(`${CONV}/${conversationId}/messages`)).send({
        body: 'Thursday evening works.',
        client_msg_id: randomUUID(),
      }),
    decline: (a) =>
      a(s().post(`${CONV}/${conversationId}/decline`)).send({ reason_code: 'fully_booked' }),
    call_link: (a) =>
      a(s().post(`${CONV}/${conversationId}/messages`)).send({
        kind: 'call_link',
        url: 'https://meet.google.com/abc-defg-hij',
        client_msg_id: randomUUID(),
      }),
  };
}

const asToken = (token: string) => (r: request.Test) => r.set(bearer(token));
const anonymous = (r: request.Test) => r;

/** A new homeowner with a new enquiry to the shared professional. */
async function thread() {
  const ho = await k.homeowner(NAMES.shift()!, 'homeowner');
  const created = await k.enquire(ho.token, pro.proId);
  return {
    ho,
    id: created.conversation.id,
    calls: routes(created.conversation.id, created.message.id),
  };
}

/** Runs the calls in order and checks status and code for each. */
async function expectAll(
  calls: Record<Route, Call>,
  auth: (r: request.Test) => request.Test,
  expected: [Route, number, string?][],
) {
  for (const [route, status, code] of expected) {
    const res = await calls[route](auth);
    expect({ route, status: res.status }).toEqual({ route, status });
    if (code) expect({ route, code: errorOf(res.body).code }).toEqual({ route, code });
  }
}

describe('messaging access sweep (P9.12-1)', () => {
  it('signed out: 401 on every route', async () => {
    const t = await thread();
    await expectAll(t.calls, anonymous, [
      ['list', 401, 'UNAUTHENTICATED'],
      ['start', 401, 'UNAUTHENTICATED'],
      ['detail', 401, 'UNAUTHENTICATED'],
      ['messages', 401, 'UNAUTHENTICATED'],
      ['read', 401, 'UNAUTHENTICATED'],
      ['send', 401, 'UNAUTHENTICATED'],
      ['decline', 401, 'UNAUTHENTICATED'],
      ['call_link', 401, 'UNAUTHENTICATED'],
    ]);
  });

  it('the homeowner participant: reads, sends, appends; no decline and no call link', async () => {
    const t = await thread();
    await expectAll(t.calls, asToken(t.ho.token), [
      ['list', 200],
      ['detail', 200],
      ['messages', 200],
      ['read', 204],
      ['send', 201],
      ['start', 200],
      ['decline', 403, 'ROLE_REQUIRED'],
      ['call_link', 403, 'ROLE_REQUIRED'],
    ]);
  });

  it('the professional participant: reads, a call link, a reply, then no decline', async () => {
    const t = await thread();
    await expectAll(t.calls, asToken(pro.token), [
      ['list', 200],
      ['detail', 200],
      ['messages', 200],
      ['read', 204],
      ['start', 403, 'ROLE_REQUIRED'],
      ['call_link', 201],
      ['send', 201],
      ['decline', 409, 'DECLINE_NOT_ALLOWED'],
    ]);
    const fresh = await thread();
    await expectAll(fresh.calls, asToken(pro.token), [['decline', 200]]);
  });

  it('non-participants: 404 on every id route, never 403', async () => {
    const t = await thread();
    const otherHo = await k.homeowner(NAMES.shift()!, 'homeowner');
    const otherPro = await k.verifiedPro('Kavya Rao');
    await expectAll(t.calls, asToken(otherPro.token), [
      ['detail', 404, 'NOT_FOUND'],
      ['messages', 404, 'NOT_FOUND'],
      ['read', 404, 'NOT_FOUND'],
      ['send', 404, 'NOT_FOUND'],
      ['decline', 404, 'NOT_FOUND'],
      ['call_link', 404, 'NOT_FOUND'],
    ]);
    await expectAll(t.calls, asToken(otherHo.token), [
      ['detail', 404, 'NOT_FOUND'],
      ['messages', 404, 'NOT_FOUND'],
      ['read', 404, 'NOT_FOUND'],
      ['send', 404, 'NOT_FOUND'],
      ['call_link', 404, 'NOT_FOUND'],
      // The decline route asks for the professional role before it looks anything up.
      ['decline', 403, 'ROLE_REQUIRED'],
    ]);
    const unknown = routes(randomUUID(), randomUUID());
    await expectAll(unknown, asToken(t.ho.token), [
      ['detail', 404, 'NOT_FOUND'],
      ['messages', 404, 'NOT_FOUND'],
      ['send', 404, 'NOT_FOUND'],
    ]);
  });

  it('both roles: the homeowner side with homeowner active, ROLE_REQUIRED with professional active', async () => {
    const t = await thread();
    await expectAll(t.calls, asToken(t.ho.token), [['detail', 200]]);
    const added = RoleAddResult.parse(
      (
        await request(k.server())
          .patch('/api/v1/me/roles')
          .set(bearer(t.ho.token))
          .send({ add: 'professional' })
          .expect(200)
      ).body,
    );
    const token = added.session.token;
    await request(k.server())
      .patch('/api/v1/me/active-role')
      .set(bearer(token))
      .send({ role: 'professional' })
      .expect(200);
    await expectAll(t.calls, asToken(token), [
      ['list', 200],
      ['start', 403, 'ROLE_REQUIRED'],
      ['detail', 403, 'ROLE_REQUIRED'],
      ['messages', 403, 'ROLE_REQUIRED'],
      ['read', 403, 'ROLE_REQUIRED'],
      ['send', 403, 'ROLE_REQUIRED'],
      ['call_link', 403, 'ROLE_REQUIRED'],
    ]);
    await request(k.server())
      .patch('/api/v1/me/active-role')
      .set(bearer(token))
      .send({ role: 'homeowner' })
      .expect(200);
    await expectAll(t.calls, asToken(token), [
      ['detail', 200],
      ['send', 201],
    ]);
  });

  it('suspended: reads and marks read, never writes', async () => {
    const t = await thread();
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${t.ho.userId}`;
    await expectAll(t.calls, asToken(t.ho.token), [
      ['list', 200],
      ['detail', 200],
      ['messages', 200],
      ['read', 204],
      ['start', 403, 'ACCOUNT_SUSPENDED'],
      ['send', 403, 'ACCOUNT_SUSPENDED'],
      ['call_link', 403, 'ACCOUNT_SUSPENDED'],
    ]);
    // The professional's side is read-only too: the counterpart is unavailable.
    await expectAll(t.calls, asToken(pro.token), [
      ['send', 409, 'CONVERSATION_CLOSED'],
      ['call_link', 409, 'CONVERSATION_CLOSED'],
    ]);
  });

  it('deletion pending: refused everywhere', async () => {
    const t = await thread();
    await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${t.ho.userId}`;
    await expectAll(t.calls, asToken(t.ho.token), [
      ['list', 403, 'DELETION_PENDING'],
      ['start', 403, 'DELETION_PENDING'],
      ['detail', 403, 'DELETION_PENDING'],
      ['messages', 403, 'DELETION_PENDING'],
      ['read', 403, 'DELETION_PENDING'],
      ['send', 403, 'DELETION_PENDING'],
      ['call_link', 403, 'DELETION_PENDING'],
    ]);
  });

  it('a deleted counterpart: the thread reads, sending is closed', async () => {
    const t = await thread();
    await h.db
      .sql`UPDATE users SET status = 'deleted', deleted_at = now(), phone = NULL, name = NULL,
                   email = NULL WHERE id = ${t.ho.userId}`;
    // J-10 closes the member's open conversations as part of the erasure (phase 4.4).
    await h.db
      .sql`UPDATE conversations SET status = 'closed', closed_at = now() WHERE id = ${t.id}`;
    await expectAll(t.calls, asToken(pro.token), [
      ['detail', 200],
      ['messages', 200],
      ['read', 204],
      ['send', 409, 'CONVERSATION_CLOSED'],
      ['call_link', 409, 'CONVERSATION_CLOSED'],
      ['decline', 409, 'DECLINE_NOT_ALLOWED'],
    ]);
  });

  it('a staff session is not a member: 401 on every route', async () => {
    const t = await thread();
    await h.valkey.flushdb();
    const cookie = await staffSession(h, 'p9-sweep-ops@tatva.test', 'ops');
    const staff = (r: request.Test) => r.set('Cookie', cookie).set('Origin', ADMIN_ORIGIN);
    await expectAll(
      t.calls,
      staff,
      (
        ['list', 'start', 'detail', 'messages', 'read', 'send', 'decline', 'call_link'] as const
      ).map((r) => [r, 401, 'UNAUTHENTICATED'] as [Route, number, string]),
    );
  });
});
