import { randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  MessageList,
  PortfolioProjectPublic,
  ProfessionalProfile,
  ReportCreated,
} from '@tatva/contracts';
import { copyrightPublishingSuspended } from '@tatva/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restoreHold } from '../src/cli/safety';
import { ReportsService } from '../src/modules/safety/reports.service';
import { createHarness, type Harness } from './harness';
import { CONV, conversationKit, errorOf } from './conversations';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * P10 phase 5.4: `POST /reports` and the three-reporter hold (08 §2.13; SAFETY-005, 006, 009, 011,
 * 012; E2E-29 at the API level; D-P10-08 to D-P10-12, D-P10-22, D-P10-25, D-P10-28 to D-P10-30).
 */

const REPORTS = '/api/v1/reports';
const NOW = '2026-08-12T05:00:00.000Z';

let h: Harness;
let k: ReturnType<typeof conversationKit>;
type Member = { token: string; userId: string };
let pro: Member & { proId: string; slug: string };
const homeowners: Member[] = [];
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
  h = await createHarness({ valkeyDb: 10 });
  k = conversationKit(h, '9885');
  await h.valkey.flushdb();
  const p = await k.kit.professional('Meera Shah');
  await h.db.sql`UPDATE professionals SET verification_status = 'verified', verified_at = ${NOW}
                 WHERE id = ${p.proId}`;
  const [row] = await h.db.sql<
    { slug: string }[]
  >`SELECT slug FROM professionals WHERE id = ${p.proId}`;
  pro = { ...p, slug: row!.slug };
  for (let i = 0; i < 4; i++) homeowners.push(await k.homeowner(NAMES.shift()!, 'homeowner'));
});

afterAll(async () => {
  await h?.close();
});

const s = () => request(k.server());
const report = (token: string, body: object, key: string = randomUUID()) =>
  s().post(REPORTS).set(bearer(token)).set('Idempotency-Key', key).send(body);
const created = (res: request.Response) => ReportCreated.parse(res.body).report_id;
const bodyOf = (res: request.Response) => {
  const { error } = ErrorEnvelope.parse(res.body);
  return { code: error.code, message: error.message, details: error.details ?? null };
};

async function publishedProject(title: string, photos = 1) {
  await h.valkey.flushdb();
  const project = await k.kit.published(pro.token, photos, title);
  const images = await h.db.sql<{ id: string; file_id: string }[]>`
    SELECT id, file_id FROM portfolio_images WHERE project_id = ${project.id} ORDER BY sort_order`;
  return { id: project.id, images };
}

describe('POST /reports (SAFETY-005)', () => {
  it('files a report once per reporter and target, with idempotent replays (E2E-29, SEC-15)', async () => {
    const project = await publishedProject('Kitchen in oak');
    const [a] = homeowners;
    const key = randomUUID();
    const body = { target_type: 'portfolio_project', target_id: project.id, reason: 'spam' };
    const first = await report(a!.token, body, key).expect(201);
    const id = created(first);
    const replay = await report(a!.token, body, key).expect(201);
    expect(created(replay)).toBe(id);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(
      errorOf((await report(a!.token, { ...body, reason: 'fake' }, key).expect(422)).body).code,
    ).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(
      errorOf((await s().post(REPORTS).set(bearer(a!.token)).send(body).expect(400)).body).code,
    ).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const again = await report(a!.token, { ...body, reason: 'abuse' }).expect(409);
    expect(errorOf(again.body)).toMatchObject({
      code: 'REPORT_EXISTS',
      details: { report_id: id },
    });
    const [row] = await h.db.sql<{ severity: string; status: string; note: string | null }[]>`
      SELECT severity, status, note FROM reports WHERE id = ${id}`;
    expect(row).toEqual({ severity: 'normal', status: 'open', note: null });
  });

  it('reports the other person of a conversation by conversation_id (D-P10-55)', async () => {
    const ho = await k.homeowner(NAMES.shift()!, 'homeowner');
    const conv = await k.enquire(ho.token, pro.proId);
    const id = created(
      await report(pro.token, {
        target_type: 'user',
        conversation_id: conv.conversation.id,
        reason: 'spam',
      }).expect(201),
    );
    const [row] = await h.db.sql<{ target_id: string; subject_user_id: string }[]>`
      SELECT target_id, subject_user_id FROM reports WHERE id = ${id}`;
    expect(row).toEqual({ target_id: ho.userId, subject_user_id: ho.userId });
    const again = await report(pro.token, {
      target_type: 'user',
      conversation_id: conv.conversation.id,
      reason: 'fake',
    }).expect(409);
    expect(errorOf(again.body)).toMatchObject({
      code: 'REPORT_EXISTS',
      details: { report_id: id },
    });
    await report(homeowners[0]!.token, {
      target_type: 'user',
      conversation_id: conv.conversation.id,
      reason: 'spam',
    }).expect(404);
  });

  it('sets severity from the reason (SRS rule 19, D-P10-08)', async () => {
    const project = await publishedProject('Severity study');
    const [, b] = homeowners;
    const id = created(
      await report(b!.token, {
        target_type: 'portfolio_project',
        target_id: project.id,
        reason: 'abuse',
      }).expect(201),
    );
    const [row] = await h.db.sql<
      { severity: string }[]
    >`SELECT severity FROM reports WHERE id = ${id}`;
    expect(row!.severity).toBe('high');
  });

  it('refuses bad bodies, unknown and invisible targets alike, own content and the limit', async () => {
    const [a, b] = homeowners;
    const stranger = await k.homeowner(NAMES.shift()!, 'homeowner');
    const bad = [
      { target_type: 'message', target_id: randomUUID(), reason: 'other' },
      {
        target_type: 'message',
        target_id: randomUUID(),
        reason: 'spam',
        context: { consultation_id: randomUUID() },
      },
      { target_type: 'idea', target_id: randomUUID(), reason: 'spam' },
      { target_type: 'message', professional_id: pro.proId, reason: 'spam' },
      { target_type: 'message', target_id: randomUUID(), reason: 'spam', note: 'x'.repeat(1001) },
    ];
    for (const body of bad) {
      expect(errorOf((await report(a!.token, body).expect(400)).body).code).toBe(
        'VALIDATION_FAILED',
      );
    }
    // MB-6 (D-MB6-01): a board is a target now; an unknown one answers 404 like any other.
    await report(a!.token, {
      target_type: 'board',
      target_id: randomUUID(),
      reason: 'spam',
    }).expect(404);
    // Unknown message, a message in someone else's conversation, a homeowner nobody shares a
    // conversation with: one 404 body (10 §3.6 rule 5).
    const conv = await k.enquire(b!.token, pro.proId);
    const unknown = await report(a!.token, {
      target_type: 'message',
      target_id: randomUUID(),
      reason: 'spam',
    }).expect(404);
    const otherThread = await report(a!.token, {
      target_type: 'message',
      target_id: conv.message.id,
      reason: 'spam',
    }).expect(404);
    const invisibleUser = await report(a!.token, {
      target_type: 'user',
      target_id: stranger.userId,
      reason: 'fake',
    }).expect(404);
    expect(bodyOf(otherThread)).toEqual(bodyOf(unknown));
    expect(bodyOf(invisibleUser)).toEqual(bodyOf(unknown));
    // Own content and oneself are 422 (D-P10-07).
    for (const body of [
      { target_type: 'message', target_id: conv.message.id, reason: 'spam' },
      { target_type: 'user', target_id: b!.userId, reason: 'spam' },
    ]) {
      expect(errorOf((await report(b!.token, body).expect(422)).body).code).toBe('SELF_TARGET');
    }
    const own = await publishedProject('Own work');
    expect(
      errorOf(
        (
          await report(pro.token, {
            target_type: 'portfolio_project',
            target_id: own.id,
            reason: 'copyright',
          }).expect(422)
        ).body,
      ).code,
    ).toBe('SELF_TARGET');

    // L-24 from limits.safety, with Retry-After.
    await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{reports_per_day}', '1')
                   WHERE key = 'limits.safety'`;
    h.settings.invalidate();
    try {
      await report(stranger.token, {
        target_type: 'user',
        professional_id: pro.proId,
        reason: 'fake',
      }).expect(201);
      const limited = await report(stranger.token, {
        target_type: 'portfolio_project',
        target_id: own.id,
        reason: 'spam',
      }).expect(429);
      expect(errorOf(limited.body)).toMatchObject({ code: 'RATE_LIMITED', details: { limit: 1 } });
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{reports_per_day}', '10')
                     WHERE key = 'limits.safety'`;
      h.settings.invalidate();
    }
  });

  it('is for active members only (SRS rule 18) and never for staff', async () => {
    const project = await publishedProject('Access check');
    const body = { target_type: 'portfolio_project', target_id: project.id, reason: 'spam' };
    expect((await s().post(REPORTS).set('Idempotency-Key', randomUUID()).send(body)).status).toBe(
      401,
    );
    const suspended = await k.homeowner(NAMES.shift()!, 'homeowner');
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${suspended.userId}`;
    expect(errorOf((await report(suspended.token, body).expect(403)).body).code).toBe(
      'ACCOUNT_SUSPENDED',
    );
    const leaving = await k.homeowner(NAMES.shift()!, 'homeowner');
    await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${leaving.userId}`;
    expect(errorOf((await report(leaving.token, body).expect(403)).body).code).toBe(
      'DELETION_PENDING',
    );
    await h.valkey.flushdb();
    const cookie = await staffSession(h, 'p10-reports-ops@tatva.test', 'ops');
    const res = await s()
      .post(REPORTS)
      .set('Cookie', cookie)
      .set('Origin', ADMIN_ORIGIN)
      .set('Idempotency-Key', randomUUID())
      .send(body);
    expect(res.status).toBe(401);
  });
});

describe('three distinct reporters (SAFETY-006, SRS rule 20)', () => {
  it('holds a published project at the third reporter and tells the owner', async () => {
    const project = await publishedProject('Living room in cane');
    const body = (reason: string) => ({
      target_type: 'portfolio_project',
      target_id: project.id,
      reason,
    });
    const [a, b, c, d] = homeowners;
    await report(a!.token, body('spam')).expect(201);
    await report(b!.token, body('copyright')).expect(201);
    const view = (token: string) =>
      s().get(`/api/v1/portfolio-projects/${project.id}`).set(bearer(token));
    await view(d!.token).expect(200);
    const third = created(await report(c!.token, body('copyright')).expect(201));

    const [p] = await h.db.sql<{ status: string; moderation_hidden_at: Date | null }[]>`
      SELECT status, moderation_hidden_at FROM portfolio_projects WHERE id = ${project.id}`;
    expect(p).toEqual({ status: 'held_for_review', moderation_hidden_at: null });
    // The owner reads "Held for review", not "Removed by Tatva" (C-9, D-P10-10).
    expect((await k.kit.detail(pro.token, project.id)).status).toBe('held_for_review');
    const actions = await h.db.sql`
      SELECT source, staff_id, action, reason_code, report_id, subject_user_id FROM moderation_actions
       WHERE target_type = 'portfolio_project' AND target_id = ${project.id}`;
    expect(actions).toEqual([
      {
        source: 'automated',
        staff_id: null,
        action: 'hold',
        reason_code: 'copyright',
        report_id: third,
        subject_user_id: pro.userId,
      },
    ]);
    const reports = await h.db.sql<{ severity: string; auto: boolean }[]>`
      SELECT severity, auto_hidden_at IS NOT NULL AS auto FROM reports
       WHERE target_id = ${project.id} ORDER BY created_at`;
    expect(reports).toEqual(Array(3).fill({ severity: 'high', auto: true }));
    // Gone for everyone else; the owner is told without counts or names (D-P10-22).
    await view(d!.token).expect(404);
    const profile = ProfessionalProfile.parse(
      (await s().get(`/api/v1/professionals/${pro.slug}`).set(bearer(d!.token)).expect(200)).body,
    );
    expect(profile.projects.map((x) => x.id)).not.toContain(project.id);
    const notices = await h.db.sql<{ event_code: string; title: string; dedupe_key: string }[]>`
      SELECT event_code, title, dedupe_key FROM notifications
       WHERE user_id = ${pro.userId} AND entity_id = ${project.id}`;
    expect(notices).toEqual([
      {
        event_code: 'NTF-15',
        title: '"Living room in cane" is hidden while we review reports about it.',
        dedupe_key: expect.stringMatching(/^ntf15:/),
      },
    ]);
    const [audit] = await h.db.sql<{ actor_type: string; before: unknown }[]>`
      SELECT actor_type, before FROM audit_log
       WHERE action = 'moderation.auto_hide' AND entity_id = ${project.id}`;
    expect(audit).toEqual({ actor_type: 'system', before: { status: 'published' } });

    // A fourth reporter can still report it (they saw it), with no second hold.
    const fourth = created(await report(d!.token, body('spam')).expect(201));
    const [r4] = await h.db.sql<
      { severity: string }[]
    >`SELECT severity FROM reports WHERE id = ${fourth}`;
    expect(r4!.severity).toBe('high');
    const [count] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM moderation_actions WHERE target_id = ${project.id}`;
    expect(count!.n).toBe(1);
  });

  it('holds one photo and keeps the project published while another photo is ready', async () => {
    const project = await publishedProject('Two photo study', 2);
    const photo = project.images[0]!;
    for (const m of homeowners.slice(0, 3)) {
      await report(m.token, {
        target_type: 'portfolio_image',
        target_id: photo.id,
        reason: 'inappropriate',
      }).expect(201);
    }
    const [file] = await h.db.sql<{ moderation_status: string }[]>`
      SELECT moderation_status FROM files WHERE id = ${photo.file_id}`;
    expect(file!.moderation_status).toBe('flagged');
    const [p] = await h.db.sql<{ status: string }[]>`
      SELECT status FROM portfolio_projects WHERE id = ${project.id}`;
    expect(p!.status).toBe('published');
    const page = PortfolioProjectPublic.parse(
      (
        await s()
          .get(`/api/v1/portfolio-projects/${project.id}`)
          .set(bearer(homeowners[3]!.token))
          .expect(200)
      ).body,
    );
    expect(page.images.map((i) => i.id)).toEqual([project.images[1]!.id]);
    // The author sees the photo as held for review, never as removed (C-9, D-P10-11).
    const owner = await k.kit.detail(pro.token, project.id);
    expect(owner.images.find((i) => i.id === photo.id)?.file_state.stage).toBe('held');
    expect(owner.status).toBe('published');
    const [notice] = await h.db.sql<{ event_code: string; title: string; body: string }[]>`
      SELECT event_code, title, body FROM notifications
       WHERE user_id = ${pro.userId} AND event_code = 'NTF-33' AND entity_id = ${project.id}`;
    expect(notice).toEqual({
      event_code: 'NTF-33',
      title: 'Some of your content is being reviewed',
      body: `We've hidden a photo in "Two photo study" while our team reviews reports about it. You'll hear from us when the review is done.`,
    });
  });

  it('hides a message pending review: under review for both, reported by the reporter', async () => {
    const [a] = homeowners;
    const conv = await k.enquire(a!.token, pro.proId);
    const messageId = await k.insertMessage(
      conv.conversation.id,
      pro.userId,
      'Pay me outside Tatva.',
    );
    // In a two-person conversation only the counterpart can report a message (D-P10-46): two
    // more open reports stand in for the threshold.
    for (const m of homeowners.slice(1, 3)) {
      await h.db
        .sql`INSERT INTO reports (reporter_user_id, subject_user_id, target_type, target_id, reason)
                     VALUES (${m.userId}, ${pro.userId}, 'message', ${messageId}, 'abuse')`;
    }
    await report(a!.token, {
      target_type: 'message',
      target_id: messageId,
      reason: 'other',
      note: 'canary-note-asked-for-cash',
    }).expect(201);

    const read = async (token: string) =>
      MessageList.parse(
        (await s().get(`${CONV}/${conv.conversation.id}/messages`).set(bearer(token)).expect(200))
          .body,
      ).data.find((m) => m.id === messageId)!;
    expect(await read(a!.token)).toMatchObject({
      hidden: true,
      hidden_state: 'under_review',
      body: null,
      reported_by_me: true,
    });
    expect(await read(pro.token)).toMatchObject({
      hidden_state: 'under_review',
      reported_by_me: false,
    });
    const [notice] = await h.db.sql<
      { title: string; deep_link: string; actor_user_id: string | null }[]
    >`
      SELECT title, deep_link, actor_user_id FROM notifications
       WHERE user_id = ${pro.userId} AND event_code = 'NTF-33' AND entity_id = ${conv.conversation.id}`;
    expect(notice).toEqual({
      title: 'Some of your content is being reviewed',
      deep_link: `/messages/${conv.conversation.id}`,
      actor_user_id: null,
    });

    // The note never leaves the report row (SAFETY-012).
    const leaks = await h.db.sql`
      SELECT 'audit' AS t FROM audit_log WHERE concat(before::text, after::text) LIKE '%canary-note%'
      UNION ALL SELECT 'events' FROM analytics_events WHERE props::text LIKE '%canary-note%'
      UNION ALL SELECT 'notices' FROM notifications WHERE concat(title, body) LIKE '%canary-note%'`;
    expect(leaks).toEqual([]);
    const [event] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'report_created' AND user_id = ${a!.userId}
       ORDER BY occurred_at DESC LIMIT 1`;
    expect(Object.keys(event!.props).sort()).toEqual([
      'has_note',
      'reason',
      'report_id',
      'source_screen_id',
      'target_type',
    ]);
    expect(event!.props).toMatchObject({ target_type: 'message', reason: 'other', has_note: true });
  });

  it('never hides a person: three reporters only raise severity, and each sees their own report', async () => {
    const reporters = homeowners.slice(0, 3);
    for (const m of reporters) {
      await report(m.token, {
        target_type: 'user',
        professional_id: pro.proId,
        reason: 'fake',
      }).expect(201);
    }
    const rows = await h.db.sql<{ severity: string; auto: boolean }[]>`
      SELECT severity, auto_hidden_at IS NOT NULL AS auto FROM reports
       WHERE target_type = 'user' AND target_id = ${pro.userId} AND reporter_user_id IN ${h.db.sql(reporters.map((r) => r.userId))}`;
    expect(rows).toEqual(Array(3).fill({ severity: 'high', auto: false }));
    const [actions] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM moderation_actions WHERE target_id = ${pro.userId}`;
    expect(actions!.n).toBe(0);
    const viewer = (token: string) =>
      s().get(`/api/v1/professionals/${pro.slug}`).set(bearer(token)).expect(200);
    expect(
      ProfessionalProfile.parse((await viewer(reporters[0]!.token)).body).viewer!.reported_at,
    ).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(
      ProfessionalProfile.parse((await viewer(homeowners[3]!.token)).body).viewer!.reported_at,
    ).toBeNull();
  });
});

describe('staging clean-up and the copyright rule (D-P10-29, D-P10-30)', () => {
  it('restores a project held by reports, by an ops staff member with a reason', async () => {
    const project = await publishedProject('Restore me');
    for (const m of homeowners.slice(0, 3)) {
      await report(m.token, {
        target_type: 'portfolio_project',
        target_id: project.id,
        reason: 'spam',
      }).expect(201);
    }
    await h.valkey.flushdb();
    await staffSession(h, 'p10-restore-ops@tatva.test', 'ops');
    await staffSession(h, 'p10-restore-support@tatva.test', 'support');
    const [ops] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM staff WHERE email = 'p10-restore-ops@tatva.test'`;
    const input = {
      target: 'portfolio_project',
      id: project.id,
      reason: 'Test walk clean-up on staging',
    };
    expect(
      await restoreHold(h.db, { ...input, by: 'p10-restore-support@tatva.test' }),
    ).toMatchObject({
      ok: false,
      code: 'STAFF_ROLE_REQUIRED',
    });
    expect(
      await restoreHold(h.db, { ...input, id: randomUUID(), by: 'p10-restore-ops@tatva.test' }),
    ).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await restoreHold(h.db, { ...input, by: 'p10-restore-ops@tatva.test' })).toMatchObject({
      ok: true,
    });
    const [p] = await h.db.sql<
      { status: string }[]
    >`SELECT status FROM portfolio_projects WHERE id = ${project.id}`;
    expect(p!.status).toBe('published');
    const [restore] = await h.db.sql`
      SELECT source, staff_id, action, reason_code, note FROM moderation_actions
       WHERE target_id = ${project.id} AND action = 'restore'`;
    expect(restore).toEqual({
      source: 'staff',
      staff_id: ops!.id,
      action: 'restore',
      reason_code: 'no_violation',
      note: 'Test walk clean-up on staging',
    });
    // The reports stay open for P14.
    const [open] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM reports WHERE target_id = ${project.id} AND status = 'open'`;
    expect(open!.n).toBe(3);
    expect(await restoreHold(h.db, { ...input, by: 'p10-restore-ops@tatva.test' })).toMatchObject({
      ok: false,
      code: 'INVALID_STATE',
    });
  });

  it('counts upheld copyright hides, not restored ones (SAFETY-011)', async () => {
    const [ops] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM staff WHERE email = 'p10-restore-ops@tatva.test'`;
    const hide = (target: string) => h.db.sql`
      INSERT INTO moderation_actions (source, staff_id, subject_user_id, target_type, target_id, action, reason_code, note, created_at)
      VALUES ('staff', ${ops!.id}, ${pro.userId}, 'portfolio_project', ${target}, 'hide', 'copyright', 'Not their work', now() - interval '1 hour')`;
    const first = randomUUID();
    const second = randomUUID();
    await hide(first);
    await hide(second);
    await h.db.sql`
      INSERT INTO moderation_actions (source, staff_id, subject_user_id, target_type, target_id, action, reason_code, note)
      VALUES ('staff', ${ops!.id}, ${pro.userId}, 'portfolio_project', ${second}, 'restore', 'no_violation', 'Licence shown')`;
    const hides = await h.app.get(ReportsService).copyrightHides(pro.userId);
    expect(hides).toEqual([{ restored: false }, { restored: true }]);
    expect(copyrightPublishingSuspended(hides, 2)).toBe(false);
    await hide(randomUUID());
    expect(
      copyrightPublishingSuspended(await h.app.get(ReportsService).copyrightHides(pro.userId), 2),
    ).toBe(true);
  });
});
