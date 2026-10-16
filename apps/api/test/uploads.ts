import { createHash } from 'node:crypto';
import { CreateFileResult } from '@tatva/contracts';
import { keys, type Storage } from '@tatva/storage';
import request from 'supertest';
import { STORAGE } from '../src/infra/infra.module';
import type { Harness } from './harness';
import { bearer } from './member';

/** A tiny real JPEG header is enough here: the API never decodes; the worker tests do. */
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2_000, 7)]);
export const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export type Moderation = 'pending' | 'approved' | 'flagged' | 'removed';

/**
 * Real presigned uploads to the SeaweedFS stand-in (what the app does), plus a helper that leaves
 * a file the way J-12 would. Shared by the files and portfolio suites.
 */
export function uploads(h: Harness) {
  const server = () => h.app.getHttpServer();
  const storage = h.app.get<Storage>(STORAGE);

  async function presign(token: string, bytes = JPEG, purpose = 'cover', mime = 'image/jpeg') {
    const res = await request(server())
      .post('/api/v1/files')
      .set(bearer(token))
      .send({ purpose, mime, size_bytes: bytes.length, sha256: sha(bytes) })
      .expect(201);
    return CreateFileResult.parse(res.body);
  }

  /** Multipart POST of the signed fields, then the file. */
  async function upload(
    target: CreateFileResult['upload'],
    bytes: Buffer,
    override: Record<string, string> = {},
  ) {
    const form = new FormData();
    for (const [k, v] of Object.entries({ ...target.fields, ...override })) form.append(k, v);
    form.append('file', new Blob([new Uint8Array(bytes)]));
    return fetch(target.url, { method: 'POST', body: form });
  }

  /** Presigned, uploaded and completed: J-12 has not run yet (stage `checking`). */
  async function uploaded(token: string, purpose = 'portfolio'): Promise<string> {
    const created = await presign(token, JPEG, purpose);
    const sent = await upload(created.upload, JPEG);
    if (sent.status !== 204) throw new Error(`upload failed: ${sent.status}`);
    await request(server())
      .post(`/api/v1/files/${created.file_id}/complete`)
      .set(bearer(token))
      .expect(202);
    return created.file_id;
  }

  /** What J-12 leaves behind: derivatives written, metadata removed, a moderation state. */
  async function processed(fileId: string, moderation: Moderation = 'approved'): Promise<void> {
    const variants = {
      original: keys.variant(fileId, 'original'),
      display: keys.variant(fileId, 'display'),
      thumb: keys.variant(fileId, 'thumb'),
    };
    for (const key of Object.values(variants)) await storage.write(key, JPEG, 'image/jpeg');
    await h.db.sql`UPDATE files SET scan_status = 'clean', exif_stripped = true,
      moderation_status = ${moderation}::moderation_status,
      variants = ${JSON.stringify(variants)}::jsonb WHERE id = ${fileId}`;
  }

  /** Uploaded, completed and processed in one call. */
  async function portfolioFile(token: string, moderation: Moderation = 'approved') {
    const id = await uploaded(token);
    await processed(id, moderation);
    return id;
  }

  return { storage, presign, upload, uploaded, processed, portfolioFile };
}
