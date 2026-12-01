import {
  AdminFileLink,
  AdminReviewList,
  ErrorEnvelope,
  ModerationDecisionResult,
} from '@tatva/contracts';
import { keys, type Storage } from '@tatva/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STORAGE } from '../src/infra/infra.module';
import { createHarness, type Harness } from './harness';
import { portfolioKit } from './portfolio';
import { staffSession, type StaffRole } from './staff-session';

let h: Harness;
let storage: Storage;
let owner: string;
let kit: ReturnType<typeof portfolioKit>;
const cookies: Partial<Record<StaffRole, string>> = {};
const server = () => h.app.getHttpServer();
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 9)]);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 2 });
  storage = h.app.get<Storage>(STORAGE);
  cookies.super_admin = await staffSession(h, 'founder@tatva.test', 'super_admin');
  cookies.ops = await staffSession(h, 'ops@tatva.test', 'ops');
  cookies.support = await staffSession(h, 'support@tatva.test', 'support');
  const [u] = await h.db.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES ('+919876500099', 'Pro Person', 'active', 'professional')
    RETURNING id`;
  owner = u!.id;
  kit = portfolioKit(h, '98761');
});
afterAll(async () => {
  await h?.close();
});

/** A processed file as J-12 leaves it. */
async function file(purpose: string, opts: { scan?: string; moderation?: string } = {}) {
  const moderation =
    opts.moderation ??
    (purpose === 'verification' || purpose === 'message' ? 'not_applicable' : 'approved');
  const [row] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, moderation_status, exif_stripped, width, height)
    VALUES (${owner}, ${purpose}::file_purpose, ${'k-' + Math.random()}, 'image/jpeg', ${JPEG.length},
            ${opts.scan ?? 'clean'}::scan_status, ${moderation}::moderation_status, ${opts.scan !== 'pending'}, 800, 600)
    RETURNING id`;
  const id = row!.id;
  const variants = { original: keys.variant(id, 'original'), display: keys.variant(id, 'display') };
  await storage.write(variants.original, JPEG, 'image/jpeg');
  await storage.write(variants.display, JPEG, 'image/jpeg');
  await h.db.sql`UPDATE files SET variants = ${JSON.stringify(variants)}::jsonb WHERE id = ${id}`;
  return id;
}

const read = (role: StaffRole, id: string, reason: string | null = 'Checking the held image') => {
  const req = request(server()).get(`/api/v1/admin/files/${id}`).set('Cookie', cookies[role]!);
  return reason === null ? req : req.set('X-Access-Reason', encodeURIComponent(reason));
};

describe('GET /admin/files/{id} (08 §4.4.3)', () => {
  it('gives an entitled staff member a 5-minute link and audits the read with the reason', async () => {
    const held = await file('portfolio', { moderation: 'flagged' });
    const link = AdminFileLink.parse((await read('support', held).expect(200)).body);
    expect(link).toMatchObject({ mime: 'image/jpeg', width: 800, height: 600 });
    expect(new URL(link.url).searchParams.get('X-Amz-Expires')).toBe('300');
    const fetched = await fetch(link.url);
    expect(Buffer.from(await fetched.arrayBuffer()).equals(JPEG)).toBe(true);
    const [audit] = await h.db.sql`
      SELECT actor_type, reason, after FROM audit_log WHERE action = 'file.read_private' AND entity_id = ${held}`;
    expect(audit).toMatchObject({
      actor_type: 'staff',
      reason: 'Checking the held image',
      after: { purpose: 'portfolio' },
    });
  });

  it('applies the role entitlement: support never sees documents; unentitled answers 404', async () => {
    const doc = await file('verification');
    const clean = await file('cover');
    await read('ops', doc).expect(200);
    await read('support', doc).expect(404);
    await read('ops', clean).expect(404);
    await read('super_admin', clean).expect(200);
  });

  it('needs a reason, refuses unfinished files and hides blocked or deleted ones', async () => {
    const held = await file('portfolio', { moderation: 'flagged' });
    const missing = await read('ops', held, null).expect(400);
    expect(ErrorEnvelope.parse(missing.body).error.details).toMatchObject({
      field: 'X-Access-Reason',
    });
    const pending = await file('verification', { scan: 'pending' });
    expect(ErrorEnvelope.parse((await read('ops', pending).expect(422)).body).error.code).toBe(
      'FILE_NOT_READY',
    );
    const blocked = await file('verification', { scan: 'blocked' });
    await read('super_admin', blocked).expect(404);
    await h.db.sql`UPDATE files SET deleted_at = now() WHERE id = ${held}`;
    await read('super_admin', held).expect(404);
    await request(server()).get(`/api/v1/admin/files/${held}`).expect(401);
  });
});

describe('image review queue (D-RW-04)', () => {
  const decide = (role: StaffRole, id: string, decision: string, reason = 'Checked the photo') =>
    request(server())
      .post(`/api/v1/admin/files/${id}/moderation`)
      .set('Cookie', cookies[role]!)
      .set('Origin', 'http://admin.localhost:3000')
      .set('X-Action-Reason', encodeURIComponent(reason))
      .send({ decision });

  it('lists waiting cover and portfolio images oldest first, never documents', async () => {
    const waiting = await file('cover', { moderation: 'pending' });
    const pro = await kit.professional('Queue Owner');
    const p = await kit.project(pro.token, { title: 'Kitchen in Sector 56' });
    const flagged = (await kit.photo(pro.token, p.id, 'flagged')).file_id;
    // Never attached (the app closed mid-flow): left out, J-15 purges it (D-P6-26).
    const orphan = await file('portfolio', { moderation: 'pending' });
    // Attached to a deleted project: left out too.
    const gone = await kit.project(pro.token, { title: 'Old bathroom' });
    const goneFile = (await kit.photo(pro.token, gone.id, 'pending')).file_id;
    await request(server())
      .delete(`/api/v1/professionals/me/portfolio-projects/${gone.id}`)
      .set('Authorization', `Bearer ${pro.token}`)
      .expect(204);
    await file('portfolio', { moderation: 'approved' });
    await file('verification');
    await file('portfolio', { moderation: 'pending', scan: 'pending' });
    const res = AdminReviewList.parse(
      (
        await request(server())
          .get('/api/v1/admin/files/review')
          .set('Cookie', cookies.support!)
          .expect(200)
      ).body,
    );
    const ids = res.data.map((i) => i.file_id);
    expect(ids).toContain(waiting);
    // W1.03: the queue's age is the oldest waiting item's arrival.
    expect(res.oldest_waiting_at).toBe(res.data[0]!.created_at);
    expect(ids).toContain(flagged);
    expect(ids.indexOf(waiting)).toBeLessThan(ids.indexOf(flagged));
    expect(res.data.every((i) => i.purpose !== ('verification' as string))).toBe(true);
    expect(ids).not.toContain(orphan);
    expect(ids).not.toContain(goneFile);
    expect(res.data.find((i) => i.file_id === waiting)).toMatchObject({
      moderation_status: 'pending',
      owner_user_id: owner,
      owner_name: 'Pro Person',
      project: null,
    });
    expect(res.data.find((i) => i.file_id === flagged)).toMatchObject({
      purpose: 'portfolio',
      owner_name: 'Queue Owner',
      project: { id: p.id, title: 'Kitchen in Sector 56', status: 'draft' },
    });
    expect(res.total).toBeGreaterThanOrEqual(2);
    // Support may look at a pending image (held), the same entitlement as flagged.
    await read('support', waiting).expect(200);
  });

  it('lets ops approve or remove, audits the decision and refuses a second decision', async () => {
    const a = await file('cover', { moderation: 'pending' });
    const b = await file('portfolio', { moderation: 'flagged' });
    expect(
      ModerationDecisionResult.parse((await decide('ops', a, 'approve').expect(200)).body),
    ).toEqual({ file_id: a, moderation_status: 'approved' });
    await decide('super_admin', b, 'remove').expect(200);
    const rows = await h.db.sql<{ id: string; moderation_status: string }[]>`
      SELECT id, moderation_status FROM files WHERE id IN (${a}, ${b})`;
    expect(Object.fromEntries(rows.map((r) => [r.id, r.moderation_status]))).toEqual({
      [a]: 'approved',
      [b]: 'removed',
    });
    const [audit] = await h.db.sql`
      SELECT actor_type, reason, before, after FROM audit_log
      WHERE action = 'file.moderation_decided' AND entity_id = ${a}`;
    expect(audit).toMatchObject({
      actor_type: 'staff',
      reason: 'Checked the photo',
      before: { moderation_status: 'pending' },
      after: { moderation_status: 'approved' },
    });
    const again = await decide('ops', a, 'remove').expect(409);
    expect(ErrorEnvelope.parse(again.body).error.code).toBe('INVALID_STATE');
  });

  it('refuses support, documents, bad input and a missing reason', async () => {
    const a = await file('cover', { moderation: 'pending' });
    await decide('support', a, 'approve').expect(403);
    await decide('ops', await file('verification'), 'approve').expect(404);
    await decide('ops', a, 'maybe').expect(400);
    await request(server())
      .post(`/api/v1/admin/files/${a}/moderation`)
      .set('Cookie', cookies.ops!)
      .set('Origin', 'http://admin.localhost:3000')
      .send({ decision: 'approve' })
      .expect(400);
    await request(server()).get('/api/v1/admin/files/review').expect(401);
  });
});

describe('staff decision on a portfolio photo (addendum B4)', () => {
  const decide = (id: string, decision: 'approve' | 'remove') =>
    request(server())
      .post(`/api/v1/admin/files/${id}/moderation`)
      .set('Cookie', cookies.ops!)
      .set('Origin', 'http://admin.localhost:3000')
      .set('X-Action-Reason', encodeURIComponent('Checked the photo'))
      .send({ decision })
      .expect(200);
  const ntf = (userId: string, code: string) =>
    h.db.sql`SELECT title, body, deep_link, dedupe_key, priority::text, entity_id FROM notifications
             WHERE user_id = ${userId} AND event_code = ${code}`;
  const projectRow = async (id: string) =>
    (
      await h.db.sql`SELECT status::text, cover_image_id FROM portfolio_projects WHERE id = ${id}`
    )[0]!;

  it('approve makes the photo ready, recomputes completeness and publishes nothing', async () => {
    const pro = await kit.professional('Approve Owner');
    const p = await kit.project(pro.token, { title: 'Pooja room', rights_confirmed: true });
    const photos = [];
    for (let i = 0; i < 3; i += 1) photos.push(await kit.photo(pro.token, p.id, 'pending'));
    expect((await kit.self(pro.token)).profile_missing_items).toContain('portfolio_images');
    for (const photo of photos.slice(0, 2)) await decide(photo.file_id, 'approve');
    expect((await kit.self(pro.token)).profile_missing_items).toContain('portfolio_images');
    await decide(photos[2]!.file_id, 'approve');
    expect((await kit.self(pro.token)).profile_missing_items).not.toContain('portfolio_images');
    const detail = await kit.detail(pro.token, p.id);
    expect(detail.status).toBe('draft');
    expect(detail.images.map((i) => i.file_state.stage)).toEqual(['ready', 'ready', 'ready']);
    expect(detail.publishable).toBe(true);
    expect(await ntf(pro.userId, 'NTF-33')).toHaveLength(0);
    expect(await ntf(pro.userId, 'NTF-14')).toHaveLength(0);
  });

  it('remove holds a published project left without a ready photo, moves the cover and sends one NTF-33', async () => {
    const pro = await kit.professional('Remove Owner');
    const p = await kit.published(pro.token, 1, 'Terrace garden');
    const coverImage = p.images[0]!;
    // Under the current route only a waiting photo can be decided; make the cover photo waiting
    // again so the shared hold branch is reached through the staff hook.
    await h.db.sql`UPDATE files SET moderation_status = 'pending' WHERE id = ${coverImage.file_id}`;
    const waiting = await kit.photo(pro.token, p.id, 'pending');
    await decide(coverImage.file_id, 'remove');

    expect(await projectRow(p.id)).toEqual({ status: 'held_for_review', cover_image_id: null });
    const [audit] = await h.db.sql`
      SELECT actor_type::text, before, after FROM audit_log
      WHERE action = 'portfolio.project_hold' AND entity_id = ${p.id}`;
    expect(audit).toMatchObject({
      actor_type: 'system',
      before: { status: 'published' },
      after: { status: 'held_for_review', file_id: coverImage.file_id },
    });
    const rows = await ntf(pro.userId, 'NTF-33');
    expect(rows).toEqual([
      {
        title: 'A photo you posted was hidden.',
        body: null,
        deep_link: `/pro/portfolio/${p.id}`,
        dedupe_key: `ntf33:file:${coverImage.file_id}`,
        priority: 'critical',
        entity_id: p.id,
      },
    ]);
    // The staff reason never reaches the member.
    expect(JSON.stringify(rows)).not.toContain('Checked the photo');
    const detail = await kit.detail(pro.token, p.id);
    expect(detail.images.find((i) => i.id === coverImage.id)!.file_state.stage).toBe('removed');
    expect(detail.images.find((i) => i.id === waiting.id)!.file_state.stage).toBe(
      'waiting_for_review',
    );
    expect((await kit.self(pro.token)).profile_missing_items).toContain('portfolio_images');
  });

  it('remove in a project with another ready photo keeps it published; a draft only withholds', async () => {
    const pro = await kit.professional('Keep Owner');
    const p = await kit.published(pro.token, 1, 'Study');
    const second = await kit.photo(pro.token, p.id, 'pending');
    await h.db
      .sql`UPDATE files SET moderation_status = 'pending' WHERE id = ${p.images[0]!.file_id}`;
    await decide(second.file_id, 'approve');
    await decide(p.images[0]!.file_id, 'remove');
    expect(await projectRow(p.id)).toEqual({ status: 'published', cover_image_id: second.id });

    const draft = await kit.project(pro.token, { title: 'Balcony' });
    const only = await kit.photo(pro.token, draft.id, 'pending');
    await decide(only.file_id, 'remove');
    expect((await projectRow(draft.id)).status).toBe('draft');
    const holds = await h.db.sql`
      SELECT 1 FROM audit_log WHERE action = 'portfolio.project_hold' AND entity_id IN (${p.id}, ${draft.id})`;
    expect(holds).toHaveLength(0);
    expect(await ntf(pro.userId, 'NTF-33')).toHaveLength(2);
    // A removed photo cannot be attached again.
    const again = await kit.attachRaw(pro.token, draft.id, { file_id: only.file_id }).expect(422);
    expect(ErrorEnvelope.parse(again.body).error).toMatchObject({
      code: 'FILE_NOT_READY',
      details: { rule: 'removed' },
    });
  });
});
