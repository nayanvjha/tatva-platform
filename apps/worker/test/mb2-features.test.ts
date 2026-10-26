import { createTempDatabase } from '@tatva/db/testing';
import { keys, Storage } from '@tatva/storage';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as featuresModule from '../src/media/features';
import { runDeletion } from '../src/jobs/deletion';
import { runFeaturesBackfill } from '../src/media/backfill-features';
import type { ImageModerator } from '../src/media/moderation';
import { processFile } from '../src/media/process-file';
import { runFilePurge } from '../src/media/purge-files';
import { resaved, scene } from './fixtures/scenes';

/** MB-2 J-12 extension and J-33 (TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/03 section 8.3). */
vi.mock('../src/media/features', async (original) => {
  const real = await original<typeof featuresModule>();
  return { ...real, computeFeatures: vi.fn(real.computeFeatures) };
});

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let otherOwner: string;
const storage = new Storage({
  APP_ENV: 'test',
  S3_PROVIDER: 'railway' as const,
  S3_REGION: 'ap-south-1',
  S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
  S3_FORCE_PATH_STYLE: true,
  S3_PRIVATE_BUCKET: 'tatva-test-private',
  S3_MEDIA_BUCKET: 'tatva-test-media',
  S3_ACCESS_KEY_ID: 'tatva-local',
  S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
});
const log = { info: vi.fn(), warn: vi.fn() };
const approve: ImageModerator = {
  check: vi.fn(() => Promise.resolve({ flagged: false, categories: [] })),
};
const deps = () => ({ sql: temp.sql, storage, moderator: approve, log });

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  const users = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES
      ('+919800000120', 'Asha', 'active', 'professional'),
      ('+919800000121', 'Ravi', 'active', 'professional')
    RETURNING id`;
  owner = users[0]!.id;
  otherOwner = users[1]!.id;
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(() => {
  log.warn.mockClear();
  log.info.mockClear();
});

async function uploaded(bytes: Buffer, purpose = 'cover', who = owner, kind = 'user_upload') {
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, moderation_status,
                       upload_completed_at, source_kind)
    VALUES (${who}, ${purpose}::file_purpose, ${'incoming/' + Math.random().toString(36).slice(2)},
            'image/jpeg', ${bytes.length}, 'pending', now(), ${kind})
    RETURNING id`;
  await temp.sql`UPDATE files SET storage_key = ${keys.incoming(row!.id)} WHERE id = ${row!.id}`;
  await storage.write(keys.incoming(row!.id), bytes, 'image/jpeg');
  return row!.id;
}
const row = async (id: string) =>
  (
    await temp.sql<
      {
        variants: Record<string, string>;
        variants_meta: Record<string, { w: number; h: number; bytes: number }>;
        placeholder_hash: string | null;
        phash: string | null;
        moderation_status: string;
        scan_status: string;
      }[]
    >`SELECT variants, variants_meta, placeholder_hash, phash::text, moderation_status, scan_status
        FROM files WHERE id = ${id}`
  )[0]!;
const featureRows = async (id: string) =>
  temp.sql<{ dominant_colours: { hex: string }[] }[]>`
    SELECT dominant_colours FROM file_features WHERE file_id = ${id}`;
const setting = (key: string, value: unknown) =>
  temp.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;

describe('J-12 with the MB-2 steps', () => {
  it('writes five rungs (WebP for w400 and w800), their sizes, a thumbhash, a pHash and colours', async () => {
    const id = await uploaded(await scene('living', 2400, 1800));
    expect(await processFile(deps(), id)).toEqual({ result: 'processed', moderation: 'approved' });
    const r = await row(id);
    expect(Object.keys(r.variants).sort()).toEqual([
      'display',
      'original',
      'thumb',
      'w400',
      'w800',
    ]);
    expect(r.variants.w400).toBe(keys.variant(id, 'w400'));
    expect(r.variants.w400).toMatch(/\.webp$/);
    for (const [name, edge] of [
      ['w800', 800],
      ['w400', 400],
    ] as const) {
      const bytes = await storage.read(r.variants[name]!, 5_000_000);
      const meta = await sharp(bytes).metadata();
      expect(meta.format).toBe('webp');
      expect(Math.max(meta.width, meta.height)).toBe(edge);
      expect(r.variants_meta[name]).toEqual({ w: meta.width, h: meta.height, bytes: bytes.length });
    }
    for (const name of ['original', 'display', 'thumb']) {
      expect(r.variants_meta[name]!.bytes).toBeGreaterThan(0);
    }
    expect(r.variants_meta.display!.bytes).toBeLessThanOrEqual(1_572_864);
    expect(r.placeholder_hash).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(r.phash).toMatch(/^-?\d+$/);
    const [features] = await featureRows(id);
    expect(features!.dominant_colours.length).toBeGreaterThanOrEqual(1);
    expect(features!.dominant_colours.length).toBeLessThanOrEqual(6);
  });

  it('never fails the file when the feature step fails, and logs only the error class', async () => {
    vi.mocked(featuresModule.computeFeatures).mockRejectedValueOnce(
      new RangeError('decoder said no'),
    );
    const id = await uploaded(await scene('kitchen'));
    expect(await processFile(deps(), id)).toEqual({ result: 'processed', moderation: 'approved' });
    const r = await row(id);
    expect(r.scan_status).toBe('clean');
    expect(r.placeholder_hash).toBeNull();
    expect(r.phash).toBeNull();
    expect(await featureRows(id)).toEqual([]);
    expect(log.warn).toHaveBeenCalledWith(
      { fileId: id, error: 'RangeError' },
      'image features skipped',
    );
  });

  it('skips the new steps while media.features is off', async () => {
    await setting('media.features', {
      enabled: false,
      backfill_batch: 200,
      backfill_per_minute: 300,
    });
    try {
      const id = await uploaded(await scene('living'));
      await processFile(deps(), id);
      const r = await row(id);
      expect(Object.keys(r.variants).sort()).toEqual(['display', 'original', 'thumb']);
      expect(r.placeholder_hash).toBeNull();
    } finally {
      await setting('media.features', {
        enabled: true,
        backfill_batch: 200,
        backfill_per_minute: 300,
      });
    }
  });

  it('reaches the AI tag stub for an ai_output file, reports it and keeps the file private and pending', async () => {
    const id = await uploaded(await scene('living'), 'ai_output', owner, 'ai_output');
    expect(await processFile(deps(), id)).toEqual({ result: 'processed', moderation: 'pending' });
    expect(log.warn).toHaveBeenCalledWith(
      { fileId: id, error: 'NotImplementedError' },
      'ai tag not applied',
    );
    const [f] = await temp.sql<{ visibility: string; moderation_status: string }[]>`
      SELECT visibility, moderation_status FROM files WHERE id = ${id}`;
    expect(f).toEqual({ visibility: 'private', moderation_status: 'pending' });
  });

  it("writes one duplicate audit row for a re-saved copy of the same owner's photo, none across owners", async () => {
    const living = await scene('living', 1800, 1350);
    const first = await uploaded(living);
    await processFile(deps(), first);
    const copy = await uploaded(await resaved(living));
    await processFile(deps(), copy);
    const audits = await temp.sql<{ entity_id: string; after: { matches: string[] } }[]>`
      SELECT entity_id, after FROM audit_log WHERE action = 'media.duplicate_suspected' AND entity_id = ${copy}`;
    expect(audits).toHaveLength(1);
    expect(audits[0]!.after.matches).toContain(first);
    const elsewhere = await uploaded(await resaved(living), 'cover', otherOwner);
    await processFile(deps(), elsewhere);
    const none = await temp.sql`
      SELECT 1 FROM audit_log WHERE action = 'media.duplicate_suspected' AND entity_id = ${elsewhere}`;
    expect(none).toHaveLength(0);
  });
});

describe('J-33 features backfill', () => {
  beforeAll(async () => {
    // Files the J-12 tests above left without features (the failed step, the switch off) are real
    // backlog; clear it first so the counts below are exact.
    await runFeaturesBackfill({ sql: temp.sql, storage, log, sleep: () => Promise.resolve() });
  });

  /** A file as P5 to P8 left it: clean, three JPEG rungs stored, no MB-2 fields. */
  async function legacyFile(opts: { store?: boolean; complete?: boolean } = {}) {
    const [f] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                         moderation_status, exif_stripped, upload_completed_at)
      VALUES (${owner}, 'cover', ${'files/' + Math.random().toString(36).slice(2) + '/original.jpg'},
              'image/jpeg', 1000, 'clean', 'approved', true, now() - interval '1 day')
      RETURNING id`;
    const id = f!.id;
    const variants: Record<string, string> = {
      original: keys.variant(id, 'original'),
      display: keys.variant(id, 'display'),
      thumb: keys.variant(id, 'thumb'),
    };
    if (opts.store !== false) {
      const jpeg = await scene('kitchen', 1200, 900);
      for (const key of Object.values(variants)) await storage.write(key, jpeg, 'image/jpeg');
    }
    await temp.sql`UPDATE files SET variants = ${JSON.stringify(variants)}::jsonb, storage_key = ${variants.original!}
                   WHERE id = ${id}`;
    return id;
  }

  it('fills missing rungs and features, counts unreadable files, and does nothing new on a second run', async () => {
    const missing = await legacyFile();
    const missingToo = await legacyFile();
    const gone = await legacyFile({ store: false });
    const sleep = vi.fn(() => Promise.resolve());
    const first = await runFeaturesBackfill({ sql: temp.sql, storage, log, sleep });
    expect(first).toEqual({ files: 3, filled: 2, unreadable: 1 });
    expect(sleep).toHaveBeenCalledWith(200); // 60,000 ms / 300 per minute
    for (const id of [missing, missingToo]) {
      const r = await row(id);
      expect(Object.keys(r.variants).sort()).toEqual([
        'display',
        'original',
        'thumb',
        'w400',
        'w800',
      ]);
      expect(r.placeholder_hash).not.toBeNull();
      expect(r.phash).not.toBeNull();
      expect(await featureRows(id)).toHaveLength(1);
    }
    expect((await row(gone)).placeholder_hash).toBeNull();
    const second = await runFeaturesBackfill({ sql: temp.sql, storage, log, sleep });
    expect(second).toEqual({ files: 1, filled: 0, unreadable: 1 });
    const uncovered = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM files f WHERE scan_status = 'clean' AND deleted_at IS NULL
         AND purpose <> 'data_export' AND variants ? 'original'
         AND NOT EXISTS (SELECT 1 FROM file_features ff WHERE ff.file_id = f.id)`;
    expect(uncovered[0]!.n).toBe(1); // the unreadable one
    await temp.sql`UPDATE files SET deleted_at = now() WHERE id = ${gone}`;
  });

  it('stops at the batch size and resumes on the next run; does nothing while switched off', async () => {
    const a = await legacyFile();
    const b = await legacyFile();
    const sleep = () => Promise.resolve();
    await setting('media.features', {
      enabled: true,
      backfill_batch: 1,
      backfill_per_minute: 6000,
    });
    try {
      expect(await runFeaturesBackfill({ sql: temp.sql, storage, log, sleep })).toEqual({
        files: 1,
        filled: 1,
        unreadable: 0,
      });
      expect((await row(a)).placeholder_hash).not.toBeNull();
      expect((await row(b)).placeholder_hash).toBeNull();
      await runFeaturesBackfill({ sql: temp.sql, storage, log, sleep });
      expect((await row(b)).placeholder_hash).not.toBeNull();
      await setting('media.features', {
        enabled: false,
        backfill_batch: 1,
        backfill_per_minute: 6000,
      });
      expect(await runFeaturesBackfill({ sql: temp.sql, storage, log, sleep })).toEqual({
        files: 0,
        filled: 0,
        unreadable: 0,
        disabled: true,
      });
    } finally {
      await setting('media.features', {
        enabled: true,
        backfill_batch: 200,
        backfill_per_minute: 300,
      });
    }
  });
});

describe('J-15 purge and the WebP rungs', () => {
  it('removes the w400 and w800 objects with the file', async () => {
    const id = await uploaded(await scene('living'));
    await processFile(deps(), id);
    const r = await row(id);
    expect(await storage.head(r.variants.w400!)).not.toBeNull();
    await temp.sql`UPDATE files SET deleted_at = now() WHERE id = ${id}`;
    await runFilePurge(temp.sql, storage);
    expect(await storage.head(r.variants.w400!)).toBeNull();
    expect(await storage.head(r.variants.w800!)).toBeNull();
  });
});

describe('J-10 account deletion and the MB-2 rows (AM-026 part)', () => {
  it("leaves no file_features or file_tags rows for the person's files after J-10 and J-15", async () => {
    const [u] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status, active_role)
      VALUES ('+919800000129', 'Meera', 'deletion_pending', 'professional') RETURNING id`;
    await temp.sql`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
      VALUES (${u!.id}, 'deletion', 'pending', now() - interval '15 days', now() - interval '1 hour')`;
    const id = await uploaded(await scene('kitchen'), 'cover', u!.id);
    await processFile(deps(), id);
    const [tag] = await temp.sql<{ id: string }[]>`SELECT id FROM tags WHERE slug = 'oak' LIMIT 1`;
    await temp.sql`INSERT INTO file_tags (file_id, tag_id, source) VALUES (${id}, ${tag!.id}, 'professional')`;
    expect(await featureRows(id)).toHaveLength(1);

    expect((await runDeletion(temp.sql)).erased).toBeGreaterThanOrEqual(1);
    await runFilePurge(temp.sql, storage);
    const [left] = await temp.sql<{ files: number; features: number; tags: number }[]>`
      SELECT (SELECT count(*)::int FROM files WHERE id = ${id}) AS files,
             (SELECT count(*)::int FROM file_features WHERE file_id = ${id}) AS features,
             (SELECT count(*)::int FROM file_tags WHERE file_id = ${id}) AS tags`;
    expect(left).toEqual({ files: 0, features: 0, tags: 0 });
  });
});
