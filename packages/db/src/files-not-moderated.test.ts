import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;

/** MVP-T8: purposes that may be stored as `not_applicable` (private and never shown publicly). */
const NOT_MODERATED = new Set([
  'verification',
  'message',
  'data_export',
  'site_photo',
  'plan_input',
  'spec_sample',
  'project_evidence',
  'board_export',
  'plan_export',
  'redesign_export',
  'canvas_export',
  'project_export',
  'drawing_issue',
  'ai_master',
]);
/** Purposes that stay moderated: public ones, library and design assets, undecided member pictures. */
const MODERATED = new Set([
  'cover',
  'portfolio',
  'library_asset',
  'design_asset',
  'board_photo',
  'ai_input',
  'ai_output',
  'ai_reference',
  'ai_mask',
  'canvas_asset',
]);

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

describe('files_not_moderated_ck (MVP-T8, 0127)', () => {
  it('decides every file purpose one way or the other', async () => {
    const rows = await temp.sql<
      { v: string }[]
    >`SELECT unnest(enum_range(NULL::file_purpose))::text AS v`;
    const all = rows.map((r) => r.v).sort();
    expect([...NOT_MODERATED, ...MODERATED].sort()).toEqual(all);
  });

  it('allows not_applicable exactly for the private purposes', async () => {
    const [u] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status, active_role) VALUES ('+919800012701', 'T8 owner', 'active', 'homeowner') RETURNING id`;
    for (const purpose of [...NOT_MODERATED, ...MODERATED]) {
      // Insert as `pending` first, so only the moderation check can refuse the update below.
      const source = purpose === 'ai_output' ? 'ai_output' : 'user_upload';
      const [f] = await temp.sql<{ id: string }[]>`
        INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, source_kind)
        VALUES (${u!.id}, ${purpose}::file_purpose, ${`incoming/t8-${purpose}`}, 'image/jpeg', 10,
                ${source})
        RETURNING id`;
      const update = temp.sql`
        UPDATE files SET moderation_status = 'not_applicable' WHERE id = ${f!.id}`;
      if (NOT_MODERATED.has(purpose)) await expect(update).resolves.toBeDefined();
      else await expect(update).rejects.toThrow(/files_not_moderated_ck/);
    }
  });
});
