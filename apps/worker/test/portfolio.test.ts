import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTempDatabase } from '@tatva/db/testing';
import { cropVersion, keys, Storage, type CropRect } from '@tatva/storage';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runDeletion } from '../src/jobs/deletion';
import { loadWorkerEnv } from '../src/env';
import { renderCrop } from '../src/media/crop-render';
import {
  DevMarkerModerator,
  StaffReviewModerator,
  type ImageModerator,
} from '../src/media/moderation';
import { runPortfolioHook } from '../src/media/portfolio-hook';
import { processFile } from '../src/media/process-file';
import { runFilePurge } from '../src/media/purge-files';
import { runPortfolioPurge } from '../src/media/purge-portfolio';

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
const endpoint = process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002';
const storage = new Storage({
  APP_ENV: 'test',
  S3_PROVIDER: 'railway' as const,
  S3_REGION: 'ap-south-1',
  S3_ENDPOINT: endpoint,
  S3_FORCE_PATH_STYLE: true,
  S3_PRIVATE_BUCKET: 'tatva-test-private',
  S3_MEDIA_BUCKET: 'tatva-test-media',
  S3_ACCESS_KEY_ID: 'tatva-local',
  S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
});
const log = { info: vi.fn(), warn: vi.fn() };
const marker = new DevMarkerModerator();
const MARKED = readFileSync(join(__dirname, 'fixtures', 'marked.jpg'));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
let phone = 9_800_001_000;

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
});
afterAll(async () => {
  await temp?.drop();
});

const plain = () =>
  sharp({ create: { width: 96, height: 64, channels: 3, background: { r: 90, g: 120, b: 150 } } })
    .jpeg()
    .toBuffer();

/** A professional with a profile (missing items as the API leaves a new one). */
async function professional() {
  phone += 1;
  const sql = temp.sql;
  const [user] = await sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES (${'+91' + phone}, 'Asha Rao', 'active', 'professional') RETURNING id`;
  const [category] = await sql<
    { id: string }[]
  >`SELECT id FROM categories WHERE slug = 'carpenters'`;
  const [pro] = await sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, primary_category_id, profile_missing_items)
    VALUES (${user!.id}, ${'asha-' + phone}, 'Asha Rao', ${category!.id},
            '{business_name,portfolio_images,verification_documents}')
    RETURNING id`;
  return { userId: user!.id, proId: pro!.id, categoryId: category!.id };
}

type Pro = Awaited<ReturnType<typeof professional>>;

async function project(
  pro: Pro,
  status: 'draft' | 'published' | 'hidden' = 'draft',
  opts: { deletedDaysAgo?: number } = {},
) {
  const published = status !== 'draft';
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO portfolio_projects (professional_id, category_id, title, status, rights_confirmed_at,
                                    published_at, deleted_at)
    VALUES (${pro.proId}, ${pro.categoryId}, 'Modular kitchen',
            ${opts.deletedDaysAgo !== undefined ? 'draft' : status}::portfolio_status,
            ${published ? temp.sql`now()` : null}, ${published ? temp.sql`now()` : null},
            ${opts.deletedDaysAgo !== undefined ? temp.sql`now() - ${opts.deletedDaysAgo + ' days'}::interval` : null})
    RETURNING id`;
  return row!.id;
}

/** A completed upload waiting for J-12, bytes in quarantine. */
async function incomingFile(pro: Pro, bytes: Buffer) {
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, sha256, upload_completed_at)
    VALUES (${pro.userId}, 'portfolio', ${'incoming/t-' + Math.random()}, 'image/jpeg', ${bytes.length},
            ${sha(bytes)}, now())
    RETURNING id`;
  await temp.sql`UPDATE files SET storage_key = ${keys.incoming(row!.id)} WHERE id = ${row!.id}`;
  await storage.write(keys.incoming(row!.id), bytes, 'image/jpeg');
  return row!.id;
}

/** A file as J-12 leaves it (derivatives written) in the given moderation state. */
async function processedFile(
  pro: Pro,
  moderation = 'approved',
  opts: { createdHoursAgo?: number; bytes?: Buffer } = {},
) {
  const bytes = opts.bytes ?? (await plain());
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                       moderation_status, upload_completed_at, created_at)
    VALUES (${pro.userId}, 'portfolio', ${'k-' + Math.random()}, 'image/jpeg', ${bytes.length}, 'clean', true,
            ${moderation}::moderation_status, now(), now() - ${(opts.createdHoursAgo ?? 0) + ' hours'}::interval)
    RETURNING id`;
  const id = row!.id;
  const variants = {
    original: keys.variant(id, 'original'),
    display: keys.variant(id, 'display'),
    thumb: keys.variant(id, 'thumb'),
  };
  for (const key of Object.values(variants)) await storage.write(key, bytes, 'image/jpeg');
  await temp.sql`UPDATE files SET storage_key = ${variants.original},
    variants = ${JSON.stringify(variants)}::jsonb WHERE id = ${id}`;
  return id;
}

async function attach(projectId: string, fileId: string, sortOrder: number) {
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO portfolio_images (project_id, file_id, sort_order) VALUES (${projectId}, ${fileId}, ${sortOrder})
    RETURNING id`;
  await temp.sql`
    UPDATE portfolio_projects SET cover_image_id = coalesce(cover_image_id, ${row!.id}) WHERE id = ${projectId}`;
  return row!.id;
}

const projectRow = async (id: string) =>
  (
    await temp.sql`SELECT status::text, cover_image_id FROM portfolio_projects WHERE id = ${id}`
  )[0]!;
const ntf14 = (userId: string) =>
  temp.sql`SELECT event_code, title, deep_link, dedupe_key, priority::text FROM notifications
           WHERE user_id = ${userId} AND event_code = 'NTF-14'`;
const holds = (projectId: string) =>
  temp.sql`SELECT actor_type::text, before, after FROM audit_log
           WHERE action = 'portfolio.project_hold' AND entity_id = ${projectId}`;
const missing = async (proId: string) =>
  (await temp.sql`SELECT profile_missing_items FROM professionals WHERE id = ${proId}`)[0]!
    .profile_missing_items as string[];
const deps = (moderator: ImageModerator) => ({ sql: temp.sql, storage, moderator, log });

describe('dev_marker moderator (D-P6-17)', () => {
  it('flags the magenta-marked fixture and approves a plain photo', async () => {
    expect(await marker.check(MARKED)).toEqual({ flagged: true, categories: ['dev_marker'] });
    expect(await marker.check(await plain())).toEqual({ flagged: false, categories: [] });
  });

  it('is refused outside local and test', () => {
    const base = {
      DATABASE_URL: 'postgres://postgres@127.0.0.1:5433/tatva',
      VALKEY_URL: 'redis://127.0.0.1:6380',
      S3_PRIVATE_BUCKET: 'a-private',
      S3_MEDIA_BUCKET: 'a-media',
      MODERATION_PROVIDER: 'dev_marker',
    };
    expect(loadWorkerEnv({ ...base, APP_ENV: 'test' }).MODERATION_PROVIDER).toBe('dev_marker');
    expect(() =>
      loadWorkerEnv({
        ...base,
        APP_ENV: 'staging',
        S3_ENDPOINT: 'https://t3.storageapi.dev',
        S3_ACCESS_KEY_ID: 'tid_a',
        S3_SECRET_ACCESS_KEY: 'x'.repeat(20),
      }),
    ).toThrow(/dev_marker is allowed only in local and test/);
  });
});

describe('J-12 portfolio hook (PORTFOLIO-013)', () => {
  it('holds a published project whose only photo is flagged, audits it and sends one NTF-14', async () => {
    const pro = await professional();
    const p = await project(pro, 'published');
    const file = await incomingFile(pro, MARKED);
    const image = await attach(p, file, 1);

    const outcome = await processFile(deps(marker), file);
    expect(outcome).toEqual({
      result: 'processed',
      moderation: 'flagged',
      portfolio: { images: 1, held: 1, notified: 1 },
    });
    expect(await projectRow(p)).toMatchObject({ status: 'held_for_review', cover_image_id: image });
    const [audit] = await holds(p);
    expect(audit).toMatchObject({
      actor_type: 'system',
      before: { status: 'published' },
      after: { status: 'held_for_review', file_id: file },
    });
    expect(await ntf14(pro.userId)).toEqual([
      {
        event_code: 'NTF-14',
        title: 'We are checking an image in "Modular kitchen" before it can be public.',
        deep_link: `/pro/portfolio/${p}`,
        dedupe_key: `ntf14:${image}`,
        priority: 'low',
      },
    ]);
    // A retry neither notifies twice nor holds twice.
    expect(await processFile(deps(marker), file)).toEqual({ result: 'skipped' });
    await temp.sql.begin((tx) => runPortfolioHook(tx, file, 'flagged'));
    expect(await ntf14(pro.userId)).toHaveLength(1);
    expect(await holds(p)).toHaveLength(1);
    // One automated hold action for P14's held images, kept once across retries (D-P10-24).
    const actions = await temp.sql`
      SELECT source, subject_user_id, action, reason_code, staff_id, report_id
        FROM moderation_actions WHERE target_type = 'portfolio_image' AND target_id = ${image}`;
    expect(actions).toEqual([
      {
        source: 'automated',
        subject_user_id: pro.userId,
        action: 'hold',
        reason_code: 'unsafe_image',
        staff_id: null,
        report_id: null,
      },
    ]);
  });

  it('keeps a project with other ready photos published and still sends NTF-14', async () => {
    const pro = await professional();
    const p = await project(pro, 'published');
    await attach(p, await processedFile(pro), 1);
    await attach(p, await processedFile(pro), 2);
    const file = await incomingFile(pro, MARKED);
    await attach(p, file, 3);
    const outcome = await processFile(deps(marker), file);
    expect(outcome).toMatchObject({ portfolio: { images: 1, held: 0, notified: 1 } });
    expect((await projectRow(p)).status).toBe('published');
    expect(await holds(p)).toHaveLength(0);
    expect(await ntf14(pro.userId)).toHaveLength(1);
  });

  it('a draft only withholds the photo', async () => {
    const pro = await professional();
    const p = await project(pro, 'draft');
    const file = await incomingFile(pro, MARKED);
    await attach(p, file, 1);
    await processFile(deps(marker), file);
    expect((await projectRow(p)).status).toBe('draft');
    expect(await holds(p)).toHaveLength(0);
    expect(await ntf14(pro.userId)).toHaveLength(1);
  });

  it('a photo waiting for staff review is neither held nor notified', async () => {
    const pro = await professional();
    const p = await project(pro, 'published');
    const file = await incomingFile(pro, await plain());
    await attach(p, file, 1);
    expect(await processFile(deps(new StaffReviewModerator()), file)).toMatchObject({
      moderation: 'pending',
      portfolio: { images: 1, held: 0, notified: 0 },
    });
    expect((await projectRow(p)).status).toBe('published');
    expect(await ntf14(pro.userId)).toHaveLength(0);
  });

  it('recomputes completeness: the third approved photo clears the item, pending does not count', async () => {
    const pro = await professional();
    const p = await project(pro, 'draft');
    await attach(p, await processedFile(pro), 1);
    await attach(p, await processedFile(pro), 2);
    const waiting = await incomingFile(pro, await plain());
    await attach(p, waiting, 3);
    await processFile(deps(new StaffReviewModerator()), waiting);
    expect(await missing(pro.proId)).toEqual([
      'business_name',
      'portfolio_images',
      'verification_documents',
    ]);
    const approved = await incomingFile(pro, await plain());
    await attach(p, approved, 4);
    await processFile(deps(marker), approved);
    expect(await missing(pro.proId)).toEqual(['business_name', 'verification_documents']);
  });

  it('an unattached upload is processed without touching any project', async () => {
    const pro = await professional();
    const file = await incomingFile(pro, MARKED);
    expect(await processFile(deps(marker), file)).toEqual({
      result: 'processed',
      moderation: 'flagged',
    });
    expect(await ntf14(pro.userId)).toHaveLength(0);
  });
});

describe('crop render (D-P6-20)', () => {
  const crop: CropRect = { x: 0.25, y: 0, w: 0.5, h: 0.75, aspect: '1:1' };

  async function photoWithCrop(c: CropRect | null) {
    const pro = await professional();
    const p = await project(pro);
    // 1200 x 800 with EXIF, so the test can see that nothing of it reaches the derivative.
    const bytes = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 60, b: 40 } },
    })
      .jpeg()
      .withExif({ IFD0: { Make: 'TestPhone' } })
      .toBuffer();
    const file = await processedFile(pro, 'approved', { bytes });
    const image = await attach(p, file, 1);
    await temp.sql`UPDATE portfolio_images SET crop = ${c ? JSON.stringify(c) : null}::jsonb WHERE id = ${image}`;
    return { file, image, bytes };
  }
  const variantsOf = async (file: string) =>
    (await temp.sql`SELECT variants FROM files WHERE id = ${file}`)[0]!.variants as Record<
      string,
      string
    >;

  it('a 1:1 crop gives a square derivative without metadata; the original is untouched', async () => {
    const { file, image, bytes } = await photoWithCrop(crop);
    const v = cropVersion(crop);
    expect(await renderCrop({ sql: temp.sql, storage, log }, image, v)).toEqual({
      result: 'rendered',
      version: v,
      width: 600,
      height: 600,
    });
    const variants = await variantsOf(file);
    expect(variants).toMatchObject({
      crop_display: keys.cropVariant(file, v, 'display'),
      crop_thumb: keys.cropVariant(file, v, 'thumb'),
      crop_version: v,
      original: keys.variant(file, 'original'),
    });
    for (const key of [variants.crop_display!, variants.crop_thumb!]) {
      const meta = await sharp(await storage.read(key, 1e7)).metadata();
      expect(meta.width).toBe(meta.height);
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
    }
    expect((await storage.read(keys.variant(file, 'original'), 1e7)).equals(bytes)).toBe(true);
    // Rendering the same version again does nothing.
    expect(await renderCrop({ sql: temp.sql, storage, log }, image, v)).toEqual({
      result: 'skipped',
      reason: 'current',
    });
  });

  it('ignores a stale version, replaces the previous keys and clears on null', async () => {
    const { file, image } = await photoWithCrop(crop);
    const first = cropVersion(crop);
    await renderCrop({ sql: temp.sql, storage, log }, image, first);
    const wide: CropRect = { x: 0, y: 0, w: 1, h: 0.75, aspect: '4:3' };
    await temp.sql`UPDATE portfolio_images SET crop = ${JSON.stringify(wide)}::jsonb WHERE id = ${image}`;
    expect(await renderCrop({ sql: temp.sql, storage, log }, image, first)).toEqual({
      result: 'skipped',
      reason: 'stale',
    });
    const second = cropVersion(wide);
    expect(await renderCrop({ sql: temp.sql, storage, log }, image, second)).toMatchObject({
      result: 'rendered',
      width: 1200,
      height: 600,
    });
    expect(await storage.head(keys.cropVariant(file, first, 'display'))).toBeNull();
    expect(await storage.head(keys.cropVariant(file, second, 'display'))).not.toBeNull();
    // The crop derivatives' sizes are recorded with them (D-P8-23).
    const metaOf = async () =>
      (await temp.sql`SELECT variants_meta FROM files WHERE id = ${file}`)[0]!
        .variants_meta as Record<string, { w: number; h: number; bytes: number }>;
    expect((await metaOf()).crop_display).toMatchObject({ w: 1200, h: 600 });
    expect((await metaOf()).crop_thumb).toMatchObject({ w: 640, h: 320 });

    await temp.sql`UPDATE portfolio_images SET crop = NULL WHERE id = ${image}`;
    expect(await renderCrop({ sql: temp.sql, storage, log }, image, null)).toEqual({
      result: 'cleared',
    });
    const variants = await variantsOf(file);
    expect(variants.crop_display).toBeUndefined();
    expect(variants.crop_thumb).toBeUndefined();
    expect(variants.crop_version).toBeUndefined();
    expect(variants.display).toBe(keys.variant(file, 'display'));
    expect(await storage.head(keys.cropVariant(file, second, 'thumb'))).toBeNull();
    expect(Object.keys(await metaOf()).filter((k) => k.startsWith('crop_'))).toEqual([]);
  });

  it('does nothing for a removed image, and J-12 renders a crop saved while checking', async () => {
    expect(
      await renderCrop(
        { sql: temp.sql, storage, log },
        '00000000-0000-4000-8000-000000000000',
        'abcd1234',
      ),
    ).toEqual({ result: 'skipped', reason: 'image_gone' });
    const pro = await professional();
    const p = await project(pro);
    const file = await incomingFile(pro, await plain());
    const image = await attach(p, file, 1);
    await temp.sql`UPDATE portfolio_images SET crop = ${JSON.stringify(crop)}::jsonb WHERE id = ${image}`;
    expect(await renderCrop({ sql: temp.sql, storage, log }, image, cropVersion(crop))).toEqual({
      result: 'skipped',
      reason: 'not_processed',
    });
    await processFile(deps(marker), file);
    expect((await variantsOf(file)).crop_version).toBe(cropVersion(crop));
  });
});

describe('J-16 portfolio purge and the J-15 extension (D-P6-10)', () => {
  it('purges projects deleted 31 days ago, keeps 29 days, and J-15 then removes their files', async () => {
    const pro = await professional();
    const old = await project(pro, 'draft', { deletedDaysAgo: 31 });
    const recent = await project(pro, 'draft', { deletedDaysAgo: 29 });
    const oldFile = await processedFile(pro);
    const recentFile = await processedFile(pro);
    await attach(old, oldFile, 1);
    await attach(recent, recentFile, 1);

    expect(await runPortfolioPurge(temp.sql)).toEqual({ projects: 1 });
    expect(await temp.sql`SELECT id FROM portfolio_projects WHERE id = ${old}`).toHaveLength(0);
    expect(await temp.sql`SELECT id FROM portfolio_images WHERE file_id = ${oldFile}`).toHaveLength(
      0,
    );
    expect(await temp.sql`SELECT id FROM portfolio_projects WHERE id = ${recent}`).toHaveLength(1);
    const [marked] = await temp.sql`SELECT deleted_at FROM files WHERE id = ${oldFile}`;
    expect(marked!.deleted_at).not.toBeNull();

    await runFilePurge(temp.sql, storage);
    expect(await temp.sql`SELECT id FROM files WHERE id = ${oldFile}`).toHaveLength(0);
    expect(await storage.head(keys.variant(oldFile, 'display'))).toBeNull();
    expect(await temp.sql`SELECT id FROM files WHERE id = ${recentFile}`).toHaveLength(1);
    expect(await runPortfolioPurge(temp.sql)).toEqual({ projects: 0 });
  });

  it('purges completed portfolio uploads never attached after 24 hours, with crop keys', async () => {
    const pro = await professional();
    const orphan = await processedFile(pro, 'pending', { createdHoursAgo: 25 });
    const young = await processedFile(pro, 'pending', { createdHoursAgo: 1 });
    const attachedOld = await processedFile(pro, 'approved', { createdHoursAgo: 25 });
    await attach(await project(pro), attachedOld, 1);
    // A deleted file still referenced by an image is never purged (no RESTRICT error).
    const referenced = await processedFile(pro, 'approved', { createdHoursAgo: 25 });
    await attach(await project(pro), referenced, 1);
    await temp.sql`UPDATE files SET deleted_at = now() WHERE id = ${referenced}`;
    const cropKey = keys.cropVariant(orphan, 'abcd1234', 'display');
    await storage.write(cropKey, await plain(), 'image/jpeg');
    await temp.sql`UPDATE files SET variants = variants || ${JSON.stringify({ crop_display: cropKey })}::jsonb
                   WHERE id = ${orphan}`;

    const result = await runFilePurge(temp.sql, storage);
    expect(result.unattached).toBeGreaterThanOrEqual(1);
    expect(await temp.sql`SELECT id FROM files WHERE id = ${orphan}`).toHaveLength(0);
    expect(await storage.head(cropKey)).toBeNull();
    expect(await storage.head(keys.variant(orphan, 'thumb'))).toBeNull();
    const kept = await temp.sql<{ id: string }[]>`
      SELECT id FROM files WHERE id IN (${young}, ${attachedOld}, ${referenced})`;
    expect(kept).toHaveLength(3);
  });
});

describe('J-10 portfolio step (D-P6-16)', () => {
  it('erasure deletes the projects and marks their files, and the next J-15 run succeeds', async () => {
    const pro = await professional();
    const live = await project(pro, 'published');
    const gone = await project(pro, 'draft', { deletedDaysAgo: 3 });
    const files = [await processedFile(pro), await processedFile(pro), await processedFile(pro)];
    await attach(live, files[0]!, 1);
    await attach(live, files[1]!, 2);
    await attach(gone, files[2]!, 1);
    await temp.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${pro.userId}`;
    await temp.sql`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
      VALUES (${pro.userId}, 'deletion', 'pending', now() - interval '15 days', now() - interval '1 hour')`;

    expect((await runDeletion(temp.sql)).erased).toBeGreaterThanOrEqual(1);
    expect(
      await temp.sql`SELECT id FROM portfolio_projects WHERE professional_id = ${pro.proId}`,
    ).toHaveLength(0);
    const marked = await temp.sql<{ deleted_at: Date | null }[]>`
      SELECT deleted_at FROM files WHERE id IN ${temp.sql(files)}`;
    expect(marked.every((f) => f.deleted_at !== null)).toBe(true);

    await runFilePurge(temp.sql, storage);
    expect(await temp.sql`SELECT id FROM files WHERE id IN ${temp.sql(files)}`).toHaveLength(0);
  });
});
