import {
  ErrorEnvelope,
  OtpVerifyResult,
  ProfessionalList,
  PublishingResult,
  ReinstateResult,
  RevokeSessionsResult,
  SuspendResult,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountActionsService } from '../src/modules/admin-ops/account-actions.service';
import type { DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { createHarness, type Harness } from './harness';
import { bearer, statusWithBody } from './member';
import { portfolioKit } from './portfolio';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Phase 7.3: account actions (08 §4.5.5 to §4.5.7, §4.6.8; P14-PLAN §5 rows 17, 18, 19, 26),
 * each proved from the member's side as well as the console's.
 */
let h: Harness;
let kit: ReturnType<typeof portfolioKit>;
const server = () => h.app.getHttpServer();
type Who = 'ops' | 'ops2' | 'support' | 'super_admin';
const cookies: Partial<Record<Who, string>> = {};
const staffIds: Partial<Record<Who, string>> = {};
const NOW = '2026-10-20T05:00:00.000Z';

type Pro = { token: string; userId: string; proId: string; slug: string; projectId: string };
let pro: Pro;
let homeowner: { token: string; userId: string };

const C2 = encodeURIComponent('Fake identity confirmed by two documents');
const C1 = encodeURIComponent('Lost phone');
const errorOf = (body: unknown) => ErrorEnvelope.parse(body).error;

const act = (who: Who, path: string, body: object | null, reason: string | null = C2) => {
  const r = request(server())
    .post(`/api/v1/admin${path}`)
    .set('Cookie', cookies[who]!)
    .set('Origin', ADMIN_ORIGIN);
  if (reason !== null) r.set('X-Action-Reason', reason);
  return body === null ? r.send() : r.send(body);
};

/** Signs the member in again with a fresh code (what A-03 does after a revoke). */
async function signIn(userId: string): Promise<string> {
  const [u] = await h.db.sql<{ phone: string }[]>`SELECT phone FROM users WHERE id = ${userId}`;
  const sms = h.app.get<DevLogSmsSender>(SMS_SENDER);
  // The OTP cooldown and rate buckets live in Valkey; a test signs the same phone in twice.
  await h.valkey.flushdb();
  await request(server())
    .post('/api/v1/auth/otp/request')
    .send({ phone: u!.phone })
    .expect(statusWithBody(202));
  const verified = OtpVerifyResult.parse(
    (
      await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ phone: u!.phone, code: sms.sent.at(-1)!.code })
        .expect(statusWithBody(200))
    ).body,
  );
  return verified.session.token;
}

const registerDevice = (token: string, n: string) =>
  request(server())
    .post('/api/v1/me/devices')
    .set(bearer(token))
    .send({
      installation_id: `install-${n}-abcd`,
      platform: 'android',
      push_token: null,
      os_permission: 'undetermined',
      app_version: '0.2.0',
      build_number: '6',
      os_version: '14',
      locale: 'en-IN',
    });

const listed = async (proId: string) =>
  ProfessionalList.parse(
    (await request(server()).get('/api/v1/professionals?limit=50').expect(200)).body,
  ).data.some((c) => c.id === proId);

async function publicPro(name: string): Promise<Pro> {
  await h.valkey.flushdb();
  const p = await kit.professional(name);
  const project = await kit.published(p.token, 1, `${name} kitchen`);
  await h.db.sql`UPDATE professionals SET verification_status = 'verified', verified_at = ${NOW},
                 years_experience = 5 WHERE id = ${p.proId}`;
  const [loc] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM localities WHERE slug = 'sector-56'`;
  await h.db.sql`INSERT INTO professional_localities (professional_id, locality_id)
                 VALUES (${p.proId}, ${loc!.id})`;
  const [row] = await h.db.sql<{ slug: string }[]>`
    SELECT slug FROM professionals WHERE id = ${p.proId}`;
  return { ...p, slug: row!.slug, projectId: project.id };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 1 });
  kit = portfolioKit(h, '97760');
  for (const [who, role] of [
    ['super_admin', 'super_admin'],
    ['ops', 'ops'],
    ['ops2', 'ops'],
    ['support', 'support'],
  ] as const) {
    cookies[who] = await staffSession(h, `${who}@tatva.test`, role);
    const [s] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM staff WHERE email = ${`${who}@tatva.test`}`;
    staffIds[who] = s!.id;
  }
  pro = await publicPro('Meera Joshi');
  homeowner = await kit.member('Asha Menon', 'homeowner');
});
afterAll(async () => {
  await h?.close();
});

describe('POST /admin/users/{id}/suspend (ADMIN-011)', () => {
  it('refuses Support with 403 STAFF_ROLE_REQUIRED and changes nothing (MVP-D-033)', async () => {
    const res = await act('support', `/users/${pro.userId}/suspend`, {
      reason_code: 'fake_identity',
      note: 'Documents did not match',
    }).expect(403);
    expect(errorOf(res.body).code).toBe('STAFF_ROLE_REQUIRED');
    const [u] = await h.db.sql<{ status: string }[]>`
      SELECT status FROM users WHERE id = ${pro.userId}`;
    expect(u!.status).toBe('active');
  });

  it('asks for a C2 reason of at least 10 characters and a code from the subset', async () => {
    const short = await act(
      'ops',
      `/users/${pro.userId}/suspend`,
      { reason_code: 'abuse', note: 'n' },
      encodeURIComponent('too short'),
    ).expect(400);
    expect(errorOf(short.body)).toMatchObject({ code: 'REASON_REQUIRED' });
    await act('ops', `/users/${pro.userId}/suspend`, {
      reason_code: 'copyright',
      note: 'n',
    }).expect(400);
  });

  it('suspends in one go: status, sessions, devices, discovery, notice, action, audit, event', async () => {
    await registerDevice(pro.token, 'pro1').expect(statusWithBody(201));
    expect(await listed(pro.proId)).toBe(true);
    await request(server()).get(`/api/v1/professionals/${pro.slug}`).expect(200);

    const res = SuspendResult.parse(
      (
        await act('ops', `/users/${pro.userId}/suspend`, {
          reason_code: 'fake_identity',
          note: 'Documents did not match the name',
        }).expect(statusWithBody(200))
      ).body,
    );
    expect(res.status).toBe('suspended');
    expect(res.blast_radius).toEqual({
      sessions_revoked: expect.any(Number),
      open_conversations: 0,
      published_projects_hidden: 1,
      public_profile_hidden: true,
    });
    expect(res.blast_radius.sessions_revoked).toBeGreaterThanOrEqual(1);

    // The member side: the old session is gone, devices too, the profile and project are 404.
    await request(server()).get('/api/v1/me').set(bearer(pro.token)).expect(401);
    const devices = await h.db.sql`SELECT 1 FROM devices WHERE user_id = ${pro.userId}`;
    expect(devices).toHaveLength(0);
    await request(server()).get(`/api/v1/professionals/${pro.slug}`).expect(404);
    await request(server()).get(`/api/v1/portfolio-projects/${pro.projectId}`).expect(404);
    expect(await listed(pro.proId)).toBe(false);

    // Signing in again gives the restricted session: A-17 reads, anything else is 403.
    const token = await signIn(pro.userId);
    const me = await request(server()).get('/api/v1/me').set(bearer(token)).expect(200);
    expect(me.body.status).toBe('suspended');
    const refused = await request(server())
      .put('/api/v1/me/notification-preferences')
      .set(bearer(token))
      .send({})
      .expect(403);
    expect(errorOf(refused.body).code).toBe('ACCOUNT_SUSPENDED');

    const [notice] = await h.db.sql<{ event_code: string; title: string }[]>`
      SELECT event_code, title FROM notifications WHERE user_id = ${pro.userId}
         AND event_code = 'NTF-35'`;
    expect(notice!.title).toBe(
      'Your account was suspended. Reason: concerns about the identity on the account.',
    );
    const [action] = await h.db.sql<{ staff_id: string; reason_code: string; note: string }[]>`
      SELECT staff_id, reason_code, note FROM moderation_actions
       WHERE subject_user_id = ${pro.userId} AND action = 'suspend'`;
    expect(action).toMatchObject({ staff_id: staffIds.ops, reason_code: 'fake_identity' });
    const [audit] = await h.db.sql<{ actor_id: string; reason: string; after: string }[]>`
      SELECT actor_id, reason, after::text FROM audit_log
       WHERE action = 'user.suspend' AND entity_id = ${pro.userId}`;
    expect(audit!.actor_id).toBe(staffIds.ops);
    expect(audit!.reason).toBe('Fake identity confirmed by two documents');
    expect(JSON.parse(audit!.after)).toMatchObject({
      suspension_reason_code: 'fake_identity',
      blast_radius: { published_projects_hidden: 1 },
    });
    const [event] = await h.db.sql<
      { actor_type: string; staff_id: string; forward_state: string; props: unknown }[]
    >`
      SELECT actor_type, staff_id, forward_state, props FROM analytics_events
       WHERE name = 'user_suspended'`;
    expect(event).toMatchObject({
      actor_type: 'staff',
      staff_id: staffIds.ops,
      forward_state: 'never',
      props: { subject_user_id: pro.userId, is_professional: true, is_from_report: false },
    });
  });

  it('answers 409 INVALID_STATE to a repeat (no idempotency store, D-P14-26)', async () => {
    const res = await act('ops', `/users/${pro.userId}/suspend`, {
      reason_code: 'abuse',
      note: 'Again',
    }).expect(409);
    expect(errorOf(res.body)).toMatchObject({
      code: 'INVALID_STATE',
      details: { status: 'suspended' },
    });
    const actions = await h.db.sql`
      SELECT 1 FROM moderation_actions WHERE subject_user_id = ${pro.userId} AND action = 'suspend'`;
    expect(actions).toHaveLength(1);
  });

  it('answers 404 for an unknown id and a pending_consent row', async () => {
    await act('ops', '/users/3f8e8a4e-2b1c-4d8e-9a57-0f6c2d1b7e10/suspend', {
      reason_code: 'spam',
      note: 'Spam',
    }).expect(404);
    const [p] = await h.db.sql<{ id: string }[]>`
      INSERT INTO users (phone) VALUES ('+919776099999') RETURNING id`;
    await act('ops', `/users/${p!.id}/suspend`, { reason_code: 'spam', note: 'Spam' }).expect(404);
  });

  it("refuses a staff member's own member account (D-P14-20)", async () => {
    const [own] = await h.db.sql<{ id: string }[]>`
      INSERT INTO users (phone, name, email, email_verified_at, status, active_role)
      VALUES ('+919776099998', 'Ops Person', 'OPS@tatva.test', now(), 'active', 'homeowner')
      RETURNING id`;
    const res = await act('ops', `/users/${own!.id}/suspend`, {
      reason_code: 'spam',
      note: 'Spam',
    }).expect(403);
    expect(errorOf(res.body).code).toBe('SELF_ACTION_NOT_ALLOWED');
    await act('ops', `/users/${own!.id}/sessions/revoke`, null, C1).expect(403);
  });

  it('an unverified copy of a staff email does not shield a member (D-S2-4511)', async () => {
    const [other] = await h.db.sql<{ id: string }[]>`
      INSERT INTO users (phone, name, email, status, active_role)
      VALUES ('+919776099997', 'Not Ops', 'ops@tatva.test', 'active', 'homeowner')
      RETURNING id`;
    await act('ops', `/users/${other!.id}/suspend`, { reason_code: 'spam', note: 'Spam' }).expect(
      200,
    );
  });
});

describe('POST /admin/users/{id}/reinstate (08 §4.5.6)', () => {
  it('refuses the staff member whose suspension stands, and Support', async () => {
    const own = await act(
      'ops',
      `/users/${pro.userId}/reinstate`,
      { note: 'Appeal upheld' },
      C1,
    ).expect(403);
    expect(errorOf(own.body).code).toBe('SELF_ACTION_NOT_ALLOWED');
    const support = await act(
      'support',
      `/users/${pro.userId}/reinstate`,
      { note: 'Appeal upheld' },
      C1,
    ).expect(403);
    expect(errorOf(support.body).code).toBe('STAFF_ROLE_REQUIRED');
  });

  it('lets another staff member reinstate; the profile returns, the old session does not', async () => {
    const res = ReinstateResult.parse(
      (
        await act('ops2', `/users/${pro.userId}/reinstate`, { note: 'Appeal upheld' }, C1).expect(
          statusWithBody(200),
        )
      ).body,
    );
    expect(res).toEqual({ user_id: pro.userId, status: 'active', visible_again: true });
    const [u] = await h.db.sql<
      { status: string; suspended_at: Date | null; suspension_reason_code: string | null }[]
    >`SELECT status, suspended_at, suspension_reason_code FROM users WHERE id = ${pro.userId}`;
    expect(u).toEqual({ status: 'active', suspended_at: null, suspension_reason_code: null });
    await request(server()).get(`/api/v1/professionals/${pro.slug}`).expect(200);
    expect(await listed(pro.proId)).toBe(true);
    // Sessions stay revoked (D-P14-21): the token from before the suspension still fails.
    await request(server()).get('/api/v1/me').set(bearer(pro.token)).expect(401);

    const [notice] = await h.db.sql<{ title: string }[]>`
      SELECT title FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-36'`;
    expect(notice!.title).toMatch(/^Your account was reinstated on \d{1,2} \w+ 2026\.$/);
    const [event] = await h.db.sql<{ staff_id: string; props: unknown }[]>`
      SELECT staff_id, props FROM analytics_events WHERE name = 'user_reinstated'`;
    expect(event).toEqual({
      staff_id: staffIds.ops2,
      props: { subject_user_id: pro.userId, days_suspended: 0 },
    });
    const [audit] = await h.db.sql<{ actor_id: string }[]>`
      SELECT actor_id FROM audit_log WHERE action = 'user.reinstate' AND entity_id = ${pro.userId}`;
    expect(audit!.actor_id).toBe(staffIds.ops2);
  });

  it('answers 409 for a member who is not suspended', async () => {
    const res = await act('ops2', `/users/${pro.userId}/reinstate`, { note: 'Again' }, C1).expect(
      409,
    );
    expect(errorOf(res.body)).toMatchObject({
      code: 'INVALID_STATE',
      details: { status: 'active' },
    });
  });
});

describe('POST /admin/users/{id}/sessions/revoke (ADMIN-012)', () => {
  it('lets Support sign a member out everywhere; the next call is 401 and devices are gone', async () => {
    await registerDevice(homeowner.token, 'home1').expect(statusWithBody(201));
    const res = RevokeSessionsResult.parse(
      (
        await act('support', `/users/${homeowner.userId}/sessions/revoke`, null, C1).expect(
          statusWithBody(200),
        )
      ).body,
    );
    expect(res.user_id).toBe(homeowner.userId);
    expect(res.sessions_revoked).toBeGreaterThanOrEqual(1);
    const r = await request(server()).get('/api/v1/me').set(bearer(homeowner.token)).expect(401);
    expect(errorOf(r.body).code).toBe('SESSION_EXPIRED');
    expect(await h.db.sql`SELECT 1 FROM devices WHERE user_id = ${homeowner.userId}`).toHaveLength(
      0,
    );
    const [notice] = await h.db.sql<{ event_code: string; event_group: string }[]>`
      SELECT event_code, event_group FROM notifications
       WHERE user_id = ${homeowner.userId} AND event_code = 'NTF-53'`;
    expect(notice).toEqual({ event_code: 'NTF-53', event_group: 'security' });
    const [audit] = await h.db.sql<{ after: { sessions_revoked: number }; reason: string }[]>`
      SELECT after, reason FROM audit_log
       WHERE action = 'user.sessions_revoke' AND entity_id = ${homeowner.userId}`;
    expect(audit!.after.sessions_revoked).toBe(res.sessions_revoked);
    expect(audit!.reason).toBe('Lost phone');
    // The member signs in again and carries on.
    const token = await signIn(homeowner.userId);
    await request(server()).get('/api/v1/me').set(bearer(token)).expect(200);
  });

  it('answers 409 when there is no live session, and needs a reason', async () => {
    await act('ops', `/users/${homeowner.userId}/sessions/revoke`, null, C1).expect(200);
    const res = await act('ops', `/users/${homeowner.userId}/sessions/revoke`, null, C1).expect(
      409,
    );
    expect(errorOf(res.body).details).toEqual({ active_sessions: 0 });
    await act('ops', `/users/${homeowner.userId}/sessions/revoke`, null, null).expect(400);
  });
});

describe('POST /admin/professionals/{id}/publishing (SAFETY-011)', () => {
  const copyrightHide = async (proUserId: string, targetId: string) => {
    await h.db.sql`
      INSERT INTO moderation_actions (source, staff_id, subject_user_id, target_type, target_id,
                                      action, reason_code, note)
      VALUES ('staff', ${staffIds.ops!}, ${proUserId}, 'portfolio_project', ${targetId},
              'hide', 'copyright', 'Copied from a magazine')`;
  };

  it('refuses a manual suspension with no upheld copyright hide, and Support', async () => {
    const res = await act('ops', `/professionals/${pro.proId}/publishing`, {
      action: 'suspend',
      note: 'Copyright',
    }).expect(409);
    expect(errorOf(res.body).details).toEqual({ copyright_strikes: 0 });
    const support = await act('support', `/professionals/${pro.proId}/publishing`, {
      action: 'suspend',
      note: 'Copyright',
    }).expect(403);
    expect(errorOf(support.body).code).toBe('STAFF_ROLE_REQUIRED');
  });

  it('suspends publishing after one upheld hide (C2), keeps published work public, blocks new work', async () => {
    await copyrightHide(pro.userId, pro.projectId);
    // C2 for suspend: a short reason is refused.
    await act(
      'ops',
      `/professionals/${pro.proId}/publishing`,
      { action: 'suspend', note: 'Copyright' },
      encodeURIComponent('Copyright'),
    ).expect(400);
    const res = PublishingResult.parse(
      (
        await act('ops', `/professionals/${pro.proId}/publishing`, {
          action: 'suspend',
          note: 'Copyright',
        }).expect(statusWithBody(200))
      ).body,
    );
    expect(res.copyright_strikes).toBe(1);
    expect(res.publishing_suspended_at).not.toBeNull();
    // 08 §4.6.8: already published work stays published (D-P14-41).
    await request(server()).get(`/api/v1/professionals/${pro.slug}`).expect(200);
    const token = await signIn(pro.userId);
    const draft = await kit.project(token, { title: 'New bathroom' });
    const refused = await kit.patch(token, draft.id, { status: 'published' }).expect(403);
    expect(errorOf(refused.body).code).toBe('PUBLISHING_SUSPENDED');
    const [notice] = await h.db.sql<{ title: string }[]>`
      SELECT title FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-54'`;
    expect(notice!.title).toContain('Reason: a copyright complaint.');
    await act('ops', `/professionals/${pro.proId}/publishing`, {
      action: 'suspend',
      note: 'Copyright',
    }).expect(409);
  });

  it('reinstates with a C1 reason and tells the professional (NTF-55)', async () => {
    const res = PublishingResult.parse(
      (
        await act(
          'super_admin',
          `/professionals/${pro.proId}/publishing`,
          { action: 'reinstate', note: 'Licence shown' },
          C1,
        ).expect(statusWithBody(200))
      ).body,
    );
    expect(res).toEqual({
      professional_id: pro.proId,
      publishing_suspended_at: null,
      copyright_strikes: 1,
    });
    const rows = await h.db.sql<{ action: string; target_type: string; reason_code: string }[]>`
      SELECT action::text, target_type::text, reason_code::text FROM moderation_actions
       WHERE subject_user_id = ${pro.userId} AND action IN ('suspend_publishing', 'reinstate_publishing')
       ORDER BY created_at`;
    expect(rows).toEqual([
      { action: 'suspend_publishing', target_type: 'professional', reason_code: 'copyright' },
      { action: 'reinstate_publishing', target_type: 'professional', reason_code: 'copyright' },
    ]);
    const audits = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE entity_id = ${pro.proId}
         AND action LIKE 'professional.publishing_%' ORDER BY created_at`;
    expect(audits.map((a) => a.action)).toEqual([
      'professional.publishing_suspend',
      'professional.publishing_reinstate',
    ]);
    await h.db
      .sql`SELECT 1 FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-55'`.then(
      (r) => expect(r).toHaveLength(1),
    );
    await act(
      'ops',
      `/professionals/${pro.proId}/publishing`,
      { action: 'reinstate', note: 'Again' },
      C1,
    ).expect(409);
  });

  it('the repeat copyright rule suspends at the threshold, not before, and ignores restored hides', async () => {
    const rule = h.app.get(AccountActionsService);
    const second = await publicPro('Kiran Rao');
    const run = () =>
      h.db.db.transaction((tx) =>
        rule.applyCopyrightRule(tx, staffIds.ops!, second.userId, 'Copyright decision'),
      );
    await copyrightHide(second.userId, second.projectId);
    expect(await run()).toBe(false);
    // A hide later restored does not count (D-P10-29).
    const restoredTarget = '9b2d1c3e-4f5a-4b6c-8d7e-0a1b2c3d4e5f';
    await copyrightHide(second.userId, restoredTarget);
    await h.db.sql`
      INSERT INTO moderation_actions (source, staff_id, subject_user_id, target_type, target_id,
                                      action, reason_code, note, created_at)
      VALUES ('staff', ${staffIds.ops!}, ${second.userId}, 'portfolio_project', ${restoredTarget},
              'restore', 'no_violation', 'Licence shown', now() + interval '1 second')`;
    expect(await run()).toBe(false);
    await copyrightHide(second.userId, '3f8e8a4e-2b1c-4d8e-9a57-0f6c2d1b7e10');
    expect(await run()).toBe(true);
    const [p] = await h.db.sql<{ publishing_suspended_at: Date | null }[]>`
      SELECT publishing_suspended_at FROM professionals WHERE id = ${second.proId}`;
    expect(p!.publishing_suspended_at).not.toBeNull();
    const [action] = await h.db.sql<{ staff_id: string; note: string }[]>`
      SELECT staff_id, note FROM moderation_actions
       WHERE subject_user_id = ${second.userId} AND action = 'suspend_publishing'`;
    expect(action).toEqual({
      staff_id: staffIds.ops,
      note: 'Copyright repeat rule: 2 upheld copyright hides',
    });
    const [notice] = await h.db.sql<{ title: string }[]>`
      SELECT title FROM notifications WHERE user_id = ${second.userId} AND event_code = 'NTF-54'`;
    expect(notice!.title).toContain('Reason: repeated copyright complaints.');
    // Already suspended: the rule does nothing more.
    expect(await run()).toBe(false);
  });
});

describe('audit rows carry ids and codes only', () => {
  it('never holds a phone number or a member name', async () => {
    const rows = await h.db.sql<{ t: string }[]>`
      SELECT row_to_json(a)::text AS t FROM audit_log a
       WHERE action IN ('user.suspend', 'user.reinstate', 'user.sessions_revoke',
                        'professional.publishing_suspend', 'professional.publishing_reinstate')`;
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const r of rows) expect(r.t).not.toMatch(/\+91|9776\d{6}|Meera|Asha|Kiran/);
  });
});
