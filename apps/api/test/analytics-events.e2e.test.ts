import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LegalNoticeList, OtpVerifyResult, RoleAddResult } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { createHarness, type Harness } from './harness';
import { bearer, statusWithBody } from './member';
import { portfolioKit } from './portfolio';
import { staffSession } from './staff-session';

/**
 * P15 7.8: the account, professional and staff server events (13 §2.3.1, §2.3.3, §2.3.10), each
 * written in its business transaction with no phone, code, name or IP, and the consent rule at
 * write (D-P15-16): a member's rows are `pending` with the analytics purpose, else `never`.
 */
let h: Harness;
let sms: DevLogSmsSender;
const server = () => h.app.getHttpServer();
let seq = 0;
const newPhone = () => `97800${String(seq++).padStart(5, '0')}`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  sms = h.app.get(SMS_SENDER);
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

type Row = {
  name: string;
  props: Record<string, unknown>;
  forward_state: string;
  actor_type: string;
  role: string | null;
};
const eventsFor = (userId: string) =>
  h.db.sql<Row[]>`
    SELECT name, props, forward_state::text AS forward_state, actor_type::text AS actor_type, role::text AS role
      FROM analytics_events WHERE user_id = ${userId} AND source = 'server' ORDER BY id`;
const named = (rows: Row[], name: string) => rows.filter((r) => r.name === name);

async function signIn(phone: string) {
  await request(server())
    .post('/api/v1/auth/otp/request')
    .send({ phone })
    .expect(statusWithBody(202));
  return OtpVerifyResult.parse(
    (
      await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ phone, code: sms.sent.at(-1)!.code })
        .expect(statusWithBody(200))
    ).body,
  );
}

async function consentAll(token: string, purposesOf: (p: string[]) => string[] = (p) => p) {
  const notices = LegalNoticeList.parse(
    (await request(server()).get('/api/v1/legal/notices/current').expect(200)).body,
  );
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({
      action: 'given',
      consents: notices.data.map((n) => ({ notice_id: n.id, purposes: purposesOf(n.purposes) })),
    })
    .expect(statusWithBody(201));
  return notices;
}

describe('account events (13 §2.3.1)', () => {
  it('sign-up: otp_verified, consent_recorded, role_selected and signup_completed; then sign-in and logout', async () => {
    const phone = newPhone();
    const first = await signIn(phone);
    const userId = first.user.id;
    await consentAll(first.session.token);
    await request(server())
      .patch('/api/v1/me')
      .set(bearer(first.session.token))
      .send({ name: 'Ananya Rao' })
      .expect(200);
    const added = RoleAddResult.parse(
      (
        await request(server())
          .patch('/api/v1/me/roles')
          .set(bearer(first.session.token))
          .send({ add: 'homeowner' })
          .expect(200)
      ).body,
    );
    const rows = await eventsFor(userId);
    expect(named(rows, 'otp_verified')[0]).toMatchObject({
      props: { is_new_account: true, attempt_number: 1 },
      // Before consent the member has not given the analytics purpose (D-P15-16).
      forward_state: 'never',
    });
    const consents = named(rows, 'consent_recorded');
    expect(consents.map((c) => c.props.notice_kind).sort()).toEqual(['privacy', 'terms']);
    expect(consents[0]!.props).toMatchObject({ consent_action: 'given', is_reprompt: false });
    expect(named(rows, 'role_selected')[0]).toMatchObject({
      props: { role: 'homeowner', is_first_role: true },
      forward_state: 'pending',
    });
    expect(named(rows, 'signup_completed')[0]!.props).toEqual({ role: 'homeowner' });

    // Signing in again is a login, and logout is its own event.
    await h.valkey.flushdb();
    await signIn(phone);
    await request(server())
      .post('/api/v1/auth/logout')
      .set(bearer(added.session.token))
      .expect(204);
    const after = await eventsFor(userId);
    expect(named(after, 'otp_verified').at(-1)!.props).toMatchObject({ is_new_account: false });
    expect(named(after, 'login_completed')[0]!.props).toEqual({ is_in_deletion_grace: false });
    expect(named(after, 'logout')).toHaveLength(1);
    // Nothing personal in any prop.
    const all = JSON.stringify(after);
    expect(all).not.toContain(phone);
    expect(all).not.toContain('Ananya');
  });

  it('a second role and a switch; withdrawing analytics makes later rows never', async () => {
    const first = await signIn(newPhone());
    const userId = first.user.id;
    const notices = await consentAll(first.session.token);
    await request(server())
      .patch('/api/v1/me')
      .set(bearer(first.session.token))
      .send({ name: 'Kiran Das' })
      .expect(200);
    const one = RoleAddResult.parse(
      (
        await request(server())
          .patch('/api/v1/me/roles')
          .set(bearer(first.session.token))
          .send({ add: 'homeowner' })
          .expect(200)
      ).body,
    );
    const two = RoleAddResult.parse(
      (
        await request(server())
          .patch('/api/v1/me/roles')
          .set(bearer(one.session.token))
          .send({ add: 'professional' })
          .expect(200)
      ).body,
    );
    const token = two.session.token;
    await request(server())
      .patch('/api/v1/me/active-role')
      .set(bearer(token))
      .send({ role: 'professional' })
      .expect(200);
    let rows = await eventsFor(userId);
    expect(named(rows, 'role_selected').map((r) => r.props.is_first_role)).toEqual([true, false]);
    expect(named(rows, 'signup_completed')).toHaveLength(1);
    expect(named(rows, 'role_switched')[0]!.props).toEqual({
      from_role: 'homeowner',
      to_role: 'professional',
    });

    const privacy = notices.data.find((n) => n.kind === 'privacy')!;
    await request(server())
      .post('/api/v1/me/consents')
      .set(bearer(token))
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'withdrawn', consents: [{ notice_id: privacy.id, purposes: ['analytics'] }] })
      .expect(statusWithBody(201));
    await request(server())
      .patch('/api/v1/me/active-role')
      .set(bearer(token))
      .send({ role: 'homeowner' })
      .expect(200);
    rows = await eventsFor(userId);
    expect(named(rows, 'consent_recorded').at(-1)!.props).toMatchObject({
      consent_action: 'withdrawn',
      purposes: ['analytics'],
      is_reprompt: true,
    });
    expect(named(rows, 'role_switched').at(-1)).toMatchObject({ forward_state: 'never' });
  });

  it('deletion requested and cancelled; a refused action leaves no event', async () => {
    const phone = newPhone();
    const first = await signIn(phone);
    const userId = first.user.id;
    await consentAll(first.session.token);
    await request(server())
      .patch('/api/v1/me')
      .set(bearer(first.session.token))
      .send({ name: 'Leela Iyer' })
      .expect(200);
    const added = RoleAddResult.parse(
      (
        await request(server())
          .patch('/api/v1/me/roles')
          .set(bearer(first.session.token))
          .send({ add: 'homeowner' })
          .expect(200)
      ).body,
    );
    let token = added.session.token;
    // A wrong code is refused before anything is written.
    await request(server())
      .post('/api/v1/auth/otp/request')
      .set(bearer(token))
      .send({ purpose: 'step_up', step_up_action: 'deletion_request' })
      .expect(202);
    const code = sms.sent.at(-1)!.code;
    await request(server())
      .post('/api/v1/me/deletion-request')
      .set(bearer(token))
      .set('Idempotency-Key', randomUUID())
      .send({ otp_code: code === '000000' ? '111111' : '000000' })
      .expect(401);
    expect(named(await eventsFor(userId), 'deletion_requested')).toHaveLength(0);
    await request(server())
      .post('/api/v1/me/deletion-request')
      .set(bearer(token))
      .set('Idempotency-Key', randomUUID())
      .send({ otp_code: code })
      .expect(201);
    const [grace] = await h.db.sql<
      { value: number }[]
    >`SELECT value FROM settings WHERE key = 'deletion.grace_days'`;
    expect(named(await eventsFor(userId), 'deletion_requested')[0]!.props).toEqual({
      grace_days: grace!.value,
      has_open_consultations: false,
      is_professional: false,
    });
    // Restore after signing in during grace.
    await h.valkey.flushdb();
    const back = await signIn(phone);
    token = back.session.token;
    await request(server()).delete('/api/v1/me/deletion-request').set(bearer(token)).expect(200);
    const rows = await eventsFor(userId);
    expect(named(rows, 'login_completed').at(-1)!.props).toEqual({ is_in_deletion_grace: true });
    expect(named(rows, 'deletion_cancelled')[0]!.props).toEqual({ days_into_grace: 0 });
  });
});

describe('professional events (13 §2.3.3)', () => {
  it('pro_profile_edited after onboarding, keys only; profile_completed once', async () => {
    const kit = portfolioKit(h, '97801');
    const pro = await kit.professional('Sharma Woodworks');
    // During onboarding a write is not an edit.
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ bio: 'Kitchens and wardrobes.' })
      .expect(200);
    expect(named(await eventsFor(pro.userId), 'pro_profile_edited')).toHaveLength(0);
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ onboarding_completed: true, business_name: 'Sharma Woodworks LLP' })
      .expect(200);
    await request(server())
      .put('/api/v1/professionals/me/localities')
      .set(bearer(pro.token))
      .send({ all_gurugram: true })
      .expect(200);
    // The rest of the completeness check, set directly: services, a ready photo count of 0
    // and a verified status, so the next write completes the profile.
    const [limits] = await h.db.sql<{ value: { min_onboarding_images: number } }[]>`
      SELECT value FROM settings WHERE key = 'limits.professional'`;
    await h.db
      .sql`UPDATE settings SET value = jsonb_set(value, '{min_onboarding_images}', '0') WHERE key = 'limits.professional'`;
    await h.db.sql`
      INSERT INTO professional_services (professional_id, service_id)
      SELECT ${pro.proId}, s.id FROM services s JOIN professionals p ON p.primary_category_id = s.category_id
       WHERE p.id = ${pro.proId} AND s.active LIMIT 1 ON CONFLICT DO NOTHING`;
    await h.db
      .sql`UPDATE professionals SET verification_status = 'verified', verified_at = now() WHERE id = ${pro.proId}`;
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ headline: 'Modular kitchens' })
      .expect(200);
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ headline: 'Kitchens' })
      .expect(200);
    const rows = await eventsFor(pro.userId);
    const edits = named(rows, 'pro_profile_edited');
    expect(edits[0]!.props).toEqual({
      professional_id: pro.proId,
      fields_changed: ['localities'],
      review_required: false,
    });
    expect(edits.at(-1)!.props).toMatchObject({ fields_changed: ['headline'] });
    expect(JSON.stringify(edits)).not.toContain('Kitchens');
    const completed = named(rows, 'profile_completed');
    expect(completed).toHaveLength(1);
    expect(completed[0]!.props).toMatchObject({
      professional_id: pro.proId,
      is_agent_created: false,
    });
    await h.db.sql`
      UPDATE settings SET value = jsonb_set(value, '{min_onboarding_images}', ${String(limits!.value.min_onboarding_images)}::jsonb)
       WHERE key = 'limits.professional'`;
  });
});

describe('staff events (13 §2.3.10)', () => {
  it('admin_login on every completed sign-in, staff actor, never forwarded', async () => {
    await staffSession(h, 'analytics-ops@tatva.test', 'ops');
    const rows = await h.db.sql<
      { props: unknown; forward_state: string; staff_id: string | null }[]
    >`
      SELECT props, forward_state::text AS forward_state, staff_id FROM analytics_events
       WHERE name = 'admin_login' ORDER BY id DESC LIMIT 1`;
    expect(rows[0]).toMatchObject({
      props: { is_first_2fa_enrolment: true },
      forward_state: 'never',
    });
    expect(rows[0]!.staff_id).not.toBeNull();
  });
});

describe('internal accounts (ANALYTICS-014)', () => {
  it('a00 leaves out the ids in analytics.internal_user_ids and every staff row', async () => {
    const team = await signIn(newPhone());
    const member = await signIn(newPhone());
    const a00 = readFileSync(
      join(__dirname, '..', '..', '..', 'docs', 'sql', 'a00-counted-events.sql'),
      'utf8',
    );
    const before = await h.db.sql.unsafe<{ name: string; members: string }[]>(a00);
    const membersFor = (rows: { name: string; members: string }[]) =>
      Number(rows.find((r) => r.name === 'otp_verified')?.members ?? 0);
    await h.db
      .sql`UPDATE settings SET value = ${JSON.stringify([team.user.id])}::jsonb WHERE key = 'analytics.internal_user_ids'`;
    const after = await h.db.sql.unsafe<{ name: string; members: string }[]>(a00);
    expect(membersFor(after)).toBe(membersFor(before) - 1);
    expect(after.some((r) => r.name === 'admin_login')).toBe(false);
    await h.db
      .sql`UPDATE settings SET value = '[]'::jsonb WHERE key = 'analytics.internal_user_ids'`;
    expect(member.user.id).not.toBe(team.user.id);
  });
});

describe('consent at write for client events (D-P15-16, ANALYTICS-008)', () => {
  const batch = (anonymousId: string) => ({
    anonymous_id: anonymousId,
    events: [
      {
        event_id: randomUUID(),
        name: 'prefs_cleared',
        schema_version: 1,
        occurred_at: new Date().toISOString(),
        props: {},
      },
    ],
  });
  const stateOf = async (anonymousId: string) =>
    (
      await h.db.sql<{ forward_state: string }[]>`
        SELECT forward_state::text AS forward_state FROM analytics_events
         WHERE anonymous_id = ${anonymousId} AND source = 'client'`
    )[0]?.forward_state;

  it('a member without the analytics purpose is never forwarded; a guest stays held', async () => {
    const first = await signIn(newPhone());
    await consentAll(first.session.token, (p) => p.filter((x) => x !== 'analytics'));
    const anon = randomUUID();
    await request(server())
      .post('/api/v1/events')
      .set(bearer(first.session.token))
      .send(batch(anon))
      .expect(200);
    expect(await stateOf(anon)).toBe('never');
    const guest = randomUUID();
    await request(server()).post('/api/v1/events').send(batch(guest)).expect(200);
    expect(await stateOf(guest)).toBe('held');
  });
});

describe('guest linking (ANALYTICS-006, D-P15-13)', () => {
  const guestEvent = (anonymousId: string) =>
    request(server())
      .post('/api/v1/events')
      .send({
        anonymous_id: anonymousId,
        events: [
          {
            event_id: randomUUID(),
            name: 'prefs_cleared',
            schema_version: 1,
            occurred_at: new Date().toISOString(),
            props: {},
          },
        ],
      })
      .expect(200);
  const signInWith = async (phone: string, anonymousId: string) => {
    await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ phone })
      .expect(statusWithBody(202));
    return OtpVerifyResult.parse(
      (
        await request(server())
          .post('/api/v1/auth/otp/verify')
          .send({ phone, code: sms.sent.at(-1)!.code, anonymous_id: anonymousId })
          .expect(statusWithBody(200))
      ).body,
    );
  };
  const rowsOf = (anonymousId: string) =>
    h.db.sql<{ user_id: string | null; actor_type: string; forward_state: string }[]>`
      SELECT user_id, actor_type::text AS actor_type, forward_state::text AS forward_state
        FROM analytics_events WHERE anonymous_id = ${anonymousId} AND source = 'client' ORDER BY id`;

  it("links the device's held guest events at sign-in; another person cannot claim them", async () => {
    const device = randomUUID();
    await guestEvent(device);
    await guestEvent(device);
    const a = await signInWith(newPhone(), device);
    const linked = await rowsOf(device);
    expect(linked).toHaveLength(2);
    for (const r of linked) {
      // A new account has no analytics consent yet, so its rows are never forwarded.
      expect(r).toEqual({ user_id: a.user.id, actor_type: 'user', forward_state: 'never' });
    }
    // Someone else sends the same id: nothing moves, and later guest rows stay guest rows.
    await guestEvent(device);
    await h.valkey.flushdb();
    const b = await signInWith(newPhone(), device);
    const after = await rowsOf(device);
    expect(after.filter((r) => r.user_id === b.user.id)).toEqual([]);
    expect(after.at(-1)).toEqual({ user_id: null, actor_type: 'guest', forward_state: 'held' });
  });
});
