import { normalisePhone, rightsCompleteness } from '@tatva/core';
import { Storage } from '@tatva/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from '../testing/temp-database';
import { SAMPLE_PHOTOS, SAMPLE_PROFESSIONALS } from './data';
import {
  assertSampleEnvironment,
  removeSampleContent,
  SAMPLE_RIGHTS,
  samplePhone,
  seedSampleContent,
} from './index';
import { applyStagingFeatures, parseStagingFeatures, sampleContentMode } from './staging';

type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let storage: Storage;
const TEST = { appEnv: 'test', allowTestDatabase: true } as const;

beforeAll(async () => {
  temp = await createTempDatabase();
  // The SeaweedFS S3 stand-in (pnpm local:up; a container in CI), as the API harness uses.
  storage = new Storage({
    APP_ENV: 'test',
    S3_PROVIDER: 'railway',
    S3_REGION: 'ap-south-1',
    S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
    S3_FORCE_PATH_STYLE: true,
    S3_PRIVATE_BUCKET: 'tatva-test-private',
    S3_MEDIA_BUCKET: 'tatva-test-media',
    S3_ACCESS_KEY_ID: 'tatva-local',
    S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
  });
  await storage.ensureBuckets();
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

describe('catalogue (D-FO-01)', () => {
  it('has about fifteen professionals over the main trades, DLF Phase 4 and Sector 56', () => {
    expect(SAMPLE_PROFESSIONALS.length).toBe(15);
    const trades = new Set(SAMPLE_PROFESSIONALS.map((p) => p.category));
    for (const t of [
      'interior-designers',
      'carpenters',
      'contractors',
      'electricians',
      'plumbers',
      'painters',
    ]) {
      expect(trades.has(t)).toBe(true);
    }
    const areas = new Set(SAMPLE_PROFESSIONALS.flatMap((p) => p.localities));
    expect(areas.has('dlf-phase-4')).toBe(true);
    expect(areas.has('sector-56')).toBe(true);
  });

  it('gives each professional 2 or 3 projects of 3 to 5 photos, never one photo twice', () => {
    for (const p of SAMPLE_PROFESSIONALS) {
      expect(p.slug.startsWith('sample-')).toBe(true);
      expect(p.bio.length).toBeLessThanOrEqual(400);
      expect(p.projects.length).toBeGreaterThanOrEqual(2);
      expect(p.projects.length).toBeLessThanOrEqual(3);
      const used = p.projects.flatMap((pr) => pr.photos);
      expect(new Set(used).size).toBe(used.length);
      for (const pr of p.projects) {
        expect(pr.photos.length).toBeGreaterThanOrEqual(3);
        expect(pr.photos.length).toBeLessThanOrEqual(5);
        expect(pr.description.length).toBeLessThanOrEqual(600);
        for (const name of pr.photos) expect(SAMPLE_PHOTOS[name]).toBeDefined();
      }
      expect(SAMPLE_PHOTOS[p.cover]).toBeDefined();
    }
  });

  it('uses phones the sign-in flow can never accept (D-FO-02)', () => {
    for (let i = 0; i < SAMPLE_PROFESSIONALS.length; i++) {
      const phone = samplePhone(i);
      expect(phone).toMatch(/^\+91[0-9]{10}$/); // users_phone_e164_ck accepts it
      expect(normalisePhone(phone)).toBeNull(); // POST /auth/otp/request refuses it
      expect(normalisePhone(phone.slice(3))).toBeNull();
    }
  });

  it('carries a complete Tatva-owned rights record (MB-6)', () => {
    expect(rightsCompleteness('tatva_owned', SAMPLE_RIGHTS)).toEqual({
      complete: true,
      missing: [],
    });
  });
});

describe('staging guard', () => {
  it('refuses every environment but staging, and test only with the explicit override', () => {
    expect(() => assertSampleEnvironment('staging')).not.toThrow();
    for (const env of ['production', 'local', 'development', 'test', '', undefined]) {
      expect(() => assertSampleEnvironment(env)).toThrow(/only on staging/);
    }
    expect(() => assertSampleEnvironment('production', { allowTestDatabase: true })).toThrow();
    expect(() => assertSampleEnvironment('test', { allowTestDatabase: true })).not.toThrow();
  });

  it('seed and remove throw outside staging before touching anything', async () => {
    await expect(seedSampleContent(temp.sql, storage, { appEnv: 'production' })).rejects.toThrow(
      /only on staging/,
    );
    await expect(removeSampleContent(temp.sql, storage, { appEnv: 'local' })).rejects.toThrow(
      /only on staging/,
    );
    const [n] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM professionals`;
    expect(n!.n).toBe(0);
  });
});

// Each seed encodes 120 photos into five rungs; under `pnpm check` every package tests at once, so
// these get more than the package's 30 s default.
const SEED_TIMEOUT = 240_000;

describe('seed, idempotency and remove', { timeout: SEED_TIMEOUT }, () => {
  it('writes verified, labelled samples whose photos reach Ideas', async () => {
    const r = await seedSampleContent(temp.sql, storage, TEST);
    expect(r).toMatchObject({ professionals: 15, created: 15 });
    expect(r.projects).toBe(SAMPLE_PROFESSIONALS.reduce((a, p) => a + p.projects.length, 0));

    const pros = await temp.sql<
      {
        slug: string;
        is_sample: boolean;
        verification_status: string;
        phone: string;
        status: string;
      }[]
    >`SELECT pr.slug, pr.is_sample, pr.verification_status::text, u.phone, u.status::text
        FROM professionals pr JOIN users u ON u.id = pr.user_id`;
    expect(pros).toHaveLength(15);
    expect(pros.every((p) => p.is_sample && p.verification_status === 'verified')).toBe(true);
    expect(pros.every((p) => p.status === 'active' && normalisePhone(p.phone) === null)).toBe(true);

    const files = await temp.sql<
      { n: number; bad: number; tatva: number; variants_ok: number }[]
    >`SELECT count(*)::int AS n,
             count(*) FILTER (WHERE NOT (scan_status = 'clean' AND moderation_status = 'approved'
                                         AND exif_stripped))::int AS bad,
             count(*) FILTER (WHERE source_kind = 'tatva_owned' AND rights IS NOT NULL)::int AS tatva,
             count(*) FILTER (WHERE variants ?& ARRAY['original','display','thumb','w400','w800']
                                AND variants_meta ? 'display')::int AS variants_ok
        FROM files`;
    expect(files[0]!.bad).toBe(0);
    expect(files[0]!.tatva).toBe(files[0]!.n);
    expect(files[0]!.variants_ok).toBe(files[0]!.n);
    expect(files[0]!.n).toBe(r.images + 15); // project photos plus one cover each

    const [ideas] = await temp.sql<{ n: number; samples: number }[]>`
      SELECT count(*)::int AS n, count(*) FILTER (WHERE is_sample)::int AS samples FROM ideas`;
    expect(ideas!.n).toBe(r.images);
    expect(ideas!.samples).toBe(r.images);

    // The stored rungs are readable from the bucket the public image route reads.
    const [one] = await temp.sql<
      { variants: Record<string, string> }[]
    >`SELECT variants FROM files LIMIT 1`;
    const bytes = await storage.read(one!.variants.w400!, 5_000_000);
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');

    const [search] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM portfolio_projects WHERE search_text LIKE '%sector 56%'`;
    expect(search!.n).toBeGreaterThan(0);
  });

  it('is idempotent: a second run adds nothing', async () => {
    const count = async () =>
      (
        await temp.sql<{ p: number; f: number; i: number }[]>`
          SELECT (SELECT count(*)::int FROM professionals) AS p, (SELECT count(*)::int FROM files) AS f,
                 (SELECT count(*)::int FROM portfolio_images) AS i`
      )[0];
    const before = await count();
    const r = await seedSampleContent(temp.sql, storage, TEST);
    expect(r).toEqual({ professionals: 15, created: 0, projects: 0, images: 0 });
    expect(await count()).toEqual(before);
  });

  it('never takes over a real professional that holds a sample slug', async () => {
    const [cat] = await temp.sql<
      { id: string }[]
    >`SELECT id FROM categories WHERE slug = 'painters'`;
    const [u] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, status) VALUES ('+919800002101', 'pending_consent') RETURNING id`;
    await temp.sql`
      INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
      VALUES (${u!.id}, 'sample-real-person', 'Real Person', ${cat!.id})`;
    const catalogue = [{ ...SAMPLE_PROFESSIONALS[0]!, slug: 'sample-real-person' }];
    await expect(seedSampleContent(temp.sql, storage, { ...TEST, catalogue })).rejects.toThrow(
      /real professional/,
    );
    await temp.sql`DELETE FROM professionals WHERE slug = 'sample-real-person'`;
    await temp.sql`DELETE FROM users WHERE id = ${u!.id}`;
  });

  it('removes every sample, its files and objects, and leaves real data alone', async () => {
    const [cat] = await temp.sql<
      { id: string }[]
    >`SELECT id FROM categories WHERE slug = 'painters'`;
    const [u] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, status) VALUES ('+919800002102', 'pending_consent') RETURNING id`;
    await temp.sql`
      INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
      VALUES (${u!.id}, 'real-painter', 'Real Painter', ${cat!.id})`;
    const [key] = await temp.sql<
      { k: string }[]
    >`SELECT variants->>'display' AS k FROM files LIMIT 1`;

    const r = await removeSampleContent(temp.sql, storage, TEST);
    expect(r.professionals).toBe(15);
    expect(r.objects).toBe(r.files * 5);
    const left = await temp.sql<{ slug: string }[]>`SELECT slug FROM professionals`;
    expect(left.map((l) => l.slug)).toEqual(['real-painter']);
    const [counts] = await temp.sql<{ f: number; u: number; ideas: number }[]>`
      SELECT (SELECT count(*)::int FROM files) AS f,
             (SELECT count(*)::int FROM users WHERE phone LIKE '+910000000%') AS u,
             (SELECT count(*)::int FROM ideas) AS ideas`;
    expect(counts).toEqual({ f: 0, u: 0, ideas: 0 });
    expect(await storage.head(key!.k)).toBeNull();
    expect(await removeSampleContent(temp.sql, storage, TEST)).toEqual({
      professionals: 0,
      files: 0,
      objects: 0,
    });
  });
});

describe('STAGING_FEATURES (D-FO-05)', () => {
  it('refuses non-feature keys, unlisted capabilities and bad names', () => {
    expect(parseStagingFeatures('features.ai,ai.capabilities.room_analysis')).toEqual([
      'features.ai',
      'ai.capabilities.room_analysis',
    ]);
    // Every capability is listed since TB-11 (D-TB-97); an unknown one is still refused.
    expect(() => parseStagingFeatures('ai.capabilities.invoice')).toThrow(/AI capability/);
    expect(() => parseStagingFeatures('ai.kill_switch')).toThrow(/keys only/);
    expect(() => parseStagingFeatures('moderation.image')).toThrow(/keys only/);
    expect(() => parseStagingFeatures('features.Canvas')).toThrow();
    expect(parseStagingFeatures(' features.canvas , features.boards,,features.canvas ')).toEqual([
      'features.canvas',
      'features.boards',
    ]);
    expect(parseStagingFeatures(undefined)).toEqual([]);
  });

  it('switches the listed settings on, staging only, and refuses unknown keys', async () => {
    const list = 'features.canvas,features.boards,features.canvas_prefs';
    await expect(applyStagingFeatures(temp.sql, list, { appEnv: 'production' })).rejects.toThrow(
      /only on staging/,
    );
    await expect(applyStagingFeatures(temp.sql, 'features.nope', TEST)).rejects.toThrow(
      /unknown settings/,
    );

    expect(await applyStagingFeatures(temp.sql, list, TEST)).toEqual(list.split(','));
    expect(await applyStagingFeatures(temp.sql, list, TEST)).toEqual([]); // already on
    const rows = await temp.sql<{ key: string; on: boolean }[]>`
      SELECT key, (value->>'enabled')::boolean AS on FROM settings
       WHERE key IN ('features.canvas', 'features.boards', 'features.canvas_prefs', 'features.ai')
       ORDER BY key`;
    expect(rows).toEqual([
      { key: 'features.ai', on: false },
      { key: 'features.boards', on: true },
      { key: 'features.canvas', on: true },
      { key: 'features.canvas_prefs', on: true },
    ]);
  });

  it('switches AI capabilities on whatever the routes say (EC-003 removed the fake-only rule)', async () => {
    const ai = 'features.ai,ai.capabilities.room_analysis';
    const read = async () => {
      const [row] = await temp.sql<{ ai: boolean; caps: Record<string, boolean> }[]>`
        SELECT (SELECT (value->>'enabled')::boolean FROM settings WHERE key = 'features.ai') AS ai,
               (SELECT value FROM settings WHERE key = 'ai.capabilities') AS caps`;
      return row;
    };
    const [routes] = await temp.sql<{ value: Record<string, unknown> }[]>`
      SELECT value FROM settings WHERE key = 'ai.routes'`;
    if (!routes) throw new Error('seed 014 rows missing');
    // D-EC-02: a real route no longer blocks the deploy; the fake adapter simply is not registered
    // on staging, and the app shows "not set up" until a real adapter and key exist.
    await temp.sql`UPDATE settings SET value = ${JSON.stringify({
      ...routes.value,
      room_analysis: { primary: 'gemini', model_id: 'm', region: 'asia-south1' },
    })}::jsonb WHERE key = 'ai.routes'`;
    expect(await read()).toEqual({
      ai: false,
      caps: {
        room_analysis: false,
        design_brief: false,
        room_redesign: false,
        moodboard: false,
        design_assistant: false,
        pro_brief: false,
        boq_draft: false,
        client_update: false,
        // DS-042 (seed 034): the four Studio switches, always off.
        plan_brief: false,
        plan_edit: false,
        plan_explain: false,
        plan_render: false,
        // ARD 03A (seed 053): the six engine switches, always off.
        reference_analysis: false,
        design_spec: false,
        room_edit: false,
        room_segment: false,
        design_turn: false,
        room_check: false,
        spatial_explain: false,
        // G-11 (seed 073): the four image engine switches, always off.
        image_generate: false,
        image_outpaint: false,
        image_enhance: false,
        image_upscale: false,
        // AI3-09 (seed 106): furniture specs, off.
        furniture_spec: false,
        // AHS-P02.7 (seed 120): furniture part model proposals, off.
        part_model: false,
      },
    });

    // The flag and the one listed capability go on, once, with an audit row each.
    expect(await applyStagingFeatures(temp.sql, ai, TEST)).toEqual(ai.split(','));
    expect(await applyStagingFeatures(temp.sql, ai, TEST)).toEqual([]);
    expect(await read()).toEqual({
      ai: true,
      caps: {
        room_analysis: true,
        design_brief: false,
        room_redesign: false,
        moodboard: false,
        design_assistant: false,
        pro_brief: false,
        boq_draft: false,
        client_update: false,
        // DS-042 (seed 034): the four Studio switches, always off.
        plan_brief: false,
        plan_edit: false,
        plan_explain: false,
        plan_render: false,
        // ARD 03A (seed 053): the six engine switches, always off.
        reference_analysis: false,
        design_spec: false,
        room_edit: false,
        room_segment: false,
        design_turn: false,
        room_check: false,
        spatial_explain: false,
        // G-11 (seed 073): the four image engine switches, always off.
        image_generate: false,
        image_outpaint: false,
        image_enhance: false,
        image_upscale: false,
        // AI3-09 (seed 106): furniture specs, off (the route is the fake adapter).
        furniture_spec: false,
        // AHS-P02.7 (seed 120): furniture part model proposals, off (the route is the fake adapter).
        part_model: false,
      },
    });
    const audits = await temp.sql<{ key: string }[]>`
      SELECT after->>'key' AS key FROM audit_log
       WHERE action = 'settings.staging_feature_on' AND after->>'key' IN ('features.ai', 'ai.capabilities.room_analysis')
       ORDER BY key`;
    expect(audits.map((a) => a.key)).toEqual(['ai.capabilities.room_analysis', 'features.ai']);
    await temp.sql`UPDATE settings SET value = ${JSON.stringify(routes.value)}::jsonb WHERE key = 'ai.routes'`;
  });

  it('reads SAMPLE_CONTENT strictly', () => {
    expect(sampleContentMode(undefined)).toBe('off');
    expect(sampleContentMode('off')).toBe('off');
    expect(sampleContentMode('on')).toBe('on');
    expect(sampleContentMode('remove')).toBe('remove');
    expect(() => sampleContentMode('yes')).toThrow();
  });
});
