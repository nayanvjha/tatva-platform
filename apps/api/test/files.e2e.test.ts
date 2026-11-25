import { ErrorEnvelope, FileStatus, ProfessionalUpdateResult } from '@tatva/contracts';
import { keys, MEDIA_QUEUE, type Storage } from '@tatva/storage';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { JPEG, uploads } from './uploads';

let h: Harness;
let member: ReturnType<typeof memberFactory>;
let storage: Storage;
let presign: ReturnType<typeof uploads>['presign'];
let upload: ReturnType<typeof uploads>['upload'];
const server = () => h.app.getHttpServer();
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 3 });
  member = memberFactory(h, '98761');
  ({ storage, presign, upload } = uploads(h));
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  const keys = await h.valkey.keys('rl:*');
  if (keys.length) await h.valkey.del(...keys);
});

const createFile = (token: string, body: Record<string, unknown>) =>
  request(server()).post('/api/v1/files').set(bearer(token)).send(body);

describe('POST /files (08 §2.7)', () => {
  it('records a pending private file and signs an upload for exactly that key, type and size', async () => {
    const pro = await member('Asha Rao');
    const created = await presign(pro.token);
    expect(created.upload.fields.key).toBe(keys.incoming(created.file_id));
    const [row] = await h.db.sql`SELECT * FROM files WHERE id = ${created.file_id}`;
    expect(row).toMatchObject({
      purpose: 'cover',
      visibility: 'private',
      scan_status: 'pending',
      moderation_status: 'pending',
      exif_stripped: false,
      upload_completed_at: null,
    });

    // S3 itself refuses bytes that do not match the signed size or type.
    expect((await upload(created.upload, Buffer.concat([JPEG, Buffer.alloc(10)]))).ok).toBe(false);
    expect((await upload(created.upload, JPEG, { 'Content-Type': 'text/html' })).ok).toBe(false);
    expect((await upload(created.upload, JPEG, { key: 'incoming/other' })).ok).toBe(false);
    expect((await upload(created.upload, JPEG)).status).toBe(204);
  });

  it('applies the purpose, size and type rules before signing', async () => {
    const pro = await member('Ravi Das');
    const ho = await member('Neha Jain', 'homeowner');
    const base = { mime: 'image/jpeg', size_bytes: 10, sha256: 'a'.repeat(64) };
    expect(
      errorCode((await createFile(ho.token, { ...base, purpose: 'cover' }).expect(403)).body),
    ).toBe('FILE_PURPOSE_NOT_ALLOWED');
    await createFile(ho.token, { ...base, purpose: 'message' }).expect(201);
    expect(
      errorCode(
        (await createFile(pro.token, { ...base, purpose: 'data_export' }).expect(403)).body,
      ),
    ).toBe('FILE_PURPOSE_NOT_ALLOWED');
    await createFile(pro.token, { ...base, purpose: 'avatar' }).expect(400);
    await createFile(pro.token, { ...base, purpose: 'cover', file_name: 'me.jpg' }).expect(400);
    const big = await createFile(pro.token, {
      ...base,
      purpose: 'cover',
      size_bytes: 15_728_641,
    }).expect(413);
    expect(ErrorEnvelope.parse(big.body).error).toMatchObject({
      code: 'FILE_TOO_LARGE',
      details: { max_bytes: 15_728_640 },
    });
    for (const mime of [
      'image/gif',
      'image/svg+xml',
      'image/heic',
      'application/pdf',
      'text/html',
    ]) {
      expect(
        errorCode(
          (await createFile(pro.token, { ...base, purpose: 'cover', mime }).expect(400)).body,
        ),
      ).toBe('FILE_TYPE_NOT_ALLOWED');
    }
    const [msg] = await h.db.sql`
      SELECT moderation_status FROM files WHERE owner_user_id = ${ho.userId} AND purpose = 'message'`;
    expect(msg!.moderation_status).toBe('not_applicable');
  });
});

describe('POST /files/{id}/complete', () => {
  it('refuses before the bytes arrive, then queues J-12 once', async () => {
    const pro = await member('Kiran Shah');
    const created = await presign(pro.token);
    const missing = await request(server())
      .post(`/api/v1/files/${created.file_id}/complete`)
      .set(bearer(pro.token))
      .expect(409);
    expect(errorCode(missing.body)).toBe('UPLOAD_MISSING');

    expect((await upload(created.upload, JPEG)).status).toBe(204);
    const done = FileStatus.parse(
      (
        await request(server())
          .post(`/api/v1/files/${created.file_id}/complete`)
          .set(bearer(pro.token))
          .expect(202)
      ).body,
    );
    expect(done).toMatchObject({ scan_status: 'pending', ready: false, exif_stripped: false });
    await request(server())
      .post(`/api/v1/files/${created.file_id}/complete`)
      .set(bearer(pro.token))
      .expect(202);

    const queue = new Queue(MEDIA_QUEUE, { connection: { url: process.env.VALKEY_URL! } });
    const jobs = await queue.getJobs(['waiting', 'delayed', 'active']);
    expect(jobs.filter((j) => j.data.fileId === created.file_id)).toHaveLength(1);
    await queue.close();

    // Another member sees nothing.
    const other = await member('Other Person');
    await request(server())
      .get(`/api/v1/files/${created.file_id}/status`)
      .set(bearer(other.token))
      .expect(404);
  });
});

describe('GET /files/{id}', () => {
  it('serves only processed files, only to the owner, through a short signed link', async () => {
    const pro = await member('Mira Kapoor');
    const created = await presign(pro.token);
    await upload(created.upload, JPEG);
    await request(server())
      .post(`/api/v1/files/${created.file_id}/complete`)
      .set(bearer(pro.token))
      .expect(202);
    // Unprocessed: never served.
    await request(server())
      .get(`/api/v1/files/${created.file_id}`)
      .set(bearer(pro.token))
      .expect(404);

    // What J-12 leaves behind (the worker tests cover the processing itself).
    const display = keys.variant(created.file_id, 'display');
    await storage.write(display, JPEG, 'image/jpeg');
    await h.db.sql`UPDATE files SET scan_status = 'clean', exif_stripped = true,
      moderation_status = 'approved', variants = ${JSON.stringify({ display })}::jsonb
      WHERE id = ${created.file_id}`;

    const res = await request(server())
      .get(`/api/v1/files/${created.file_id}`)
      .set(bearer(pro.token))
      .expect(302);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const signed = new URL(res.headers.location as string);
    expect(Number(signed.searchParams.get('X-Amz-Expires'))).toBe(300);
    const fetched = await fetch(signed);
    expect(fetched.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await fetched.arrayBuffer()).equals(JPEG)).toBe(true);

    await request(server())
      .get(`/api/v1/files/${created.file_id}?variant=thumb`)
      .set(bearer(pro.token))
      .expect(404);
    const other = await member('Not Owner', 'homeowner');
    await request(server())
      .get(`/api/v1/files/${created.file_id}`)
      .set(bearer(other.token))
      .expect(404);
    await request(server()).get(`/api/v1/files/${created.file_id}`).expect(404);
    await request(server()).get('/api/v1/files/not-a-uuid').expect(404);
  });
});

describe('GET /files/{id}/link (LIVE-03)', () => {
  it('gives the owner the signed link as data, even while moderation is pending, and no one else', async () => {
    const owner = await member('Link Owner');
    const created = await presign(owner.token);
    // Unprocessed: no link.
    await request(server())
      .get(`/api/v1/files/${created.file_id}/link`)
      .set(bearer(owner.token))
      .expect(404);

    // Clean and processed, moderation still pending (a fresh room photo): the owner sees it.
    const display = keys.variant(created.file_id, 'display');
    await h.db.sql`UPDATE files SET scan_status = 'clean', exif_stripped = true,
      moderation_status = 'pending', variants = ${JSON.stringify({ display })}::jsonb
      WHERE id = ${created.file_id}`;

    const res = await request(server())
      .get(`/api/v1/files/${created.file_id}/link?variant=display`)
      .set(bearer(owner.token))
      .expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(Object.keys(res.body).sort()).toEqual(['expires_at', 'path', 'url']);
    const signed = new URL(res.body.url as string);
    expect(signed.pathname).toContain(display);
    expect(Number(signed.searchParams.get('X-Amz-Expires'))).toBe(300);
    const left = new Date(res.body.expires_at as string).getTime() - Date.now();
    expect(left).toBeGreaterThan(240_000);
    expect(left).toBeLessThanOrEqual(300_000);

    // The same picture on the API, signed: bytes with no session, refused when touched.
    await storage.write(display, JPEG, 'image/jpeg');
    const path = res.body.path as string;
    expect(path).toMatch(
      new RegExp(`^/files/${created.file_id}/content\\?variant=display&exp=\\d+&sig=[0-9a-f]{64}$`),
    );
    const bytes = await request(server()).get(`/api/v1${path}`).buffer(true).expect(200);
    expect(bytes.headers['content-type']).toBe('image/jpeg');
    expect(bytes.headers['cache-control']).toMatch(/^private, max-age=\d+$/);
    expect(Buffer.from(bytes.body as Buffer).equals(JPEG)).toBe(true);
    const sig = new URLSearchParams(path.split('?')[1]).get('sig')!;
    const exp = Number(new URLSearchParams(path.split('?')[1]).get('exp'));
    const flipped = `${sig.slice(0, -1)}${sig.endsWith('0') ? '1' : '0'}`;
    const base = `/api/v1/files/${created.file_id}/content`;
    await request(server()).get(`${base}?variant=display&exp=${exp}&sig=${flipped}`).expect(404);
    await request(server()).get(`${base}?variant=thumb&exp=${exp}&sig=${sig}`).expect(404);
    await request(server())
      .get(`${base}?variant=display&exp=${exp + 1}&sig=${sig}`)
      .expect(404);
    await request(server()).get(`${base}?variant=display&exp=1000&sig=${sig}`).expect(404);
    await request(server()).get(`${base}?variant=display`).expect(400);

    await request(server())
      .get(`/api/v1/files/${created.file_id}/link?variant=thumb`)
      .set(bearer(owner.token))
      .expect(404);
    const other = await member('Not Link Owner', 'homeowner');
    await request(server())
      .get(`/api/v1/files/${created.file_id}/link`)
      .set(bearer(other.token))
      .expect(404);
    const anon = await request(server()).get(`/api/v1/files/${created.file_id}/link`);
    expect(anon.status).toBe(401);
    await request(server())
      .get('/api/v1/files/not-a-uuid/link')
      .set(bearer(owner.token))
      .expect(404);
  });
});

describe('DELETE /files/{id}', () => {
  it('refuses a file in use as the cover, otherwise soft-deletes idempotently', async () => {
    const pro = await member('Tara Sen');
    const a = await presign(pro.token);
    const b = await presign(pro.token);
    const [cat] = await h.db.sql`SELECT id FROM categories WHERE slug = 'carpenters'`;
    await h.db
      .sql`INSERT INTO professionals (user_id, slug, display_name, primary_category_id, cover_file_id)
      VALUES (${pro.userId}, 'tara-sen', 'Tara Sen', ${cat!.id}, ${a.file_id})`;
    const inUse = await request(server())
      .delete(`/api/v1/files/${a.file_id}`)
      .set(bearer(pro.token))
      .expect(409);
    expect(errorCode(inUse.body)).toBe('FILE_IN_USE');
    await request(server()).delete(`/api/v1/files/${b.file_id}`).set(bearer(pro.token)).expect(204);
    await request(server()).delete(`/api/v1/files/${b.file_id}`).set(bearer(pro.token)).expect(204);
    await request(server())
      .get(`/api/v1/files/${b.file_id}/status`)
      .set(bearer(pro.token))
      .expect(404);
    const other = await member('Someone Else');
    await request(server())
      .delete(`/api/v1/files/${a.file_id}`)
      .set(bearer(other.token))
      .expect(404);
  });
});

describe('cover image (PATCH /professionals/me cover_file_id)', () => {
  /** Uploads, completes and marks the file as J-12 would leave it. */
  async function processedCover(token: string, moderation = 'approved') {
    const created = await presign(token);
    await upload(created.upload, JPEG);
    await request(server())
      .post(`/api/v1/files/${created.file_id}/complete`)
      .set(bearer(token))
      .expect(202);
    const display = keys.variant(created.file_id, 'display');
    await storage.write(display, JPEG, 'image/jpeg');
    await h.db.sql`UPDATE files SET scan_status = 'clean', exif_stripped = true,
      moderation_status = ${moderation}::moderation_status,
      variants = ${JSON.stringify({ display })}::jsonb WHERE id = ${created.file_id}`;
    return created.file_id;
  }
  const patch = (token: string, body: object) =>
    request(server()).patch('/api/v1/professionals/me').set(bearer(token)).send(body);

  it('accepts only an own, clean, approved cover file and shows it to the owner by signed link', async () => {
    const pro = await member('Ira Bose');
    const [cat] = await h.db.sql`SELECT id FROM categories WHERE slug = 'carpenters'`;
    await request(server())
      .post('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ primary_category_id: cat!.id })
      .expect(201);

    const pending = await presign(pro.token);
    const notReady = await patch(pro.token, { cover_file_id: pending.file_id }).expect(422);
    expect(errorCode(notReady.body)).toBe('FILE_NOT_READY');
    const held = await processedCover(pro.token, 'flagged');
    expect(errorCode((await patch(pro.token, { cover_file_id: held }).expect(422)).body)).toBe(
      'FILE_NOT_READY',
    );
    const someoneElse = await member('Other Pro');
    const theirs = await processedCover(someoneElse.token);
    expect(errorCode((await patch(pro.token, { cover_file_id: theirs }).expect(400)).body)).toBe(
      'VALIDATION_FAILED',
    );

    const first = await processedCover(pro.token);
    const saved = ProfessionalUpdateResult.parse(
      (await patch(pro.token, { cover_file_id: first }).expect(200)).body,
    ).professional;
    expect(saved.cover_file_id).toBe(first);
    const image = await fetch(saved.cover_image_url!);
    expect(image.status).toBe(200);
    expect(Buffer.from(await image.arrayBuffer()).equals(JPEG)).toBe(true);

    // Replacing the cover retires the old file; clearing it retires the new one.
    const second = await processedCover(pro.token);
    await patch(pro.token, { cover_file_id: second }).expect(200);
    const [old] = await h.db.sql`SELECT deleted_at FROM files WHERE id = ${first}`;
    expect(old!.deleted_at).not.toBeNull();
    const cleared = ProfessionalUpdateResult.parse(
      (await patch(pro.token, { cover_file_id: null }).expect(200)).body,
    ).professional;
    expect(cleared).toMatchObject({ cover_file_id: null, cover_image_url: null });
  });
});

describe('ai_input upload gate (ARD 03C, debt 11)', () => {
  const setting = (key: string, value: unknown) =>
    h.db
      .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

  it('allows a room photo with room_analysis off and room_redesign on; refuses with both off', async () => {
    const ho = await member('Lata Menon', 'homeowner');
    await setting('features.ai', { enabled: true });
    const photo = {
      purpose: 'ai_input',
      mime: 'image/jpeg',
      size_bytes: 1024,
      sha256: 'b'.repeat(64),
    };
    await setting('ai.capabilities', {
      room_analysis: false,
      design_brief: false,
      room_redesign: true,
      moodboard: false,
    });
    await createFile(ho.token, photo).expect(201);
    await setting('ai.capabilities', {
      room_analysis: false,
      design_brief: false,
      room_redesign: false,
      moodboard: false,
    });
    expect(errorCode((await createFile(ho.token, photo).expect(403)).body)).toBe(
      'FILE_PURPOSE_NOT_ALLOWED',
    );
    await setting('ai.capabilities', {
      room_analysis: true,
      design_brief: false,
      room_redesign: false,
      moodboard: false,
    });
    await createFile(ho.token, photo).expect(201);
  });
});
