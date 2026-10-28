import {
  AdminDashboard,
  AdminPersonRecord,
  AdminRevealResult,
  AdminUserList,
  AdminUserSearchResult,
  ErrorEnvelope,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession, type StaffRole } from './staff-session';

/**
 * Phase 7.2: Today and People (08 §4.3.1, §4.5.1 to §4.5.4; P14-PLAN §5 rows 3, 13 to 16).
 * A canary phone and email stand in for real contact details: neither may reach an audit row.
 */
let h: Harness;
const cookies: Partial<Record<StaffRole, string>> = {};
const staffIds: Partial<Record<StaffRole, string>> = {};
const server = () => h.app.getHttpServer();
const CANARY_PHONE = '+919812300001';
const CANARY_EMAIL = 'canary.person@example.com';
let pro: { userId: string; professionalId: string };
let homeowner: string;
let deleted: string;
let memberToken: string;

const get = (role: StaffRole, path: string) =>
  request(server()).get(`/api/v1/admin${path}`).set('Cookie', cookies[role]!);
const post = (role: StaffRole, path: string, body: object) =>
  request(server())
    .post(`/api/v1/admin${path}`)
    .set('Cookie', cookies[role]!)
    .set('Origin', ADMIN_ORIGIN)
    .send(body);
const reason = (text: string) => encodeURIComponent(text);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 0 });
  for (const role of ['super_admin', 'ops', 'support'] as const) {
    cookies[role] = await staffSession(h, `${role}@tatva.test`, role);
    const [s] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM staff WHERE email = ${`${role}@tatva.test`}`;
    staffIds[role] = s!.id;
  }
  const [cat] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM categories WHERE status = 'active' ORDER BY sort_order LIMIT 1`;
  const [u] = await h.db.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, email, status, active_role)
    VALUES (${CANARY_PHONE}, 'Anil Verma', ${CANARY_EMAIL}, 'active', 'professional') RETURNING id`;
  await h.db.sql`INSERT INTO user_roles (user_id, role) VALUES (${u!.id}, 'professional')`;
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, business_name, primary_category_id, verification_status)
    VALUES (${u!.id}, 'anil-verma-interiors', 'Anil Verma', 'Verma Interiors', ${cat!.id}, 'pending')
    RETURNING id`;
  pro = { userId: u!.id, professionalId: p!.id };
  const [ho] = await h.db.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919812300002', 'Ritu Sharma', 'active', 'homeowner') RETURNING id`;
  homeowner = ho!.id;
  await h.db.sql`INSERT INTO user_roles (user_id, role) VALUES (${homeowner}, 'homeowner')`;
  const [gone] = await h.db.sql<{ id: string }[]>`
    INSERT INTO users (status, deleted_at) VALUES ('deleted', now()) RETURNING id`;
  deleted = gone!.id;
  // A pending_consent row is not an account (MVP-D-050): never listed, never found.
  await h.db.sql`INSERT INTO users (phone) VALUES ('+919812300003')`;

  const [second] = await h.db.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919812300004', 'Kabir Rao', 'active', 'homeowner') RETURNING id`;
  // Queues: one initial case past its SLA, one re-review, two reports (one high), one flagged image.
  await h.db.sql`
    INSERT INTO verification_cases (professional_id, kind, status, requirements_version, submitted_at, sla_due_at)
    VALUES (${p!.id}, 'initial', 'pending', 'fd1-default-1', now() - interval '30 hours', now() - interval '6 hours')`;
  await h.db.sql`
    INSERT INTO reports (reporter_user_id, subject_user_id, target_type, target_id, reason, severity, created_at)
    VALUES (${homeowner}, ${u!.id}, 'user', ${u!.id}, 'fake', 'high', now() - interval '26 hours'),
           (${second!.id}, ${u!.id}, 'user', ${u!.id}, 'spam', 'normal', now() - interval '2 hours')`;
  await h.db.sql`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, moderation_status, exif_stripped, width, height)
    VALUES (${u!.id}, 'portfolio', 'k-held', 'image/jpeg', 300, 'clean', 'flagged', true, 800, 600)`;

  memberToken = await memberFactory(h, '98124')('Member Person', 'homeowner').then((m) => m.token);
});
afterAll(async () => {
  await h?.close();
});

describe('GET /admin/dashboard (ADM-02)', () => {
  it('gives Ops every queue with counts and oldest ages, and no names', async () => {
    const body = AdminDashboard.parse((await get('ops', '/dashboard').expect(200)).body);
    expect(body.verifications).toMatchObject({ pending: 1, re_review: 0, over_sla: 1 });
    expect(body.verifications!.oldest_age_s).toBeGreaterThanOrEqual(30 * 3600 - 60);
    expect(body.reports).toMatchObject({ open: 2, in_review: 0, high_severity: 1, over_24h: 1 });
    expect(body.held_images).toMatchObject({ count: 1 });
    expect(body.total_waiting).toBe(4);
    expect(body.oldest?.queue).toBe('verifications');
    expect(body.category_density?.length).toBeGreaterThan(0);
    expect(body.category_density!.reduce((n, c) => n + c.pending, 0)).toBe(1);
    expect(body.failed_sections).toEqual([]);
    expect(body.maintenance_enabled).toBe(false);
    expect(JSON.stringify(body)).not.toMatch(/Anil|Verma|Ritu|\+91/);
  });

  it('gives Support no verification queue and no supply density (D-P7-39, 08 §5 row 3)', async () => {
    const body = AdminDashboard.parse((await get('support', '/dashboard').expect(200)).body);
    expect(body.verifications).toBeNull();
    expect(body.category_density).toBeNull();
    expect(body.reports?.open).toBe(2);
    expect(body.total_waiting).toBe(3);
  });

  it('keeps the other sections when one fails ("One section failed" frame)', async () => {
    await h.db.sql`ALTER TABLE data_requests RENAME TO data_requests_away`;
    try {
      const body = AdminDashboard.parse((await get('ops', '/dashboard').expect(200)).body);
      expect(body.failed_sections).toEqual(['data_requests']);
      expect(body.data_requests).toBeNull();
      expect(body.reports?.open).toBe(2);
    } finally {
      await h.db.sql`ALTER TABLE data_requests_away RENAME TO data_requests`;
    }
  });

  it('refuses a member session and no session', async () => {
    await request(server()).get('/api/v1/admin/dashboard').set(bearer(memberToken)).expect(401);
    await request(server()).get('/api/v1/admin/dashboard').expect(401);
  });
});

describe('GET /admin/users (ADM-04 browse)', () => {
  it('lists accounts newest first with no phone, never a pending_consent row', async () => {
    const body = AdminUserList.parse((await get('support', '/users').expect(200)).body);
    const ids = body.data.map((u) => u.id);
    expect(ids).toContain(pro.userId);
    expect(ids).toContain(deleted);
    expect(body.data.every((u) => u.phone_masked === undefined)).toBe(true);
    expect(body.data.some((u) => u.status === 'pending_consent')).toBe(false);
  });

  it('filters by role, status and verification', async () => {
    const pros = AdminUserList.parse(
      (await get('ops', '/users?role=professional').expect(200)).body,
    );
    expect(pros.data.map((u) => u.id)).toEqual([pro.userId]);
    expect(pros.data[0]).toMatchObject({ roles: ['professional'], verification_status: 'pending' });
    const gone = AdminUserList.parse((await get('ops', '/users?status=deleted').expect(200)).body);
    expect(gone.data.map((u) => u.id)).toEqual([deleted]);
  });

  it('pages with a signed cursor bound to the filters', async () => {
    const first = AdminUserList.parse((await get('ops', '/users?limit=1').expect(200)).body);
    expect(first.next_cursor).toBeTruthy();
    const second = AdminUserList.parse(
      (await get('ops', `/users?limit=1&cursor=${first.next_cursor}`).expect(200)).body,
    );
    expect(second.data[0]!.id).not.toBe(first.data[0]!.id);
    const err = ErrorEnvelope.parse(
      (await get('ops', `/users?limit=1&role=homeowner&cursor=${first.next_cursor}`).expect(400))
        .body,
    );
    expect(err.error.code).toBe('INVALID_CURSOR');
  });

  it('answers 422 USE_BODY_SEARCH for any q (10 C-5)', async () => {
    const err = ErrorEnvelope.parse((await get('ops', '/users?q=verma').expect(422)).body);
    expect(err.error.code).toBe('USE_BODY_SEARCH');
  });
});

describe('POST /admin/users/search (ADM-04 search)', () => {
  it('needs an access reason for a phone search and audits ids, never the number', async () => {
    const err = ErrorEnvelope.parse(
      (await post('support', '/users/search', { phone: '98123 00001' }).expect(400)).body,
    );
    expect(err.error.code).toBe('REASON_REQUIRED');
    const body = AdminUserSearchResult.parse(
      (
        await post('support', '/users/search', { phone: '98123 00001' })
          .set('X-Access-Reason', reason('Support ticket 1042'))
          .expect(200)
      ).body,
    );
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({ id: pro.userId, phone_masked: '+91 XXXXX X0001' });
    const rows = await h.db.sql<{ actor_id: string; reason: string; after: unknown }[]>`
      SELECT actor_id, reason, after FROM audit_log WHERE action = 'user.search_phone'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_id: staffIds.support,
      reason: 'Support ticket 1042',
      after: { result_count: 1, result_ids: [pro.userId] },
    });
    const all = await h.db.sql<{ t: string }[]>`SELECT row_to_json(a)::text AS t FROM audit_log a`;
    expect(all.map((r) => r.t).join()).not.toContain('9812300001');
  });

  it('refuses an invalid phone and a phone typed into the name field', async () => {
    const bad = ErrorEnvelope.parse(
      (
        await post('ops', '/users/search', { phone: '98765' })
          .set('X-Access-Reason', reason('Report'))
          .expect(400)
      ).body,
    );
    expect(bad.error.code).toBe('VALIDATION_FAILED');
    const number = ErrorEnvelope.parse(
      (await post('ops', '/users/search', { name: '98123 00001' }).expect(400)).body,
    );
    expect(JSON.stringify(number.error.details)).toContain('name_holds_number');
  });

  it('finds by name and business name without a reason, and by id including deleted accounts', async () => {
    const byName = AdminUserSearchResult.parse(
      (await post('ops', '/users/search', { name: 'verma' }).expect(200)).body,
    );
    expect(byName.data.map((u) => u.id)).toEqual([pro.userId]);
    const byBusiness = AdminUserSearchResult.parse(
      (await post('ops', '/users/search', { name: 'Interiors' }).expect(200)).body,
    );
    expect(byBusiness.data.map((u) => u.id)).toEqual([pro.userId]);
    const literal = AdminUserSearchResult.parse(
      (await post('ops', '/users/search', { name: '%%' }).expect(200)).body,
    );
    expect(literal.data).toEqual([]);
    const byId = AdminUserSearchResult.parse(
      (await post('ops', '/users/search', { user_id: deleted }).expect(200)).body,
    );
    expect(byId.data.map((u) => u.status)).toEqual(['deleted']);
  });

  it('refuses two kinds at once', async () => {
    await post('ops', '/users/search', { name: 'Verma', user_id: deleted }).expect(400);
  });
});

describe('GET /admin/users/{id} (ADM-25)', () => {
  it('needs an access reason and audits the read before returning it', async () => {
    const err = ErrorEnvelope.parse((await get('ops', `/users/${pro.userId}`).expect(400)).body);
    expect(err.error.code).toBe('VALIDATION_FAILED');
    const res = await get('ops', `/users/${pro.userId}`)
      .set('X-Access-Reason', reason('Report review'))
      .expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = AdminPersonRecord.parse(res.body);
    expect(body.scope).toBe('full');
    expect(body.account).toMatchObject({
      name: 'Anil Verma',
      phone_masked: '+91 XXXXX X0001',
      email_masked: 'c•••@example.com',
      status: 'active',
      suspended_by_you: false,
      roles: ['professional'],
    });
    expect(body.professional).toMatchObject({
      display_name: 'Anil Verma',
      verification_status: 'pending',
      copyright_strikes: 0,
      latest_case: { kind: 'initial', status: 'pending' },
    });
    expect(body.reports_against).toMatchObject({ total: 2, open: 2 });
    expect(body.reports_by.total).toBe(0);
    // 7.6: the Professional and Activity tabs read these (D-P14-59).
    expect(Array.isArray(body.projects)).toBe(true);
    for (const p of body.projects) expect(p.photos).toBeGreaterThanOrEqual(0);
    expect(body.activity.conversations_open).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(body)).not.toContain(CANARY_EMAIL);
    expect(JSON.stringify(body)).not.toContain('9812300001');
    const [audit] = await h.db.sql<{ after: unknown; reason: string }[]>`
      SELECT after, reason FROM audit_log WHERE action = 'user.read_private' AND entity_id = ${pro.userId}`;
    expect(audit).toEqual({ after: { scope: 'full' }, reason: 'Report review' });
  });

  it('gives Support the support scope: the case status only', async () => {
    const body = AdminPersonRecord.parse(
      (
        await get('support', `/users/${pro.userId}`)
          .set('X-Access-Reason', reason('Support ticket'))
          .expect(200)
      ).body,
    );
    expect(body.scope).toBe('support');
    expect(body.professional!.latest_case).toEqual({ status: 'pending' });
  });

  it('answers the same 404 for an unknown id, a pending_consent row and a bad id', async () => {
    const [pending] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM users WHERE status = 'pending_consent' LIMIT 1`;
    for (const id of [pending!.id, '00000000-0000-4000-8000-000000000000', 'not-a-uuid']) {
      const err = ErrorEnvelope.parse(
        (await get('ops', `/users/${id}`).set('X-Access-Reason', reason('x')).expect(404)).body,
      );
      expect(err.error.code).toBe('NOT_FOUND');
    }
  });
});

describe('POST /admin/users/{id}/reveal', () => {
  const reveal = (role: StaffRole, id: string, field: 'phone' | 'email') =>
    post(role, `/users/${id}/reveal`, { field }).set('X-Access-Reason', reason('Support ticket'));

  it('shows the value once, no-store, and audits only which field', async () => {
    const res = await reveal('support', pro.userId, 'phone').expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(AdminRevealResult.parse(res.body)).toEqual({ field: 'phone', value: CANARY_PHONE });
    const email = AdminRevealResult.parse(
      (await reveal('support', pro.userId, 'email').expect(200)).body,
    );
    expect(email.value).toBe(CANARY_EMAIL);
    const rows = await h.db.sql<{ action: string; after: unknown }[]>`
      SELECT action, after FROM audit_log WHERE action LIKE 'user.reveal_%' ORDER BY id`;
    expect(rows).toEqual([
      { action: 'user.reveal_phone', after: { field: 'phone' } },
      { action: 'user.reveal_email', after: { field: 'email' } },
    ]);
    const all = await h.db.sql<{ t: string }[]>`SELECT row_to_json(a)::text AS t FROM audit_log a`;
    expect(all.map((r) => r.t).join()).not.toMatch(/9812300001|canary\.person/);
  });

  it('answers 409 when there is nothing to show and 400 without a reason', async () => {
    const err = ErrorEnvelope.parse((await reveal('ops', homeowner, 'email').expect(409)).body);
    expect(err.error.code).toBe('INVALID_STATE');
    await post('ops', `/users/${homeowner}/reveal`, { field: 'phone' }).expect(400);
  });

  it('allows 30 reveals an hour per staff member (L-31)', async () => {
    for (let i = 0; i < 30; i += 1) await reveal('super_admin', homeowner, 'phone').expect(200);
    const err = ErrorEnvelope.parse(
      (await reveal('super_admin', homeowner, 'phone').expect(429)).body,
    );
    expect(err.error.code).toBe('RATE_LIMITED');
    await reveal('ops', homeowner, 'phone').expect(200);
  });
});
