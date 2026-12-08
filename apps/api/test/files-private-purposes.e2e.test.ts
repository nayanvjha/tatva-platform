import { createHash } from 'node:crypto';
import { ErrorEnvelope } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NOT_MODERATED } from '../src/modules/files/files.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { JPEG } from './uploads';

/**
 * MVP-T8: a private, never-public purpose is stored as `not_applicable`; before 0127 the database
 * refused every such purpose except verification, message and data_export, so these uploads failed.
 */
let h: Harness;
let member: ReturnType<typeof memberFactory>;
const server = () => h.app.getHttpServer();
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const SWITCHES = [
  'features.plan_studio',
  'features.project_spine',
  'features.plan_site_visit',
  'features.spatial_capture',
  'features.plan_specification',
] as const;
const setSwitch = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  member = memberFactory(h, '98147');
  for (const key of SWITCHES) await setSwitch(key, true);
});
afterAll(async () => {
  if (h) for (const key of SWITCHES) await setSwitch(key, false);
  await h?.close();
});
beforeEach(async () => {
  const keys = await h.valkey.keys('rl:*');
  if (keys.length) await h.valkey.del(...keys);
});

const body = (purpose: string) => ({
  purpose,
  mime: 'image/jpeg',
  size_bytes: JPEG.length,
  sha256: createHash('sha256').update(JPEG).digest('hex'),
});
const create = (token: string, purpose: string) =>
  request(server()).post('/api/v1/files').set(bearer(token)).send(body(purpose));

describe('POST /files for private purposes (MVP-T8)', () => {
  it.each(['message', 'site_photo', 'plan_input', 'spec_sample', 'project_evidence'])(
    'stores a %s upload as private and not moderated',
    async (purpose) => {
      const pro = await member(`Pro ${purpose.replace(/_/g, ' ')}`);
      const res = await create(pro.token, purpose).expect(201);
      const [row] = await h.db.sql<{ visibility: string; moderation_status: string }[]>`
        SELECT visibility::text, moderation_status::text FROM files WHERE id = ${res.body.file_id}`;
      expect(row).toEqual({ visibility: 'private', moderation_status: 'not_applicable' });
    },
  );

  it('keeps a public purpose waiting for moderation', async () => {
    const pro = await member('Pro cover');
    const res = await create(pro.token, 'cover').expect(201);
    const [row] = await h.db.sql<{ moderation_status: string }[]>`
      SELECT moderation_status::text FROM files WHERE id = ${res.body.file_id}`;
    expect(row!.moderation_status).toBe('pending');
  });

  it('still refuses a site photo from a homeowner (permission)', async () => {
    const ho = await member('Homeowner', 'homeowner');
    expect(errorCode((await create(ho.token, 'site_photo').expect(403)).body)).toBe(
      'FILE_PURPOSE_NOT_ALLOWED',
    );
  });

  it('covers every purpose the service marks not moderated', () => {
    expect([...NOT_MODERATED].sort()).toEqual([
      'data_export',
      'message',
      'plan_input',
      'project_evidence',
      'site_photo',
      'spec_sample',
      'verification',
    ]);
  });
});
