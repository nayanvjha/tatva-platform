import { randomUUID } from 'node:crypto';
import {
  AdminHideResult,
  AdminReportCase,
  AdminReportDecisionResult,
  AdminReportList,
  AdminReportSummary,
  AdminRestoreResult,
  ErrorEnvelope,
  ReportCreated,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer, statusWithBody } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Phase 7.4: the reports queue, the report case and decisions, hide and restore outside a report,
 * and held images through Image review (08 §4.6.1 to §4.6.7; P14-PLAN §5 rows 20 to 25). A canary
 * report note and a canary message body may appear only in the case response.
 */
let h: Harness;
let cv: ReturnType<typeof conversationKit>;
const server = () => h.app.getHttpServer();
type Who = 'ops' | 'support' | 'super_admin';
const cookies: Partial<Record<Who, string>> = {};
const staffIds: Partial<Record<Who, string>> = {};
const CANARY_NOTE = 'canary-note-7f3a looks fake to me';
const CANARY_BODY = 'canary-body-91c2 call me on the side';
const errorOf = (body: unknown) => ErrorEnvelope.parse(body).error;

type Member = { token: string; userId: string };
let pro: Member & { proId: string };
let reporters: Member[];
let project1: string;
let project2: string;
let image2: string;
let reported: string;
let excerptFrom: string[];
const ids: { message: string; project: string; image: string; user: string } = {
  message: '',
  project: '',
  image: '',
  user: '',
};
let heldCover: string;

const C1 = encodeURIComponent('Checked the report');
const C2 = encodeURIComponent('Confirmed by three separate reports');
const ACCESS = encodeURIComponent('Report review');

const get = (who: Who, path: string, access: string | null = null) => {
  const r = request(server()).get(`/api/v1/admin${path}`).set('Cookie', cookies[who]!);
  return access ? r.set('X-Access-Reason', access) : r;
};
const write = (
  who: Who,
  method: 'post' | 'patch',
  path: string,
  body: object,
  reason: string | null = C1,
) => {
  const base = request(server());
  const r = (
    method === 'post' ? base.post(`/api/v1/admin${path}`) : base.patch(`/api/v1/admin${path}`)
  )
    .set('Cookie', cookies[who]!)
    .set('Origin', ADMIN_ORIGIN);
  if (reason !== null) r.set('X-Action-Reason', reason);
  return r.send(body);
};
const decide = (who: Who, reportId: string, body: object, reason: string | null = C1) =>
  write(who, 'post', `/reports/${reportId}/decision`, body, reason);

async function fileReport(m: Member, body: object): Promise<string> {
  const res = await request(server())
    .post('/api/v1/reports')
    .set(bearer(m.token))
    .set('Idempotency-Key', randomUUID())
    .send(body)
    .expect(statusWithBody(201));
  return ReportCreated.parse(res.body).report_id;
}

const notices = (userId: string, code: string) =>
  h.db.sql<{ title: string; body: string | null }[]>`
    SELECT title, body FROM notifications WHERE user_id = ${userId} AND event_code = ${code}`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  cv = conversationKit(h, '9779');
  for (const role of ['super_admin', 'ops', 'support'] as const) {
    cookies[role] = await staffSession(h, `${role}@tatva.test`, role);
    const [s] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM staff WHERE email = ${`${role}@tatva.test`}`;
    staffIds[role] = s!.id;
  }
  const p = await cv.verifiedPro('Meera Joshi');
  pro = { token: p.token, userId: p.userId, proId: p.proId };
  project1 = (await cv.kit.published(pro.token, 1, 'Meera kitchen')).id;
  project2 = (await cv.kit.published(pro.token, 2, 'Meera bathroom')).id;
  const [img] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM portfolio_images WHERE project_id = ${project2} ORDER BY sort_order LIMIT 1`;
  image2 = img!.id;
  reporters = [];
  for (const name of ['Asha Menon', 'Ravi Kumar', 'Neha Gupta']) {
    reporters.push(await cv.homeowner(name, 'homeowner'));
  }
  // A conversation with five member messages either side of the reported one, and more beyond.
  const conv = await cv.enquire(reporters[0]!.token, pro.proId);
  const before: string[] = [];
  for (let i = 0; i < 7; i++) {
    before.push(
      await cv.insertMessage(
        conv.conversation.id,
        i % 2 ? reporters[0]!.userId : pro.userId,
        `Earlier ${i}`,
      ),
    );
  }
  reported = await cv.insertMessage(conv.conversation.id, pro.userId, CANARY_BODY);
  const after: string[] = [];
  for (let i = 0; i < 7; i++) {
    after.push(
      await cv.insertMessage(
        conv.conversation.id,
        i % 2 ? pro.userId : reporters[0]!.userId,
        `Later ${i}`,
      ),
    );
  }
  excerptFrom = [...before.slice(-5), reported, ...after.slice(0, 5)];
  // Messages inserted back to back can share a timestamp, and the excerpt breaks ties by id: give
  // them distinct, increasing times so the order is the insertion order.
  const ordered = [...before, reported, ...after];
  for (let i = 0; i < ordered.length; i++)
    await h.db
      .sql`UPDATE messages SET created_at = now() - interval '1 hour' + ${i} * interval '1 second'
                   WHERE id = ${ordered[i]!}`;

  ids.message = await fileReport(reporters[0]!, {
    target_type: 'message',
    target_id: reported,
    reason: 'abuse',
    note: CANARY_NOTE,
  });
  for (const r of reporters) {
    const id = await fileReport(r, {
      target_type: 'portfolio_project',
      target_id: project1,
      reason: 'copyright',
    });
    ids.project ||= id;
  }
  for (const r of reporters) {
    const id = await fileReport(r, {
      target_type: 'portfolio_image',
      target_id: image2,
      reason: 'inappropriate',
    });
    ids.image ||= id;
  }
  ids.user = await fileReport(reporters[1]!, {
    target_type: 'user',
    professional_id: pro.proId,
    reason: 'spam',
  });
  // A cover the scanner flagged: a held image with no report.
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                       moderation_status, exif_stripped, width, height, variants)
    VALUES (${pro.userId}, 'cover', 'k-held-cover', 'image/jpeg', 300, 'clean', 'flagged', true,
            800, 600, '{"display": "k-held-cover-display"}'::jsonb)
    RETURNING id`;
  heldCover = f!.id;
});
afterAll(async () => {
  await h?.close();
});

describe('GET /admin/reports (ADM-21)', () => {
  it('groups siblings, orders high severity first, and adds held images (Support reads too)', async () => {
    const list = AdminReportList.parse((await get('support', '/reports').expect(200)).body);
    const reportsOnly = list.data.filter((i) => i.kind === 'report');
    // Three reporters on the project and the photo show as one row each.
    expect(reportsOnly.map((i) => i.kind === 'report' && i.target_type).sort()).toEqual(
      ['message', 'portfolio_image', 'portfolio_project', 'user'].sort(),
    );
    const projectRow = reportsOnly.find(
      (i) => i.kind === 'report' && i.target_type === 'portfolio_project',
    )!;
    expect(projectRow).toMatchObject({
      severity: 'high',
      open_reports_on_target: 3,
      subject: { user_id: pro.userId, role: 'professional' },
    });
    expect(projectRow.kind === 'report' && projectRow.auto_hidden_at).not.toBeNull();
    const severities = list.data.map((i) => i.severity);
    expect(severities.indexOf('normal')).toBeGreaterThan(severities.lastIndexOf('high'));
    expect(list.data.some((i) => i.kind === 'held_image' && i.file_id === heldCover)).toBe(true);
    expect(list.counts).toMatchObject({ all: 5, reports: 4, held_images: 1, auto_hidden: 2 });
    expect(JSON.stringify(list)).not.toMatch(/canary|Meera|Asha/);
  });

  it('filters by tab and target, and pages with a cursor bound to the filters', async () => {
    const auto = AdminReportList.parse(
      (await get('ops', '/reports?filter=auto_hidden').expect(200)).body,
    );
    expect(auto.data.every((i) => i.kind === 'report' && i.auto_hidden_at !== null)).toBe(true);
    const held = AdminReportList.parse(
      (await get('ops', '/reports?filter=held_images').expect(200)).body,
    );
    expect(held.data.map((i) => i.kind)).toEqual(['held_image']);
    const msg = AdminReportList.parse(
      (await get('ops', '/reports?target_type=message').expect(200)).body,
    );
    expect(msg.data).toHaveLength(1);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = AdminReportList.parse(
        (
          await get(
            'ops',
            `/reports?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
          ).expect(200)
        ).body,
      );
      seen.push(...page.data.map((i) => (i.kind === 'report' ? i.id : i.file_id)));
      cursor = page.next_cursor;
      if (cursor) {
        // The same cursor under other filters is refused.
        await get(
          'ops',
          `/reports?limit=2&filter=reports&cursor=${encodeURIComponent(cursor)}`,
        ).expect(400);
      }
    } while (cursor);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });
});

describe('GET /admin/reports/{id} (ADM-26)', () => {
  it('shows the reported message with at most five either side, audited by ids only', async () => {
    await get('ops', `/reports/${ids.message}`).expect(400);
    const c = AdminReportCase.parse(
      (await get('ops', `/reports/${ids.message}`, ACCESS).expect(200)).body,
    );
    expect(c.report.note).toBe(CANARY_NOTE);
    expect(c.reporter).toEqual({ user_id: reporters[0]!.userId, role: 'homeowner' });
    if (c.target.type !== 'message') throw new Error('expected a message target');
    expect(c.target.excerpt.map((m) => m.id)).toEqual(excerptFrom);
    expect(c.target.excerpt.find((m) => m.is_reported)!.body).toBe(CANARY_BODY);
    expect(c.allowed_actions).toEqual(['dismiss', 'hide', 'warn', 'suspend']);
    // 7.7 (D-P14-67): the subject, named inside the audited case read only.
    expect(c.subject).toMatchObject({ status: 'active' });
    expect(c.subject!.user_id).not.toBe(reporters[0]!.userId);
    const [audit] = await h.db.sql<{ reason: string; after: { excerpt_message_ids: string[] } }[]>`
      SELECT reason, after FROM audit_log
       WHERE action = 'report.read_private' AND entity_id = ${ids.message}`;
    expect(audit!.reason).toBe('Report review');
    expect(audit!.after.excerpt_message_ids).toEqual(excerptFrom);
  });

  it('never offers Support a suspension or the dismiss that would restore an auto-hide', async () => {
    const c = AdminReportCase.parse(
      (await get('support', `/reports/${ids.project}`, ACCESS).expect(200)).body,
    );
    expect(c.target).toMatchObject({ type: 'portfolio_project', status: 'held_for_review' });
    expect(c.other_reports_on_target).toHaveLength(2);
    expect(c.allowed_actions).toEqual(['hide', 'warn']);
    await get('ops', `/reports/${randomUUID()}`, ACCESS).expect(404);
  });
});

describe('PATCH /admin/reports/{id}', () => {
  it('lets Support take and assign, but not re-rate', async () => {
    const taken = AdminReportSummary.parse(
      (
        await write('support', 'patch', `/reports/${ids.user}`, {
          status: 'in_review',
          assigned_staff_id: staffIds.support,
        }).expect(200)
      ).body,
    );
    expect(taken).toMatchObject({ status: 'in_review', assigned_staff: { id: staffIds.support } });
    const rerate = await write('support', 'patch', `/reports/${ids.user}`, {
      severity: 'high',
    }).expect(403);
    expect(errorOf(rerate.body).code).toBe('STAFF_ROLE_REQUIRED');
    await write('ops', 'patch', `/reports/${ids.user}`, { severity: 'low' }).expect(200);
    await write('ops', 'patch', `/reports/${ids.user}`, {
      assigned_staff_id: pro.userId,
    }).expect(400);
    const audits = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE entity_id = ${ids.user} ORDER BY created_at`;
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['report.assign', 'report.severity_change']),
    );
  });
});

describe('POST /admin/reports/{id}/decision', () => {
  it('refuses Support a suspension and a restoring dismiss, and a hide of a person', async () => {
    const s = await decide(
      'support',
      ids.user,
      { action: 'suspend', reason_code: 'spam', note: 'Spam', suspension_reason_code: 'spam' },
      C2,
    ).expect(403);
    expect(errorOf(s.body).code).toBe('STAFF_ROLE_REQUIRED');
    const d = await decide('support', ids.project, {
      action: 'dismiss',
      reason_code: 'no_violation',
      note: 'Looks fine',
    }).expect(403);
    expect(errorOf(d.body).code).toBe('STAFF_ROLE_REQUIRED');
    const hide = await decide('ops', ids.user, {
      action: 'hide',
      reason_code: 'spam',
      note: 'Spam',
    }).expect(422);
    expect(errorOf(hide.body).code).toBe('ACTION_NOT_APPLICABLE');
  });

  it('hides a project for every sibling report, telling each reporter once and the owner', async () => {
    const res = AdminReportDecisionResult.parse(
      (
        await decide('ops', ids.project, {
          action: 'hide',
          reason_code: 'copyright',
          note: 'Photos copied from a magazine',
        }).expect(statusWithBody(200))
      ).body,
    );
    expect(res.closed_report_ids).toHaveLength(3);
    expect(res.publishing_suspended).toBe(false);
    expect(res.report.status).toBe('actioned');
    const [p] = await h.db.sql<{ status: string; hidden: boolean }[]>`
      SELECT status::text AS status, moderation_hidden_at IS NOT NULL AS hidden
        FROM portfolio_projects WHERE id = ${project1}`;
    expect(p).toEqual({ status: 'hidden', hidden: true });
    for (const r of reporters) {
      const n = await notices(r.userId, 'NTF-32');
      expect(n.map((x) => x.title)).toEqual([
        'Thank you for your report. We reviewed it and took action.',
      ]);
    }
    const [owner] = await notices(pro.userId, 'NTF-15');
    expect(owner!.title).toBe(
      '"Meera kitchen" was hidden from your profile. Reason: a copyright complaint.',
    );
    const [event] = await h.db.sql<{ actor_type: string; forward_state: string; props: unknown }[]>`
      SELECT actor_type, forward_state, props FROM analytics_events WHERE name = 'report_decided'`;
    expect(event).toMatchObject({
      actor_type: 'staff',
      forward_state: 'never',
      props: { report_id: ids.project, action: 'hide', target_type: 'portfolio_project' },
    });
  });

  it('answers 409 with the standing decision on any sibling', async () => {
    const [sibling] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM reports WHERE target_id = ${project1} AND id <> ${ids.project} LIMIT 1`;
    const res = await decide('super_admin', sibling!.id, {
      action: 'dismiss',
      reason_code: 'no_violation',
      note: 'Again',
    }).expect(409);
    expect(errorOf(res.body)).toMatchObject({
      code: 'INVALID_STATE',
      details: { decision: { action: 'hide', decided_by: { id: staffIds.ops } } },
    });
  });

  it('lets Support warn the author of a message (NTF-34, NTF-32)', async () => {
    await decide('support', ids.message, {
      action: 'warn',
      reason_code: 'abuse',
      note: 'Rude message',
    }).expect(statusWithBody(200));
    const [warning] = await notices(pro.userId, 'NTF-34');
    expect(warning!.title).toBe(
      'We issued a warning on your account. Reason: reports of abusive behaviour from other members.',
    );
    expect(await notices(reporters[0]!.userId, 'NTF-32')).toHaveLength(2);
  });

  it('restores an auto-held photo when Ops dismisses its reports', async () => {
    const [before] = await h.db.sql<{ status: string }[]>`
      SELECT f.moderation_status::text AS status FROM portfolio_images pi
        JOIN files f ON f.id = pi.file_id WHERE pi.id = ${image2}`;
    expect(before!.status).toBe('flagged');
    const res = AdminReportDecisionResult.parse(
      (
        await decide(
          'ops',
          ids.image,
          { action: 'dismiss', reason_code: 'no_violation', note: 'Ordinary bathroom photo' },
          encodeURIComponent('ok'),
        ).expect(statusWithBody(200))
      ).body,
    );
    expect(res.report.status).toBe('dismissed');
    const [after] = await h.db.sql<{ status: string }[]>`
      SELECT f.moderation_status::text AS status FROM portfolio_images pi
        JOIN files f ON f.id = pi.file_id WHERE pi.id = ${image2}`;
    expect(after!.status).toBe('approved');
    const actions = await h.db.sql<{ action: string }[]>`
      SELECT action::text FROM moderation_actions
       WHERE target_id = ${image2} AND source = 'staff' ORDER BY created_at`;
    expect(actions.map((a) => a.action)).toEqual(['dismiss', 'restore']);
    expect(await notices(reporters[2]!.userId, 'NTF-32')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title:
            'Thank you for your report. We reviewed it and did not find a breach of our rules.',
        }),
      ]),
    );
  });
});

describe('POST /admin/moderation/hide and /restore', () => {
  it('refuses Support both ways', async () => {
    await write('support', 'post', '/moderation/hide', {
      target_type: 'portfolio_project',
      target_id: project2,
      reason_code: 'copyright',
      note: 'Copied',
    }).expect(403);
    await write('support', 'post', '/moderation/restore', {
      target_type: 'portfolio_project',
      target_id: project1,
      reason_code: 'no_violation',
      note: 'Licence shown',
    }).expect(403);
  });

  it('a second upheld copyright hide suspends publishing (SAFETY-011)', async () => {
    AdminHideResult.parse(
      (
        await write('ops', 'post', '/moderation/hide', {
          target_type: 'portfolio_project',
          target_id: project2,
          reason_code: 'copyright',
          note: 'Copied again',
        }).expect(statusWithBody(200))
      ).body,
    );
    const [p] = await h.db.sql<{ suspended: boolean }[]>`
      SELECT publishing_suspended_at IS NOT NULL AS suspended FROM professionals
       WHERE id = ${pro.proId}`;
    expect(p!.suspended).toBe(true);
    expect(await notices(pro.userId, 'NTF-54')).toHaveLength(1);
    const [hideAudit] = await h.db.sql<{ actor_type: string; reason: string | null }[]>`
      SELECT actor_type, reason FROM audit_log
       WHERE action = 'moderation.hide' AND entity_id = ${project2}`;
    expect(hideAudit).toMatchObject({ actor_type: 'staff', reason: expect.any(String) });
    const again = await write('ops', 'post', '/moderation/hide', {
      target_type: 'portfolio_project',
      target_id: project2,
      reason_code: 'copyright',
      note: 'Copied again',
    }).expect(409);
    expect(errorOf(again.body).code).toBe('INVALID_STATE');
  });

  it('restores a hidden project (hidden while publishing is paused) and refuses the never hidden', async () => {
    const res = AdminRestoreResult.parse(
      (
        await write('ops', 'post', '/moderation/restore', {
          target_type: 'portfolio_project',
          target_id: project1,
          reason_code: 'no_violation',
          note: 'Licence shown',
        }).expect(statusWithBody(200))
      ).body,
    );
    expect(res).toEqual({
      target_type: 'portfolio_project',
      target_id: project1,
      status: 'hidden',
    });
    const [p] = await h.db.sql<{ hidden: boolean }[]>`
      SELECT moderation_hidden_at IS NOT NULL AS hidden FROM portfolio_projects WHERE id = ${project1}`;
    expect(p!.hidden).toBe(false);
    const [restoreAudit] = await h.db.sql<{ actor_type: string; reason: string | null }[]>`
      SELECT actor_type, reason FROM audit_log
       WHERE action = 'moderation.restore' AND entity_id = ${project1}`;
    expect(restoreAudit).toMatchObject({ actor_type: 'staff', reason: expect.any(String) });
    const never = await write('ops', 'post', '/moderation/restore', {
      target_type: 'message',
      target_id: excerptFrom[0],
      reason_code: 'no_violation',
      note: 'Nothing to restore',
    }).expect(409);
    expect(errorOf(never.body).code).toBe('INVALID_STATE');
  });
});

describe('held images through Image review (D-P14-09)', () => {
  it('lets Support remove a held image but never approve one', async () => {
    const approve = await write(
      'support',
      'post',
      `/files/${heldCover}/moderation`,
      { decision: 'approve' },
      encodeURIComponent('Fine'),
    ).expect(403);
    expect(errorOf(approve.body).code).toBe('STAFF_ROLE_REQUIRED');
    await write('support', 'post', `/files/${heldCover}/moderation`, {
      decision: 'remove',
    }).expect(statusWithBody(200));
  });

  it("approving a held photo puts its held project back on the owner's profile", async () => {
    await h.db.sql`UPDATE professionals SET publishing_suspended_at = NULL WHERE id = ${pro.proId}`;
    const third = (await cv.kit.published(pro.token, 1, 'Meera study')).id;
    const [img] = await h.db.sql<{ file_id: string }[]>`
      SELECT file_id FROM portfolio_images WHERE project_id = ${third}`;
    await h.db.sql`UPDATE files SET moderation_status = 'flagged' WHERE id = ${img!.file_id}`;
    await h.db.sql`UPDATE portfolio_projects SET status = 'held_for_review' WHERE id = ${third}`;
    await write('ops', 'post', `/files/${img!.file_id}/moderation`, {
      decision: 'approve',
    }).expect(statusWithBody(200));
    const [p] = await h.db.sql<{ status: string }[]>`
      SELECT status::text AS status FROM portfolio_projects WHERE id = ${third}`;
    expect(p!.status).toBe('published');
  });
});

describe('suspend through a report decision', () => {
  it('writes the same suspension effects, with the report on the action and the event', async () => {
    const res = AdminReportDecisionResult.parse(
      (
        await decide(
          'ops',
          ids.user,
          {
            action: 'suspend',
            reason_code: 'spam',
            note: 'Spam across many enquiries',
            suspension_reason_code: 'spam',
          },
          C2,
        ).expect(statusWithBody(200))
      ).body,
    );
    const [u] = await h.db.sql<{ status: string }[]>`
      SELECT status::text AS status FROM users WHERE id = ${pro.userId}`;
    expect(u!.status).toBe('suspended');
    const [action] = await h.db.sql<{ id: string; report_id: string }[]>`
      SELECT id, report_id FROM moderation_actions
       WHERE subject_user_id = ${pro.userId} AND action = 'suspend'`;
    expect(action).toEqual({ id: res.moderation_action_id, report_id: ids.user });
    const audits = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE action IN ('user.suspend', 'report.decide')
         AND (entity_id = ${pro.userId} OR entity_id = ${ids.user})`;
    expect(audits.map((a) => a.action).sort()).toEqual(['report.decide', 'user.suspend']);
    const [event] = await h.db.sql<{ props: { is_from_report: boolean } }[]>`
      SELECT props FROM analytics_events WHERE name = 'user_suspended'`;
    expect(event!.props.is_from_report).toBe(true);
    expect(await notices(pro.userId, 'NTF-35')).toHaveLength(1);
  });
});

describe('privacy canaries', () => {
  it('the report note and the message body never leave the case response', async () => {
    for (const table of ['audit_log', 'analytics_events', 'notifications', 'moderation_actions']) {
      const rows = await h.db.sql<{ t: string }[]>`
        SELECT row_to_json(x)::text AS t FROM ${h.db.sql(table)} x`;
      for (const r of rows) {
        expect(r.t, table).not.toContain('canary-note-7f3a');
        expect(r.t, table).not.toContain('canary-body-91c2');
      }
    }
  });
});
