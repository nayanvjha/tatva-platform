import { randomUUID } from 'node:crypto';
import {
  AdminReportCase,
  ReportCreated,
  StudioDesignDetail,
  StudioFeedList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';
import { API, trackCKit, type LibraryMade } from './track-c-kit';

/**
 * Track C Part 15 (TC-15, trust and organisation fixes; D-EV-01 to D-EV-07, decision log D-TC-122
 * onward) against the real database and Valkey. TC15.1: Report on both ST-02 kinds reaches the one
 * safety queue (an idea design as its photo, a library design as `library_design` with no subject),
 * Block on the professional behind an idea design hides it from the blocker, and staff can decide a
 * library design report.
 */

let h: Harness;
let kit: ReturnType<typeof trackCKit>;
type Member = { token: string; userId: string };
let pro: Member & { proId: string };
let asha: Member;
let neha: Member;
let ravi: Member;
let photo: string;
let ideaDesign: string;
let lib: LibraryMade;
let opsCookie: string;

const server = () => h.app.getHttpServer();
const report = (m: Member, body: object) =>
  request(server())
    .post(`${API}/reports`)
    .set(bearer(m.token))
    .set('Idempotency-Key', randomUUID())
    .send({ source_screen_id: 'ST-02', ...body });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  kit = trackCKit(h, '9815');
  await kit.open();
  pro = await kit.verifiedPro('Trust Pro');
  const project = await kit.kit.published(pro.token, 2, 'Trust courtyard');
  photo = project.images[0]!.id;
  ideaDesign = await kit.ideaDesign(photo, 'A trusted courtyard room');
  lib = await kit.libraryDesign({
    title: 'Reported editorial room',
    category: 'living-rooms',
    ago: 2,
  });
  asha = await kit.homeowner('Asha Rao', 'homeowner');
  neha = await kit.homeowner('Neha Jain', 'homeowner');
  ravi = await kit.homeowner('Ravi Kumar', 'homeowner');
  opsCookie = await staffSession(h, 'ops-tc15@tatva.test', 'ops');
});

afterAll(async () => {
  await h?.close();
});

describe('TC15.1 Report and Block on ST-02 (D-EV-01)', () => {
  it('files a library design report with no subject, once per member, never for a guest', async () => {
    await request(server())
      .post(`${API}/reports`)
      .send({ target_type: 'library_design', target_id: lib.design, reason: 'copyright' })
      .expect(401);
    const res = await report(asha, {
      target_type: 'library_design',
      target_id: lib.design,
      reason: 'copyright',
    }).expect(201);
    const { report_id } = ReportCreated.parse(res.body);
    const [row] = await h.db.sql<
      { target_type: string; subject_user_id: string | null; severity: string }[]
    >`SELECT target_type::text, subject_user_id, severity::text FROM reports WHERE id = ${report_id}`;
    expect(row).toEqual({
      target_type: 'library_design',
      subject_user_id: null,
      severity: 'normal',
    });
    const again = await report(asha, {
      target_type: 'library_design',
      target_id: lib.design,
      reason: 'spam',
    }).expect(409);
    expect(errorOf(again.body).code).toBe('REPORT_EXISTS');
    // The server event carries the new target at schema version 2, and never the note.
    const [event] = await h.db.sql<{ schema_version: number; props: Record<string, unknown> }[]>`
      SELECT schema_version, props FROM analytics_events
       WHERE name = 'report_created' AND props ->> 'report_id' = ${report_id}`;
    expect(event).toMatchObject({
      schema_version: 2,
      props: { target_type: 'library_design', source_screen_id: 'ST-02', has_note: false },
    });
  });

  it('answers 404 for an unknown, an idea or an unlicensed library design id', async () => {
    for (const id of [randomUUID(), ideaDesign]) {
      const res = await report(neha, {
        target_type: 'library_design',
        target_id: id,
        reason: 'spam',
      }).expect(404);
      expect(errorOf(res.body).code).toBe('NOT_FOUND');
    }
    const hidden = await kit.libraryDesign({
      title: 'Display not allowed',
      category: 'living-rooms',
      ago: 3,
      allowedDisplay: false,
    });
    await report(neha, {
      target_type: 'library_design',
      target_id: hidden.design,
      reason: 'spam',
    }).expect(404);
  });

  it('never auto-holds a library design: three reporters raise severity, the design stays', async () => {
    await report(neha, {
      target_type: 'library_design',
      target_id: lib.design,
      reason: 'fake',
    }).expect(201);
    await report(ravi, {
      target_type: 'library_design',
      target_id: lib.design,
      reason: 'fake',
    }).expect(201);
    const rows = await h.db.sql<{ severity: string; auto_hidden_at: string | null }[]>`
      SELECT severity::text, auto_hidden_at FROM reports
       WHERE target_type = 'library_design' AND target_id = ${lib.design}`;
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.severity === 'high' && r.auto_hidden_at === null)).toBe(true);
    const held = await h.db.sql`
      SELECT 1 FROM moderation_actions WHERE target_id = ${lib.design}`;
    expect(held).toHaveLength(0);
    await kit.get(`${API}/studio/library-designs/${lib.design}`).expect(200);
  });

  it('reports an idea design as its photo, into the existing hold path', async () => {
    const res = await report(asha, {
      target_type: 'portfolio_image',
      target_id: photo,
      reason: 'inappropriate',
    }).expect(201);
    const [row] = await h.db.sql<{ subject_user_id: string }[]>`
      SELECT subject_user_id FROM reports WHERE id = ${ReportCreated.parse(res.body).report_id}`;
    expect(row!.subject_user_id).toBe(pro.userId);
  });

  it('blocks the professional behind an idea design: the design leaves that member only', async () => {
    StudioDesignDetail.parse(
      (await kit.get(`${API}/studio/designs/${ideaDesign}`, neha.token).expect(200)).body,
    );
    await request(server())
      .post(`${API}/blocks`)
      .set(bearer(neha.token))
      .set('Idempotency-Key', randomUUID())
      .send({ professional_id: pro.proId, source_screen_id: 'ST-02' })
      .expect(201);
    const gone = await kit.get(`${API}/studio/designs/${ideaDesign}`, neha.token).expect(404);
    expect(errorOf(gone.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
    const feed = StudioFeedList.parse(
      (await kit.get(`${API}/studio/feed?limit=50`, neha.token).expect(200)).body,
    );
    expect(feed.data.map((i) => i.design.id)).not.toContain(ideaDesign);
    // Everyone else still sees it.
    await kit.get(`${API}/studio/designs/${ideaDesign}`, asha.token).expect(200);
  });

  it('lets staff read and hide a library design report; the design then leaves the Studio', async () => {
    const [r] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM reports WHERE target_type = 'library_design' AND target_id = ${lib.design}
       ORDER BY created_at LIMIT 1`;
    const c = AdminReportCase.parse(
      (
        await request(server())
          .get(`${API}/admin/reports/${r!.id}`)
          .set('Cookie', opsCookie)
          .set('X-Access-Reason', encodeURIComponent('Report review'))
          .expect(200)
      ).body,
    );
    expect(c.target).toMatchObject({
      type: 'library_design',
      design_id: lib.design,
      asset_id: lib.asset,
      licence_id: lib.licence,
      file_id: lib.file,
    });
    expect(c.subject).toBeNull();
    expect(c.allowed_actions).toEqual(expect.arrayContaining(['dismiss', 'hide']));
    expect(c.allowed_actions).not.toContain('suspend');
    await request(server())
      .post(`${API}/admin/reports/${r!.id}/decision`)
      .set('Cookie', opsCookie)
      .set('Origin', ADMIN_ORIGIN)
      .set('X-Action-Reason', encodeURIComponent('Checked the report'))
      .send({ action: 'hide', reason_code: 'copyright', note: 'Source asked us to remove it' })
      .expect(200);
    const [f] = await h.db.sql<{ s: string }[]>`
      SELECT moderation_status::text AS s FROM files WHERE id = ${lib.file}`;
    expect(f!.s).toBe('removed');
    await kit.get(`${API}/studio/library-designs/${lib.design}`).expect(404);
  });
});
