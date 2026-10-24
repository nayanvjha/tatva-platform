import { sitemapCacheKey, SITEMAP_TTL_S } from '@tatva/db';
import { createTempDatabase } from '@tatva/db/testing';
import { keys, Storage } from '@tatva/storage';
import { Redis } from 'ioredis';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runLeadErasure } from '../src/jobs/lead-erasure';
import { runSitemapRefresh } from '../src/jobs/sitemap';
import { runSizesBackfill } from '../src/media/sizes-backfill';

/** P8 phase 3.4 worker jobs: J-18, the sitemap refresh and the derivative size backfill. */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let valkey: Redis;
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
let notice = '';
let owner = '';

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  // Valkey 8 is the worker's alone; API files share the others one at a time (D-P8-132).
  valkey = new Redis(`${process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380'}/8`);
  await valkey.flushdb();
  const [n] = await temp.sql<{ id: string }[]>`SELECT id FROM legal_notices LIMIT 1`;
  notice = n!.id;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000030', 'Asha', 'active', 'professional') RETURNING id`;
  owner = u!.id;
});
afterAll(async () => {
  await valkey?.quit();
  await temp?.drop();
});

describe('J-18 lead contact erasure (07 J-18, D-P8-45)', () => {
  it('erases contact fields 12 months after the last change unless converted, once', async () => {
    const sql = temp.sql;
    const insert = (age: string, converted: string | null) => sql<{ id: string }[]>`
      INSERT INTO leads (kind, name, phone, email, message, consent_notice_id, converted_user_id,
                         created_at, updated_at)
      VALUES ('contact', 'Ravi', '+919876543210', 'ravi@example.test', 'Please call', ${notice},
              ${converted}, now() - ${age}::interval, now() - ${age}::interval)
      RETURNING id`;
    const [old] = await insert('13 months', null);
    const [recent] = await insert('11 months', null);
    const [converted] = await insert('13 months', owner);
    expect(await runLeadErasure(sql)).toEqual({ erased: 1 });
    const rows = await sql<
      {
        id: string;
        name: string | null;
        phone: string | null;
        email: string | null;
        message: string | null;
        erased: boolean;
      }[]
    >`SELECT id, name, phone, email, message, erased_at IS NOT NULL AS erased FROM leads`;
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(old!.id)).toMatchObject({
      name: null,
      phone: null,
      email: null,
      message: null,
      erased: true,
    });
    expect(byId.get(recent!.id)).toMatchObject({ name: 'Ravi', erased: false });
    expect(byId.get(converted!.id)).toMatchObject({ name: 'Ravi', erased: false });
    expect(await runLeadErasure(sql)).toEqual({ erased: 0 });
  });
});

describe('sitemap refresh (SEO-007, SEO-009)', () => {
  it('caches only public profiles and projects with a public photo, for an hour', async () => {
    const sql = temp.sql;
    const [cat] = await sql<
      { id: string }[]
    >`SELECT id FROM categories WHERE status = 'active' LIMIT 1`;
    const pro = async (n: number, slug: string, status: string) => {
      const [u] = await sql<{ id: string }[]>`
        INSERT INTO users (phone, name, status, active_role)
        VALUES (${`+91980000004${n}`}, 'Pro', 'active', 'professional') RETURNING id`;
      const [p] = await sql<{ id: string }[]>`
        INSERT INTO professionals (user_id, slug, display_name, primary_category_id, verification_status,
                                   verified_at)
        VALUES (${u!.id}, ${slug}, 'Pro', ${cat!.id}, ${status},
                ${status === 'verified' ? new Date().toISOString() : null}::timestamptz) RETURNING id`;
      return { userId: u!.id, proId: p!.id };
    };
    const shown = await pro(1, 'shown-pro', 'verified');
    await pro(2, 'hidden-pro', 'pending');
    const project = async (title: string, moderation: string) => {
      const [f] = await sql<{ id: string }[]>`
        INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                           moderation_status, upload_completed_at)
        VALUES (${shown.userId}, 'portfolio', ${`k-${title}`}, 'image/jpeg', 10, 'clean', true,
                ${moderation}::moderation_status, now()) RETURNING id`;
      const [pp] = await sql<{ id: string }[]>`
        INSERT INTO portfolio_projects (professional_id, category_id, title, status, published_at,
                                        rights_confirmed_at)
        VALUES (${shown.proId}, ${cat!.id}, ${title}, 'published', now(), now()) RETURNING id`;
      await sql`INSERT INTO portfolio_images (project_id, file_id) VALUES (${pp!.id}, ${f!.id})`;
      return pp!.id;
    };
    const withPhoto = await project('kitchen', 'approved');
    await project('held', 'pending');

    const counts = await runSitemapRefresh(sql, valkey);
    expect(counts).toEqual({ listings: 0, professionals: 1, projects: 1 });
    const cached = JSON.parse((await valkey.get(sitemapCacheKey('professionals')))!) as {
      path: string;
    }[];
    expect(cached.map((e) => e.path)).toEqual(['/professionals/shown-pro']);
    const projects = JSON.parse((await valkey.get(sitemapCacheKey('projects')))!) as {
      path: string;
    }[];
    expect(projects.map((e) => e.path)).toEqual([`/professionals/shown-pro/work/${withPhoto}`]);
    const ttl = await valkey.ttl(sitemapCacheKey('professionals'));
    expect(ttl).toBeGreaterThan(SITEMAP_TTL_S - 10);

    // A suspension leaves the sitemap at the next refresh (SEO-009).
    await sql`UPDATE users SET status = 'suspended', suspended_at = now(), suspension_reason_code = 'other'
              WHERE id = ${shown.userId}`;
    expect(await runSitemapRefresh(sql, valkey)).toEqual({
      listings: 0,
      professionals: 0,
      projects: 0,
    });
  });
});

describe('derivative size backfill (D-P8-23)', () => {
  it('fills missing sizes from the stored derivatives, once', async () => {
    const sql = temp.sql;
    const [f] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                         moderation_status, upload_completed_at)
      VALUES (${owner}, 'cover', 'backfill-key', 'image/jpeg', 10, 'clean', true, 'approved', now())
      RETURNING id`;
    const id = f!.id;
    const jpeg = (w: number, h: number) =>
      sharp({ create: { width: w, height: h, channels: 3, background: '#8a5a2b' } })
        .jpeg()
        .toBuffer();
    const display = await jpeg(400, 300);
    const thumb = await jpeg(160, 120);
    await storage.write(keys.variant(id, 'display'), display, 'image/jpeg');
    await storage.write(keys.variant(id, 'thumb'), thumb, 'image/jpeg');
    const variants = {
      display: keys.variant(id, 'display'),
      thumb: keys.variant(id, 'thumb'),
      original: keys.variant(id, 'original'), // not stored: counted as unreadable
    };
    await sql`UPDATE files SET variants = ${JSON.stringify(variants)}::jsonb WHERE id = ${id}`;

    const first = await runSizesBackfill(sql, storage);
    expect(first).toMatchObject({ filled: 2, unreadable: 1 });
    const [row] = await sql<{ variants_meta: Record<string, unknown> }[]>`
      SELECT variants_meta FROM files WHERE id = ${id}`;
    expect(row!.variants_meta).toEqual({
      display: { w: 400, h: 300, bytes: display.length },
      thumb: { w: 160, h: 120, bytes: thumb.length },
    });
    expect((await runSizesBackfill(sql, storage)).filled).toBe(0);
  });
});
