import { randomUUID } from 'node:crypto';
import { RoleAddResult } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { conversationKit, errorOf } from './conversations';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * P10.7-2 safety access sweep (phase 5.8; 08 §2.13; RBAC rows 389, 390, 403 to 405): the four
 * safety routes for every role and account state, each with its documented status and code.
 * Blocks are open to active and suspended members (SRS rule 7, MVP-D-080), reports to active
 * members only (rule 18); an unknown or invisible target is always 404.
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
];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  k = conversationKit(h, '9886');
  pro = await k.verifiedPro('Meera Shah');
});

afterAll(async () => {
  await h?.close();
});

type Route = 'block' | 'list' | 'unblock' | 'report';
type Auth = (r: request.Test) => request.Test;

/** The four calls against one person (the shared professional) and one conversation. */
function routes(conversationId: string): Record<Route, (a: Auth) => Promise<request.Response>> {
  const s = () => request(k.server());
  return {
    block: (a) => a(s().post('/api/v1/blocks')).send({ conversation_id: conversationId }),
    list: (a) => a(s().get('/api/v1/blocks')),
    unblock: (a) => a(s().delete(`/api/v1/blocks/${pro.userId}`)),
    report: (a) =>
      a(s().post('/api/v1/reports').set('Idempotency-Key', randomUUID())).send({
        target_type: 'user',
        conversation_id: conversationId,
        reason: 'spam',
      }),
  };
}

const asToken =
  (token: string): Auth =>
  (r) =>
    r.set(bearer(token));

async function expectAll(
  calls: ReturnType<typeof routes>,
  auth: Auth,
  expected: [Route, number, string?][],
) {
  for (const [route, status, code] of expected) {
    const res = await calls[route](auth);
    expect({ route, status: res.status }).toEqual({ route, status });
    if (code) expect({ route, code: errorOf(res.body).code }).toEqual({ route, code });
  }
}

/** A homeowner with an enquiry to the shared professional. */
async function member() {
  const ho = await k.homeowner(NAMES.shift()!, 'homeowner');
  const created = await k.enquire(ho.token, pro.proId);
  return { ho, calls: routes(created.conversation.id) };
}

describe('safety access sweep (P10.7-2)', () => {
  it('signed out: 401 on every route', async () => {
    const { calls } = await member();
    await expectAll(
      calls,
      (r) => r,
      (['block', 'list', 'unblock', 'report'] as const).map(
        (r) => [r, 401, 'UNAUTHENTICATED'] as [Route, number, string],
      ),
    );
  });

  it('an active homeowner: block, list, unblock and report', async () => {
    const { ho, calls } = await member();
    await expectAll(calls, asToken(ho.token), [
      ['block', 201],
      ['list', 200],
      ['unblock', 204],
      ['unblock', 404, 'NOT_FOUND'],
      ['report', 201],
      ['report', 409, 'REPORT_EXISTS'],
    ]);
  });

  it('the professional side: the same routes, either active role', async () => {
    const { ho, calls } = await member();
    // The professional names the homeowner through the conversation (D-P10-55).
    await expectAll(calls, asToken(pro.token), [
      ['block', 201],
      ['list', 200],
      ['report', 201],
    ]);
    await request(k.server())
      .delete(`/api/v1/blocks/${ho.userId}`)
      .set(bearer(pro.token))
      .expect(204);
    // Both roles on one account, with the other role active: the routes take any role.
    const added = RoleAddResult.parse(
      (
        await request(k.server())
          .patch('/api/v1/me/roles')
          .set(bearer(ho.token))
          .send({ add: 'professional' })
          .expect(200)
      ).body,
    );
    await request(k.server())
      .patch('/api/v1/me/active-role')
      .set(bearer(added.session.token))
      .send({ role: 'professional' })
      .expect(200);
    await expectAll(calls, asToken(added.session.token), [
      ['list', 200],
      ['block', 201],
      ['unblock', 204],
    ]);
  });

  it('suspended: may block, list and unblock, may not report (rules 7 and 18)', async () => {
    const { ho, calls } = await member();
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${ho.userId}`;
    await expectAll(calls, asToken(ho.token), [
      ['block', 201],
      ['list', 200],
      ['unblock', 204],
      ['report', 403, 'ACCOUNT_SUSPENDED'],
    ]);
  });

  it('deletion pending: refused everywhere', async () => {
    const { ho, calls } = await member();
    await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${ho.userId}`;
    await expectAll(
      calls,
      asToken(ho.token),
      (['block', 'list', 'unblock', 'report'] as const).map(
        (r) => [r, 403, 'DELETION_PENDING'] as [Route, number, string],
      ),
    );
  });

  it('a stranger to the conversation: the target is unknown (404)', async () => {
    const { calls } = await member();
    const stranger = await k.homeowner(NAMES.shift()!, 'homeowner');
    await expectAll(calls, asToken(stranger.token), [
      ['block', 404, 'NOT_FOUND'],
      ['report', 404, 'NOT_FOUND'],
      ['unblock', 404, 'NOT_FOUND'],
      ['list', 200],
    ]);
  });

  it('a staff session is not a member: 401 on every route', async () => {
    const { calls } = await member();
    await h.valkey.flushdb();
    const cookie = await staffSession(h, 'p10-sweep-ops@tatva.test', 'ops');
    await expectAll(
      calls,
      (r) => r.set('Cookie', cookie).set('Origin', ADMIN_ORIGIN),
      (['block', 'list', 'unblock', 'report'] as const).map(
        (r) => [r, 401, 'UNAUTHENTICATED'] as [Route, number, string],
      ),
    );
  });
});
