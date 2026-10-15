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
import { staffSession, type StaffRole } from './staff-session';

let h: Harness;
let storage: Storage;
let owner: string;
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
    const flagged = await file('portfolio', { moderation: 'flagged' });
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
    expect(ids).toContain(flagged);
    expect(ids.indexOf(waiting)).toBeLessThan(ids.indexOf(flagged));
    expect(res.data.every((i) => i.purpose !== ('verification' as string))).toBe(true);
    expect(res.data.find((i) => i.file_id === waiting)).toMatchObject({
      moderation_status: 'pending',
      owner_user_id: owner,
      owner_name: 'Pro Person',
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
