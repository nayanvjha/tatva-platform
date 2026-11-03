import { Storage } from '@tatva/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from '../testing/temp-database';
import { SampleContentRefused, seedSampleContent } from './index';
import { removeStudioSeed, SEED_SUMMARY, seedCategoryFor, seedStudioDesigns } from './studio';

/** Design Studio seed designs (28-DESIGN-STUDIO, DS-07) over the real staging sample content. */

type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
const TEST = { appEnv: 'test', allowTestDatabase: true } as const;

beforeAll(async () => {
  temp = await createTempDatabase();
  // The SeaweedFS S3 stand-in (pnpm local:up; a container in CI), as the sample-content test uses.
  const storage = new Storage({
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
  await seedSampleContent(temp.sql, storage, TEST);
}, 180_000);
afterAll(async () => {
  await temp?.drop();
});

describe('studio seed designs (DS-07)', () => {
  it('refuses to run outside staging', async () => {
    await expect(seedStudioDesigns(temp.sql, { appEnv: 'production' })).rejects.toThrow(
      SampleContentRefused,
    );
    await expect(seedStudioDesigns(temp.sql, { appEnv: 'development' })).rejects.toThrow(
      SampleContentRefused,
    );
    // A test database still needs the explicit flag.
    await expect(seedStudioDesigns(temp.sql, { appEnv: 'test' })).rejects.toThrow(
      SampleContentRefused,
    );
    await expect(removeStudioSeed(temp.sql, { appEnv: 'production' })).rejects.toThrow(
      SampleContentRefused,
    );
  });

  it('maps rooms to categories, and a mandir or pooja caption to Pooja corners', () => {
    expect(seedCategoryFor('kitchen', 'Olive kitchen')).toBe('modular-kitchens');
    expect(seedCategoryFor('master_bedroom', null)).toBe('bedrooms');
    expect(seedCategoryFor('living', 'Evening living room with a mandir niche')).toBe(
      'pooja-corners',
    );
    expect(seedCategoryFor('other', 'Carpenter at work')).toBeNull();
    expect(seedCategoryFor(null, null)).toBeNull();
  });

  it('writes published, marked seed designs over sample photos only, once', async () => {
    const first = await seedStudioDesigns(temp.sql, TEST);
    expect(first.created).toBeGreaterThan(0);
    expect(first.created).toBeLessThanOrEqual(first.candidates);
    const rows = await temp.sql<
      { is_seed: boolean; status: string; summary: string; is_sample: boolean; source: string }[]
    >`
      SELECT d.is_seed, d.status::text, d.summary, pr.is_sample, f.source_kind AS source
        FROM studio_designs d
        JOIN portfolio_images pi ON pi.id = d.portfolio_image_id
        JOIN portfolio_projects pp ON pp.id = pi.project_id
        JOIN professionals pr ON pr.id = pp.professional_id
        JOIN files f ON f.id = pi.file_id`;
    expect(rows).toHaveLength(first.created);
    for (const r of rows) {
      expect(r).toEqual({
        is_seed: true,
        status: 'published',
        summary: SEED_SUMMARY,
        is_sample: true,
        source: 'tatva_owned',
      });
    }
    // The pooja category is filled from the mandir caption.
    const [pooja] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM studio_designs d JOIN studio_categories c ON c.id = d.category_id
       WHERE c.slug = 'pooja-corners'`;
    expect(pooja!.n).toBeGreaterThan(0);
    // Idempotent.
    expect((await seedStudioDesigns(temp.sql, TEST)).created).toBe(0);
  });

  it('builds the search text of every seed design with the shared builder (TC2.3, D-TC-13)', async () => {
    const [n] = await temp.sql<{ total: number; built: number }[]>`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE d.search_text = studio_search_text(d.id))::int AS built
        FROM studio_designs d`;
    expect(n!.total).toBeGreaterThan(0);
    expect(n!.built).toBe(n!.total);
  });

  it('every seed design is readable through the ideas view', async () => {
    const [n] = await temp.sql<{ total: number; visible: number }[]>`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ideas i WHERE i.idea_id = d.portfolio_image_id))::int AS visible
        FROM studio_designs d`;
    expect(n!.visible).toBe(n!.total);
  });

  it('removes only seed designs', async () => {
    const before = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM studio_designs`;
    expect(await removeStudioSeed(temp.sql, TEST)).toBe(before[0]!.n);
    const [after] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM studio_designs`;
    expect(after!.n).toBe(0);
  });
});
