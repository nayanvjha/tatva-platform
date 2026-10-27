import {
  AdminIdeaList,
  AdminReviewList,
  AdminStyle,
  AdminStyleList,
  ErrorEnvelope,
  FileRightsResult,
  FileTagRemoveResult,
  IdeaList,
  IdeasExclusionResult,
  RemovalRequest,
  RemovalRequestList,
  StyleList,
} from '@tatva/contracts';
import { REMOVAL_PURGE_JOB, removalPurgeJobId } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MEDIA_JOBS } from '../src/infra/infra.module';
import { CONV, conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession, type StaffRole } from './staff-session';

/**
 * MB-6 content operations (prompt 07 section 12) against the real database, Valkey and the
 * SeaweedFS stand-in: styles, Ideas exclusion, duplicate hints, the rights record, removal
 * requests, staff tag removal and board reports. One file per area in the prompt is folded into
 * one file with one describe block per area (D-MB6-07).
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const cookies: Partial<Record<StaffRole, string>> = {};
const server = () => k.server();
const errorOf = (body: unknown) => ErrorEnvelope.parse(body).error;

const admin = (role: StaffRole) => ({
  get: (path: string) =>
    request(server()).get(`/api/v1/admin${path}`).set('Cookie', cookies[role]!),
  write: (
    method: 'post' | 'patch' | 'delete',
    path: string,
    body: object = {},
    reason: string | null = 'MB-6 e2e reason for the audit log',
  ) => {
    const agent = request(server());
    const req = agent[method](`/api/v1/admin${path}`)
      .set('Cookie', cookies[role]!)
      .set('Origin', ADMIN_ORIGIN);
    if (reason !== null) req.set('X-Action-Reason', encodeURIComponent(reason));
    return req.send(body);
  },
});

const canvas = (enabled: boolean) =>
  h.db
    .sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = 'features.canvas'`;

async function fileOf(imageId: string): Promise<string> {
  const [row] = await h.db.sql<{ file_id: string }[]>`
    SELECT file_id FROM portfolio_images WHERE id = ${imageId}`;
  return row!.file_id;
}

async function feedIds(): Promise<string[]> {
  const res = await request(server()).get('/api/v1/ideas?limit=50').expect(200);
  return IdeaList.parse(res.body).data.map((i) => i.id);
}

let pro: { token: string; userId: string; proId: string };
let project: { id: string; images: { id: string }[] };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  k = conversationKit(h, '9855');
  cookies.super_admin = await staffSession(h, 'founder@tatva.test', 'super_admin');
  cookies.ops = await staffSession(h, 'ops@tatva.test', 'ops');
  cookies.support = await staffSession(h, 'support@tatva.test', 'support');
  await canvas(true);
  await h.db
    .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;
  pro = await k.verifiedPro('Meera Shah');
  project = await k.kit.published(pro.token, 3, 'Warm kitchen');
});

afterAll(async () => {
  await h?.close();
});

describe('styles administration (AC-1)', () => {
  let draft: AdminStyle;

  it('ops create a draft; support cannot; a reason is required', async () => {
    await admin('support')
      .write('post', '/taxonomy/styles', { slug: 'boho-test', name: 'Boho' })
      .expect(403);
    const missing = await admin('ops')
      .write('post', '/taxonomy/styles', { slug: 'boho-test', name: 'Boho' }, null)
      .expect(400);
    expect(errorOf(missing.body).code).toBe('VALIDATION_FAILED');
    const res = await admin('ops')
      .write('post', '/taxonomy/styles', {
        slug: 'boho-test',
        name: 'Boho',
        descriptor: 'Loose, layered, warm.',
      })
      .expect(201);
    draft = AdminStyle.parse(res.body);
    expect(draft).toMatchObject({ status: 'draft', projects_count: 0 });
    const dup = await admin('ops')
      .write('post', '/taxonomy/styles', { slug: 'boho-test', name: 'Boho again' })
      .expect(409);
    expect(errorOf(dup.body).code).toBe('ALREADY_EXISTS');
  });

  it('ops cannot publish; a super admin publishes, writing a taxonomy version', async () => {
    await admin('ops').write('post', `/taxonomy/styles/${draft.id}/publish`).expect(403);
    const before = await h.db.sql<
      { n: number }[]
    >`SELECT max(version)::int AS n FROM taxonomy_versions`;
    const res = await admin('super_admin')
      .write('post', `/taxonomy/styles/${draft.id}/publish`)
      .expect(200);
    const published = AdminStyle.parse(res.body);
    expect(published.status).toBe('active');
    expect(published.introduced_in).toBe(before[0]!.n + 1);
    const [version] = await h.db.sql<{ changelog: string }[]>`
      SELECT changelog FROM taxonomy_versions WHERE version = ${published.introduced_in}`;
    expect(version!.changelog).toContain('Boho');
    const pub = StyleList.parse(
      (await request(server()).get('/api/v1/taxonomy/styles').expect(200)).body,
    );
    expect(pub.data.map((s) => s.slug)).toContain('boho-test');
    const [audit] = await h.db.sql`
      SELECT reason FROM audit_log WHERE action = 'style.publish' AND entity_id = ${draft.id}`;
    expect(audit).toMatchObject({ reason: 'MB-6 e2e reason for the audit log' });
    // A second publish is an invalid state, not a second version.
    await admin('super_admin').write('post', `/taxonomy/styles/${draft.id}/publish`).expect(409);
  });

  it('retire needs a replacement while projects use the style, and moves them', async () => {
    const other = AdminStyle.parse(
      (
        await admin('ops')
          .write('post', '/taxonomy/styles', { slug: 'coastal-test', name: 'Coastal' })
          .expect(201)
      ).body,
    );
    await admin('super_admin').write('post', `/taxonomy/styles/${other.id}/publish`).expect(200);
    await k.kit.patch(pro.token, project.id, { style_ids: [draft.id] }).expect(200);
    const inUse = await admin('super_admin')
      .write('post', `/taxonomy/styles/${draft.id}/retire`, {}, 'Merging styles after review')
      .expect(409);
    expect(errorOf(inUse.body).code).toBe('STYLE_IN_USE');
    const short = await admin('super_admin')
      .write('post', `/taxonomy/styles/${draft.id}/retire`, { replacement_id: other.id }, 'short')
      .expect(400);
    // Retiring is a C2 (destructive) write: the reason needs at least 10 characters.
    expect(errorOf(short.body).code).toBe('REASON_REQUIRED');
    const retired = AdminStyle.parse(
      (
        await admin('super_admin')
          .write(
            'post',
            `/taxonomy/styles/${draft.id}/retire`,
            { replacement_id: other.id },
            'Merging styles after review',
          )
          .expect(200)
      ).body,
    );
    expect(retired).toMatchObject({ status: 'inactive', replacement_id: other.id });
    const rows = await h.db.sql<{ style_id: string }[]>`
      SELECT style_id FROM portfolio_project_styles WHERE project_id = ${project.id}`;
    expect(rows.map((r) => r.style_id)).toEqual([other.id]);
    const list = AdminStyleList.parse(
      (await admin('support').get('/taxonomy/styles').expect(200)).body,
    );
    expect(list.data.find((s) => s.id === other.id)?.projects_count).toBe(1);
  });
});

describe('Ideas exclusion (AC-2, AC-9)', () => {
  it('an excluded photo leaves every Ideas endpoint; the owner is told; the audit keeps the reason', async () => {
    const imageId = project.images[1]!.id;
    expect(await feedIds()).toContain(imageId);
    const res = await admin('ops').write(
      'post',
      `/portfolio-images/${imageId}/ideas-exclusion`,
      {},
      'Not an interior photo',
    );
    expect(res.status).toBe(200);
    expect(IdeasExclusionResult.parse(res.body)).toMatchObject({ excluded: true });
    expect(await feedIds()).not.toContain(imageId);
    await request(server()).get(`/api/v1/ideas/${imageId}`).expect(404);
    const search = await request(server())
      .post('/api/v1/ideas/search')
      .send({ q: 'warm kitchen' })
      .expect(200);
    expect((search.body as { data: { id: string }[] }).data.map((i) => i.id)).not.toContain(
      imageId,
    );
    const related = await request(server())
      .get(`/api/v1/ideas/${project.images[0]!.id}/related`)
      .expect(200);
    expect((related.body as { data: { id: string }[] }).data.map((i) => i.id)).not.toContain(
      imageId,
    );
    const [note] = await h.db.sql`
      SELECT event_code, title FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-71'`;
    expect(note).toMatchObject({ title: 'One of your photos is no longer shown in Ideas.' });
    const [audit] = await h.db.sql`
      SELECT reason FROM audit_log WHERE action = 'ideas.exclude' AND entity_id = ${imageId}`;
    expect(audit).toMatchObject({ reason: 'Not an interior photo' });
    // A repeat is idempotent: no second audit row.
    await admin('ops')
      .write('post', `/portfolio-images/${imageId}/ideas-exclusion`, {}, 'Not an interior photo')
      .expect(200);
    const audits = await h.db.sql`
      SELECT 1 FROM audit_log WHERE action = 'ideas.exclude' AND entity_id = ${imageId}`;
    expect(audits).toHaveLength(1);
    const excluded = AdminIdeaList.parse(
      (await admin('support').get('/ideas?state=excluded').expect(200)).body,
    );
    expect(excluded.data.map((r) => r.portfolio_image_id)).toEqual([imageId]);
    // Include puts it back in the published order.
    await admin('ops')
      .write('delete', `/portfolio-images/${imageId}/ideas-exclusion`, {}, 'Reviewed again')
      .expect(200);
    expect(await feedIds()).toContain(imageId);
  });

  it('support cannot exclude; an unknown photo is 404; the eligible list carries styles', async () => {
    await admin('support')
      .write('post', `/portfolio-images/${project.images[0]!.id}/ideas-exclusion`)
      .expect(403);
    await admin('ops')
      .write('post', `/portfolio-images/${randomUUID()}/ideas-exclusion`)
      .expect(404);
    const eligible = AdminIdeaList.parse((await admin('ops').get('/ideas').expect(200)).body);
    const row = eligible.data.find((r) => r.project_id === project.id);
    expect(row?.styles).toEqual(['Coastal']);
    expect(row?.professional_name).toBeTruthy();
  });
});

describe('duplicate hints in the review queue (AC-3)', () => {
  async function waiting(owner: string, sha: string, phash: bigint | null) {
    const [row] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                         moderation_status, exif_stripped, width, height, sha256, phash)
      VALUES (${owner}, 'cover', ${'k-' + randomUUID()}, 'image/jpeg', 100, 'clean', 'pending', true,
              800, 600, ${sha}, ${phash === null ? null : phash.toString()}::bigint)
      RETURNING id`;
    return row!.id;
  }

  it('flags near matches with their distance and exact matches across owners; leaves others alone', async () => {
    const other = await k.homeowner('Asha Verma', 'homeowner');
    const sha = (n: number) => n.toString(16).padStart(64, '0');
    const a = await waiting(pro.userId, sha(1), 0x0f0f0f0f0f0f0f0fn);
    const b = await waiting(pro.userId, sha(2), 0x0f0f0f0f0f0f0f0en); // one bit away
    const c = await waiting(other.userId, sha(1), null); // same bytes, another owner
    const d = await waiting(pro.userId, sha(3), 0x7070707070707070n); // a different room
    const list = AdminReviewList.parse((await admin('ops').get('/files/review').expect(200)).body);
    const hints = (id: string) => list.data.find((i) => i.file_id === id)?.duplicate_of ?? [];
    expect(hints(b)).toEqual(expect.arrayContaining([{ file_id: a, kind: 'near', distance: 1 }]));
    expect(hints(c)).toEqual(expect.arrayContaining([{ file_id: a, kind: 'exact', distance: 0 }]));
    expect(hints(d)).toEqual([]);
    const dupes = AdminReviewList.parse(
      (await admin('ops').get('/files/review?filter=duplicates').expect(200)).body,
    );
    expect(dupes.data.map((i) => i.file_id)).not.toContain(d);
    expect(dupes.data.map((i) => i.file_id)).toEqual(expect.arrayContaining([a, b, c]));
  });
});

describe('rights record (AC-4)', () => {
  async function licensed() {
    const [row] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                         moderation_status, exif_stripped, source_kind, rights)
      VALUES (${pro.userId}, 'portfolio', ${'k-' + randomUUID()}, 'image/jpeg', 100, 'clean',
              'pending', true, 'licensed', '{}'::jsonb)
      RETURNING id`;
    return row!.id;
  }
  const full = {
    licence_id: 'pixabay',
    source_url: 'https://pixabay.com/photos/living-room-1/',
    source_id: '1',
    author: 'Example',
    attribution_text: 'Image from Pixabay',
    pulled_at: '2026-10-27T00:00:00.000Z',
    review_due_at: '2027-10-27T00:00:00.000Z',
  };

  it('an incomplete licensed record holds the file; a complete one lets staff approve it', async () => {
    const id = await licensed();
    const held = FileRightsResult.parse(
      (
        await admin('ops')
          .write('patch', `/files/${id}/rights`, { rights: { licence_id: 'pixabay' } })
          .expect(200)
      ).body,
    );
    expect(held).toMatchObject({ complete: false, moderation_status: 'flagged' });
    expect(held.missing).toContain('author');
    const ok = FileRightsResult.parse(
      (await admin('ops').write('patch', `/files/${id}/rights`, { rights: full }).expect(200)).body,
    );
    expect(ok).toMatchObject({ complete: true, missing: [] });
    await admin('ops')
      .write('post', `/files/${id}/moderation`, { decision: 'approve' })
      .expect(200);
  });

  it('a user upload has no rights record; support cannot edit one', async () => {
    const userFile = await fileOf(project.images[0]!.id);
    await admin('ops').write('patch', `/files/${userFile}/rights`, { rights: full }).expect(409);
    await admin('support')
      .write('patch', `/files/${userFile}/rights`, { rights: full })
      .expect(403);
  });
});

describe('removal requests (AC-5)', () => {
  it('a government order is due three hours after receipt; a repeat is the same case', async () => {
    const fileId = await fileOf(project.images[2]!.id);
    const received = '2026-10-20T10:00:00.000Z';
    const res = await admin('ops')
      .write('post', '/removal-requests', {
        target_kind: 'file',
        target_id: fileId,
        kind: 'government_order',
        reference: 'GO-2026-1',
        received_at: received,
      })
      .expect(201);
    const req = RemovalRequest.parse(res.body);
    expect(req.due_at).toBe('2026-10-20T13:00:00.000Z');
    expect(req.overdue).toBe(true);
    const again = await admin('ops')
      .write('post', '/removal-requests', {
        target_kind: 'file',
        target_id: fileId,
        kind: 'government_order',
        reference: 'GO-2026-1',
        received_at: received,
      })
      .expect(409);
    expect(errorOf(again.body).code).toBe('REMOVAL_REQUEST_EXISTS');
    const overdue = RemovalRequestList.parse(
      (await admin('support').get('/removal-requests?status=overdue').expect(200)).body,
    );
    expect(overdue.data.map((r) => r.id)).toContain(req.id);
    expect(overdue.overdue_count).toBeGreaterThanOrEqual(1);

    // Resolving as removed: the file is removed, its fingerprints kept, the purge queued, the
    // owner told, and the photo leaves Ideas.
    await admin('ops').write('post', `/removal-requests/${req.id}/acknowledge`).expect(200);
    const done = RemovalRequest.parse(
      (
        await admin('ops')
          .write('post', `/removal-requests/${req.id}/resolve`, { resolution: 'removed' })
          .expect(200)
      ).body,
    );
    expect(done).toMatchObject({ status: 'resolved', resolution: 'removed', overdue: false });
    const [f] = await h.db.sql`SELECT moderation_status FROM files WHERE id = ${fileId}`;
    expect(f).toMatchObject({ moderation_status: 'removed' });
    const fps = await h.db
      .sql`SELECT sha256 FROM removed_fingerprints WHERE removal_request_id = ${req.id}`;
    expect(fps).toHaveLength(1);
    const media = h.app.get<Queue>(MEDIA_JOBS);
    const job = await media.getJob(removalPurgeJobId(req.id, fileId));
    expect(job?.name).toBe(REMOVAL_PURGE_JOB);
    const [note] = await h.db.sql`
      SELECT event_code FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-73'`;
    expect(note).toBeDefined();
    expect(await feedIds()).not.toContain(project.images[2]!.id);
    const [audit] = await h.db.sql<{ after: Record<string, unknown> }[]>`
      SELECT after FROM audit_log WHERE action = 'removal.resolve' AND entity_id = ${req.id}`;
    expect(audit!.after).toMatchObject({ reference: 'GO-2026-1', files_removed: 1 });
    // A resolved case cannot be resolved again.
    await admin('ops')
      .write('post', `/removal-requests/${req.id}/resolve`, { resolution: 'withdrawn' })
      .expect(409);
  });

  it('NCII is due in two hours; rights holders get two clocks; a rejection needs a note', async () => {
    const target = await fileOf(project.images[0]!.id);
    const received = '2026-10-20T22:30:00.000Z';
    const ncii = RemovalRequest.parse(
      (
        await admin('ops')
          .write('post', '/removal-requests', {
            target_kind: 'file',
            target_id: target,
            kind: 'ncii',
            received_at: received,
          })
          .expect(201)
      ).body,
    );
    expect(ncii.due_at).toBe('2026-10-21T00:30:00.000Z');
    const rights = RemovalRequest.parse(
      (
        await admin('ops')
          .write('post', '/removal-requests', {
            target_kind: 'file',
            target_id: target,
            kind: 'rights_holder',
            received_at: received,
          })
          .expect(201)
      ).body,
    );
    expect(rights.acknowledge_due_at).toBe('2026-10-21T22:30:00.000Z');
    expect(rights.due_at).toBe('2026-10-23T22:30:00.000Z');
    await admin('ops')
      .write('post', `/removal-requests/${rights.id}/resolve`, {
        resolution: 'rejected_with_reason',
      })
      .expect(400);
    await admin('ops')
      .write('post', `/removal-requests/${rights.id}/resolve`, {
        resolution: 'rejected_with_reason',
        note: 'The professional holds the client licence.',
      })
      .expect(200);
    await admin('ops')
      .write('post', '/removal-requests', {
        target_kind: 'board',
        target_id: randomUUID(),
        kind: 'other',
      })
      .expect(404);
    await admin('support')
      .write('post', '/removal-requests', { target_kind: 'file', target_id: target, kind: 'other' })
      .expect(403);
  });
});

describe('staff tag removal (AC-7)', () => {
  it('removes a professional tag with a reason, tells the owner, never removes a model suggestion', async () => {
    const fileId = await fileOf(project.images[0]!.id);
    const [tag] = await h.db.sql<{ id: string; name: string }[]>`
      SELECT id, name FROM tags WHERE kind = 'material' ORDER BY sort_order, name LIMIT 2`;
    const [second] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM tags WHERE kind = 'material' AND id <> ${tag!.id} ORDER BY sort_order, name LIMIT 1`;
    await h.db.sql`INSERT INTO file_tags (file_id, tag_id, source, created_by)
                   VALUES (${fileId}, ${tag!.id}, 'professional', ${pro.userId})`;
    await h.db.sql`INSERT INTO file_tags (file_id, tag_id, source, confidence)
                   VALUES (${fileId}, ${second!.id}, 'model_suggested', 0.9)`;
    const res = await admin('ops')
      .write('delete', `/file-tags/${fileId}/${tag!.id}`, {}, 'Wrong material on this photo')
      .expect(200);
    expect(FileTagRemoveResult.parse(res.body)).toMatchObject({ removed: true });
    const left = await h.db
      .sql`SELECT 1 FROM file_tags WHERE file_id = ${fileId} AND tag_id = ${tag!.id}`;
    expect(left).toHaveLength(0);
    const [note] = await h.db.sql<{ title: string }[]>`
      SELECT title FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-72'`;
    expect(note!.title).toBe(`A tag on your photo was removed: ${tag!.name}.`);
    expect(note!.title).not.toContain('Wrong material');
    const again = await admin('ops').write('delete', `/file-tags/${fileId}/${tag!.id}`).expect(404);
    expect(errorOf(again.body).code).toBe('TAG_NOT_FOUND');
    await admin('ops').write('delete', `/file-tags/${fileId}/${second!.id}`).expect(404);
  });
});

describe('board reports (AC-6, D-MB6-01)', () => {
  it("a board shared into the reporter's conversation can be reported; others get 404; no auto-hide", async () => {
    await h.db
      .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.boards'`;
    const ho = await k.homeowner('Priya Mehta', 'homeowner');
    const stranger = await k.homeowner('Ravi Kumar', 'homeowner');
    const created = await k.enquire(ho.token, pro.proId);
    const conversationId = created.conversation.id;
    await request(server())
      .post(`${CONV}/${conversationId}/messages`)
      .set(bearer(pro.token))
      .send({ body: 'Happy to help.', client_msg_id: randomUUID() })
      .expect(201);
    const board = await request(server())
      .post('/api/v1/boards')
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'For Meera' })
      .expect(201);
    await request(server())
      .post(`/api/v1/boards/${board.body.id}/shares`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'conversation', conversation_id: conversationId })
      .expect(201);
    const report = (token: string) =>
      request(server())
        .post('/api/v1/reports')
        .set(bearer(token))
        .set('Idempotency-Key', randomUUID())
        .send({ target_type: 'board', target_id: board.body.id, reason: 'inappropriate' });
    await report(stranger.token).expect(404);
    const self = await report(ho.token).expect(422);
    expect(errorOf(self.body).code).toBe('SELF_TARGET');
    await report(pro.token).expect(201);
    const [row] = await h.db.sql`
      SELECT severity, auto_hidden_at FROM reports WHERE target_type = 'board' AND target_id = ${board.body.id}`;
    expect(row).toMatchObject({ auto_hidden_at: null });
    const holds = await h.db.sql`
      SELECT 1 FROM moderation_actions WHERE target_id = ${board.body.id}`;
    expect(holds).toHaveLength(0);
  });
});
