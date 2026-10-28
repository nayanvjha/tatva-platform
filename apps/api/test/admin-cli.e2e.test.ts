import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ErrorEnvelope, MaintenanceSetting } from '@tatva/contracts';
import { ADMIN_CLI_COMMANDS } from '@tatva/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditQuery } from '../src/cli/audit';
import { checkReason, parseArgs } from '../src/cli/cli-common';
import { accountRestore, dataList, dataResolve } from '../src/cli/data';
import { settingsGet, settingsSet } from '../src/cli/settings';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Phase 7.5: the audited CLI for functions without screens (DS §20, P14-PLAN §8) and the
 * maintenance switch (C-5, 08 row 42). Each command: success, wrong role, missing reason,
 * invalid input and its audit row. The verification CLI keeps its own tests in
 * admin-verification.e2e.test.ts (P14.5-4).
 */
let h: Harness;
const server = () => h.app.getHttpServer();
const EMAIL = {
  ops: 'cli-ops@tatva.test',
  support: 'cli-support@tatva.test',
  super_admin: 'cli-super@tatva.test',
} as const;
type Who = keyof typeof EMAIL;
const cookies: Partial<Record<Who, string>> = {};
let newMember: ReturnType<typeof memberFactory>;

const C2 = 'Counsel advised a hold, ticket 42';
const errorOf = (body: unknown) => ErrorEnvelope.parse(body).error;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  for (const who of Object.keys(EMAIL) as Who[])
    cookies[who] = await staffSession(h, EMAIL[who], who);
  newMember = memberFactory(h, '97790');
});
afterAll(async () => {
  await h?.close();
});

/** A member in the grace period: what `POST /me/deletion-request` leaves behind. */
async function memberInGrace(name: string, graceDays = 30) {
  const m = await newMember(name, 'homeowner');
  const [row] = await h.db.sql<{ id: string }[]>`
    INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
    VALUES (${m.userId}, 'deletion', 'pending', now() - interval '2 days',
            now() - interval '2 days' + make_interval(days => ${graceDays}))
    RETURNING id`;
  await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${m.userId}`;
  return { ...m, requestId: row!.id };
}

const auditRows = (action: string, entityId?: string) =>
  h.db.sql<
    { actor_type: string; reason: string; before: unknown; after: Record<string, unknown> }[]
  >`
    SELECT actor_type, reason, before, after FROM audit_log
     WHERE action = ${action} AND (${entityId ?? null}::uuid IS NULL OR entity_id = ${entityId ?? null}::uuid)
     ORDER BY id`;

describe('CLI shape (T31)', () => {
  it('has a package script for every command in the core table', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    for (const c of ADMIN_CLI_COMMANDS)
      expect(pkg.scripts[c.script], c.script).toMatch(/^node dist\/cli\//);
  });

  it('parses flags with and without values', () => {
    expect(parseArgs(['--by', 'a@b.in', '--json', '--limit', '5'])).toEqual({
      by: 'a@b.in',
      json: 'true',
      limit: '5',
    });
  });

  it('applies the header reason levels: required, and C2 at least 10 characters', () => {
    expect(checkReason(undefined, 'R')).toMatchObject({ error: { code: 'REASON_REQUIRED' } });
    expect(checkReason('Copyright', 'C2')).toMatchObject({ error: { code: 'REASON_REQUIRED' } });
    expect(checkReason('Lost phone', 'C2')).toEqual({ reason: 'Lost phone' });
    expect(checkReason('x'.repeat(501), 'C1')).toMatchObject({
      error: { code: 'VALIDATION_FAILED' },
    });
  });
});

describe('data:list', () => {
  it('lists open requests by id, kind, status and age for Ops, never who asked', async () => {
    const m = await memberInGrace('Listed Member');
    const result = await dataList(h.db, { by: EMAIL.ops, kind: 'deletion', view: 'in_grace' });
    expect(result.ok).toBe(true);
    const lines = result.ok ? (result.lines ?? []) : [];
    const line = lines.find((l) => l.startsWith(m.requestId));
    expect(line).toMatch(/deletion {2}pending {2}2d {2}executes /);
    expect(lines.join('\n')).not.toContain(m.userId);
    const [audit] = (await auditRows('data_request.list')).slice(-1);
    expect(audit).toMatchObject({
      actor_type: 'staff',
      after: { view: 'in_grace', kind: 'deletion' },
    });
  });

  it('refuses Support, unknown staff and an unknown view', async () => {
    expect(await dataList(h.db, { by: EMAIL.support })).toMatchObject({
      ok: false,
      code: 'STAFF_ROLE_REQUIRED',
    });
    expect(await dataList(h.db, { by: 'nobody@tatva.test' })).toMatchObject({
      code: 'STAFF_ROLE_REQUIRED',
    });
    expect(await dataList(h.db, { by: EMAIL.ops, view: 'everything' })).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('data:resolve (08 §4.7.2)', () => {
  it('places a legal hold (Super admin only on a pending request, C2) and resumes it', async () => {
    const m = await memberInGrace('Held Member');
    const hold = { id: m.requestId, resolution: 'legal_hold', reason: C2 };
    expect(await dataResolve(h.db, { ...hold, by: EMAIL.ops })).toMatchObject({
      code: 'STAFF_ROLE_REQUIRED',
    });
    expect(
      await dataResolve(h.db, { ...hold, by: EMAIL.super_admin, reason: 'Counsel' }),
    ).toMatchObject({
      code: 'REASON_REQUIRED',
    });
    expect(await dataResolve(h.db, { ...hold, by: EMAIL.super_admin })).toMatchObject({ ok: true });
    const [held] = await h.db.sql<{ status: string; exception_note: string }[]>`
      SELECT status, exception_note FROM data_requests WHERE id = ${m.requestId}`;
    expect(held).toMatchObject({ status: 'exception', exception_note: C2 });
    const [audit] = await auditRows('data_request.exception_resolve', m.requestId);
    expect(audit).toMatchObject({
      reason: C2,
      before: { status: 'pending', exception_note: null },
      after: { status: 'exception', resolution: 'legal_hold', exception_note: '[redacted]' },
    });
    // The note is the reason column only; before and after never copy it.
    expect(JSON.stringify([audit!.before, audit!.after])).not.toContain('ticket 42');

    // Resuming a legal hold is Super admin only; Ops may resume a report-caused exception.
    const resume = { id: m.requestId, resolution: 'resume', reason: 'Counsel lifted the hold' };
    expect(await dataResolve(h.db, { ...resume, by: EMAIL.ops })).toMatchObject({
      code: 'STAFF_ROLE_REQUIRED',
    });
    expect(await dataResolve(h.db, { ...resume, by: EMAIL.super_admin })).toMatchObject({
      ok: true,
    });
    const [resumed] = await h.db.sql<{ status: string }[]>`
      SELECT status FROM data_requests WHERE id = ${m.requestId}`;
    expect(resumed!.status).toBe('pending');
    expect(await dataResolve(h.db, { ...resume, by: EMAIL.super_admin })).toMatchObject({
      code: 'INVALID_STATE',
    });
  });

  it('will not resume while a report naming the member is in review', async () => {
    const m = await memberInGrace('Reported Member');
    const reporter = await newMember('Reporter Member', 'homeowner');
    await h.db.sql`
      UPDATE data_requests SET status = 'exception', exception_note = 'Report in review'
       WHERE id = ${m.requestId}`;
    await h.db.sql`
      INSERT INTO reports (reporter_user_id, subject_user_id, target_type, target_id, reason, status)
      VALUES (${reporter.userId}, ${m.userId}, 'user', ${m.userId}, 'abuse', 'in_review')`;
    const result = await dataResolve(h.db, {
      by: EMAIL.ops,
      id: m.requestId,
      resolution: 'resume',
      reason: 'Report closed',
    });
    expect(result).toMatchObject({ code: 'INVALID_STATE' });
    expect(result.message).toContain('exception_cause_open');
  });

  it('cancels (Super admin): the account is restored, told in the app, one event', async () => {
    const m = await memberInGrace('Cancelled Member');
    const cancel = { id: m.requestId, resolution: 'cancelled', reason: 'System fault, ticket 7' };
    expect(await dataResolve(h.db, { ...cancel, by: EMAIL.ops })).toMatchObject({
      code: 'STAFF_ROLE_REQUIRED',
    });
    expect(await dataResolve(h.db, { ...cancel, by: EMAIL.super_admin })).toMatchObject({
      ok: true,
    });
    const [user] = await h.db.sql<
      { status: string }[]
    >`SELECT status FROM users WHERE id = ${m.userId}`;
    expect(user!.status).toBe('active');
    const ntf = await h.db.sql<{ event_code: string }[]>`
      SELECT event_code FROM notifications WHERE user_id = ${m.userId} AND event_code = 'NTF-38'`;
    expect(ntf).toHaveLength(1);
    const events = await h.db.sql<{ props: Record<string, unknown>; actor_type: string }[]>`
      SELECT props, actor_type FROM analytics_events
       WHERE name = 'data_request_resolved' AND entity_id = ${m.requestId}`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor_type: 'staff',
      props: { resolution: 'cancelled', resolved_by: 'staff', days_open: 2 },
    });
    expect(await auditRows('data_request.cancel', m.requestId)).toHaveLength(1);
  });

  it('refuses a manual completion before erasure, a bad resolution, and exports', async () => {
    const m = await memberInGrace('Manual Member');
    await h.db.sql`
      UPDATE data_requests SET status = 'exception', exception_note = 'Stuck' WHERE id = ${m.requestId}`;
    expect(
      await dataResolve(h.db, {
        by: EMAIL.super_admin,
        id: m.requestId,
        resolution: 'completed_manually',
        reason: 'Erased by hand, ticket 9',
      }),
    ).toMatchObject({ code: 'INVALID_STATE' });
    expect(
      await dataResolve(h.db, {
        by: EMAIL.ops,
        id: m.requestId,
        resolution: 'expedite',
        reason: 'x',
      }),
    ).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(
      await dataResolve(h.db, {
        by: EMAIL.ops,
        id: m.requestId,
        resolution: 'regenerated',
        reason: 'x',
      }),
    ).toMatchObject({ code: 'ACTION_NOT_APPLICABLE' });
    expect(
      await dataResolve(h.db, { by: EMAIL.ops, id: m.requestId, resolution: 'resume' }),
    ).toMatchObject({ code: 'REASON_REQUIRED' });
  });
});

describe('account:restore (MVP-D-119)', () => {
  it('lets Support restore inside the grace period, once', async () => {
    const m = await memberInGrace('Restored Member');
    const input = { by: EMAIL.support, user: m.userId, reason: 'Asked by phone' };
    expect(await accountRestore(h.db, { ...input, reason: '' })).toMatchObject({
      code: 'REASON_REQUIRED',
    });
    expect(await accountRestore(h.db, { ...input, by: 'nobody@tatva.test' })).toMatchObject({
      code: 'STAFF_ROLE_REQUIRED',
    });
    expect(await accountRestore(h.db, { ...input, user: 'not-an-id' })).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(await accountRestore(h.db, input)).toMatchObject({ ok: true });
    const [user] = await h.db.sql<
      { status: string }[]
    >`SELECT status FROM users WHERE id = ${m.userId}`;
    expect(user!.status).toBe('active');
    const [audit] = await auditRows('deletion.restored_by_staff', m.requestId);
    expect(audit).toMatchObject({
      actor_type: 'staff',
      reason: 'Asked by phone',
      after: { status: 'cancelled', user_status: 'active', days_into_grace: 2 },
    });
    expect(await accountRestore(h.db, input)).toMatchObject({ code: 'INVALID_STATE' });
    // The account works again (here the fixture kept its session; a real request revoked it).
    await request(server()).get('/api/v1/me').set(bearer(m.token)).expect(200);
  });

  it('refuses after the grace period ends or once J-10 has started', async () => {
    const late = await memberInGrace('Late Member', 1);
    expect(
      await accountRestore(h.db, { by: EMAIL.ops, user: late.userId, reason: 'Asked by phone' }),
    ).toMatchObject({ code: 'INVALID_STATE' });
    const running = await memberInGrace('Running Member');
    await h.db.sql`
      UPDATE data_requests SET status = 'processing', started_at = now() WHERE id = ${running.requestId}`;
    const result = await accountRestore(h.db, {
      by: EMAIL.ops,
      user: running.userId,
      reason: 'Asked by phone',
    });
    expect(result).toMatchObject({ code: 'INVALID_STATE' });
    expect(result.message).toContain('processing');
  });
});

describe('audit:query (12 §7.4)', () => {
  it('is Super admin only, needs a reason, filters, and audits itself', async () => {
    expect(await auditQuery(h.db, { by: EMAIL.ops, reason: 'Review' })).toMatchObject({
      code: 'STAFF_ROLE_REQUIRED',
    });
    expect(await auditQuery(h.db, { by: EMAIL.super_admin })).toMatchObject({
      code: 'REASON_REQUIRED',
    });
    expect(
      await auditQuery(h.db, { by: EMAIL.super_admin, reason: 'Review', limit: '501' }),
    ).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(
      await auditQuery(h.db, { by: EMAIL.super_admin, reason: 'Review', from: 'yesterday' }),
    ).toMatchObject({ code: 'VALIDATION_FAILED' });

    const result = await auditQuery(h.db, {
      by: EMAIL.super_admin,
      reason: 'Monthly review',
      action: 'data_request.*',
      limit: '3',
      json: 'true',
    });
    expect(result.ok).toBe(true);
    const lines = result.ok ? (result.lines ?? []) : [];
    expect(lines).toHaveLength(3);
    for (const line of lines) expect(JSON.parse(line).action).toMatch(/^data_request\./);
    expect(JSON.parse(result.message)).toEqual({ returned: 3 });
    const [own] = (await auditRows('audit.query')).slice(-1);
    expect(own).toMatchObject({
      reason: 'Monthly review',
      after: { action: 'data_request.*', limit: 3, returned: 3 },
    });
  });
});

describe('settings:get and settings:set', () => {
  it('reads for Ops and Super admin, with sensitive keys redacted', async () => {
    expect(await settingsGet(h.db, { by: EMAIL.support })).toMatchObject({
      code: 'STAFF_ROLE_REQUIRED',
    });
    const one = await settingsGet(h.db, { by: EMAIL.ops, key: 'moderation.sla_hours' });
    expect(one).toMatchObject({ ok: true, lines: ['moderation.sla_hours = 24'] });
    const all = await settingsGet(h.db, { by: EMAIL.ops });
    const lines = all.ok ? (all.lines ?? []) : [];
    expect(lines).toContain('legal.grievance_contact (read only) = "[redacted]"');
    expect(await settingsGet(h.db, { by: EMAIL.ops, key: 'no.such_key' })).toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('sets a value for Super admin only, checked against the schema, with before and after', async () => {
    const input = {
      by: EMAIL.super_admin,
      key: 'moderation.sla_hours',
      value: '12',
      reason: 'Tighter',
    };
    expect(await settingsSet(h.db, { ...input, by: EMAIL.ops })).toMatchObject({
      code: 'STAFF_ROLE_REQUIRED',
    });
    expect(await settingsSet(h.db, { ...input, key: 'auth.otp' })).toMatchObject({
      code: 'NOT_FOUND',
    });
    // AI settings keep their own audited route (MB-8).
    const ai = await settingsSet(h.db, { ...input, key: 'ai.kill_switch', value: 'true' });
    expect(ai).toMatchObject({ code: 'NOT_FOUND' });
    expect(ai.message).toContain('POST /admin/ai/settings');
    expect(await settingsSet(h.db, { ...input, reason: '' })).toMatchObject({
      code: 'REASON_REQUIRED',
    });
    expect(await settingsSet(h.db, { ...input, value: 'twelve' })).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    const invalid = await settingsSet(h.db, { ...input, value: '-3' });
    expect(invalid).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(invalid.message).toMatch(/^Invalid value for moderation\.sla_hours: value: /);

    expect(await settingsSet(h.db, input)).toMatchObject({ ok: true });
    const [row] = await h.db.sql<{ value: unknown; updated_by_staff_id: string }[]>`
      SELECT value, updated_by_staff_id FROM settings WHERE key = 'moderation.sla_hours'`;
    const [superRow] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM staff WHERE email = ${EMAIL.super_admin}`;
    expect(row).toEqual({ value: 12, updated_by_staff_id: superRow!.id });
    const [audit] = (await auditRows('settings.update')).slice(-1);
    expect(audit).toMatchObject({
      reason: 'Tighter',
      before: { key: 'moderation.sla_hours', value: 24 },
      after: { key: 'moderation.sla_hours', value: 12 },
    });
    await settingsSet(h.db, { ...input, value: '24', reason: 'Back to the seed' });
  });

  it('needs a C2 reason for limits, maintenance, the standard and the grace period', async () => {
    const result = await settingsSet(h.db, {
      by: EMAIL.super_admin,
      key: 'deletion.grace_days',
      value: '30',
      reason: 'Same',
    });
    expect(result).toMatchObject({ code: 'REASON_REQUIRED' });
  });
});

describe('GET and PUT /admin/settings/maintenance (C-5, MVP-D-106)', () => {
  const put = (who: Who, body: object, reason: string | null = encodeURIComponent(C2)) => {
    const r = request(server())
      .put('/api/v1/admin/settings/maintenance')
      .set('Cookie', cookies[who]!)
      .set('Origin', ADMIN_ORIGIN);
    if (reason !== null) r.set('X-Action-Reason', reason);
    return r.send(body);
  };
  const ON = {
    enabled: true,
    message_key: 'maintenance.planned',
    starts_at: null,
    ends_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  const OFF = { enabled: false, message_key: null, starts_at: null, ends_at: null };

  it('is Super admin only', async () => {
    for (const who of ['ops', 'support'] as const) {
      const get = await request(server())
        .get('/api/v1/admin/settings/maintenance')
        .set('Cookie', cookies[who]!);
      expect(get.status).toBe(403);
      expect((await put(who, OFF)).status).toBe(403);
    }
    const get = await request(server())
      .get('/api/v1/admin/settings/maintenance')
      .set('Cookie', cookies.super_admin!)
      .expect(200);
    expect(MaintenanceSetting.parse(get.body)).toEqual(OFF);
  });

  it('needs a C2 reason and a valid body', async () => {
    expect(errorOf((await put('super_admin', ON, null)).body).code).toBe('VALIDATION_FAILED');
    expect(errorOf((await put('super_admin', ON, 'Planned')).body).code).toBe('REASON_REQUIRED');
    expect(errorOf((await put('super_admin', { enabled: 'yes' })).body).code).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('turns A-23 on for the app while staff routes keep working, then off', async () => {
    const member = await newMember('Maintenance Member', 'homeowner');
    await request(server()).get('/api/v1/me').set(bearer(member.token)).expect(200);

    const on = await put('super_admin', ON).expect(200);
    expect(MaintenanceSetting.parse(on.body)).toEqual(ON);
    const blocked = await request(server()).get('/api/v1/me').set(bearer(member.token)).expect(503);
    expect(errorOf(blocked.body)).toMatchObject({
      code: 'MAINTENANCE',
      details: { ends_at: ON.ends_at },
    });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(500);
    await request(server()).get('/api/v1/app/status').expect(200);
    await request(server()).get('/api/v1/admin/dashboard').set('Cookie', cookies.ops!).expect(200);

    await put('super_admin', OFF).expect(200);
    await request(server()).get('/api/v1/me').set(bearer(member.token)).expect(200);
    const audits = (await auditRows('settings.update')).filter(
      (a) => (a.after as { key?: string }).key === 'maintenance',
    );
    expect(
      audits.slice(-2).map((a) => (a.after as { value: { enabled: boolean } }).value.enabled),
    ).toEqual([true, false]);
  });
});
