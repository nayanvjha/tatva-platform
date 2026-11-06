import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runStudioColourFamilies } from '../src/jobs/studio-colour-families';

/** J-38 measured colour families (TC-4b, D-TC-69) on fixed dominant colours. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: { userId: string; proId: string; categoryId: string; studioCategoryId: string };
let n = 0;

beforeAll(async () => {
  temp = await createTempDatabase();
  const sql = temp.sql;
  const [cat] = await sql<{ id: string }[]>`
    SELECT id FROM categories WHERE status = 'active' ORDER BY slug LIMIT 1`;
  const [u] = await sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919803800001', 'Pro', 'active', 'professional') RETURNING id`;
  const [p] = await sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, primary_category_id, verification_status,
                               verified_at)
    VALUES (${u!.id}, 'colour-pro', 'Pro', ${cat!.id}, 'verified', now()) RETURNING id`;
  const [sc] = await sql<{ id: string }[]>`
    SELECT id FROM studio_categories WHERE slug = 'living-rooms'`;
  owner = { userId: u!.id, proId: p!.id, categoryId: cat!.id, studioCategoryId: sc!.id };
});
afterAll(async () => {
  await temp?.drop();
});

async function file(colours: { hex: string; weight: number }[]): Promise<string> {
  n += 1;
  const [f] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                       moderation_status, upload_completed_at)
    VALUES (${owner.userId}, 'portfolio', ${`j38-${n}`}, 'image/jpeg', 10, 'clean', true, 'approved', now())
    RETURNING id`;
  await temp.sql`INSERT INTO file_features (file_id, dominant_colours)
                 VALUES (${f!.id}, ${JSON.stringify(colours)}::jsonb)`;
  return f!.id;
}

/** A published idea design over an eligible photo with these colours. */
async function ideaDesign(
  colours: { hex: string; weight: number }[],
  status = 'published',
): Promise<string> {
  const fileId = await file(colours);
  const [pp] = await temp.sql<{ id: string }[]>`
    INSERT INTO portfolio_projects (professional_id, category_id, title, status, published_at,
                                    rights_confirmed_at)
    VALUES (${owner.proId}, ${owner.categoryId}, ${`Project ${n}`}, 'published', now(), now()) RETURNING id`;
  const [pi] = await temp.sql<{ id: string }[]>`
    INSERT INTO portfolio_images (project_id, file_id) VALUES (${pp!.id}, ${fileId}) RETURNING id`;
  await temp.sql`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, status, published_at)
    VALUES ('idea', ${pi!.id}, ${owner.studioCategoryId}, ${`Design ${n}`},
            ${status}::studio_design_status, ${status === 'draft' ? null : new Date().toISOString()})`;
  return fileId;
}

const measured = async (fileId: string) =>
  (
    await temp.sql<{ slug: string; share: number }[]>`
      SELECT t.slug::text AS slug, fc.share FROM file_colour_families fc JOIN tags t ON t.id = fc.tag_id
       WHERE fc.file_id = ${fileId} ORDER BY fc.share DESC, t.slug`
  ).map((r) => [r.slug, Number(r.share.toFixed(2))]);

describe('J-38 studio-colour-families', () => {
  it('sums shares per family, drops families below the floor, and only for published designs', async () => {
    const beigeWhite = await ideaDesign([
      { hex: '#e8d9c0', weight: 0.35 },
      { hex: '#d8c3a5', weight: 0.25 },
      { hex: '#ffffff', weight: 0.3 },
      { hex: '#1e1d1a', weight: 0.1 },
    ]);
    const draft = await ideaDesign([{ hex: '#ffffff', weight: 1 }], 'draft');
    const loose = await file([{ hex: '#ffffff', weight: 1 }]);

    const first = await runStudioColourFamilies(temp.sql);
    expect(first.files).toBe(1);
    expect(await measured(beigeWhite)).toEqual([
      ['beige', 0.6],
      ['white', 0.3],
    ]);
    expect(await measured(draft)).toEqual([]);
    expect(await measured(loose)).toEqual([]);

    // A re-run changes nothing and processes nothing new.
    const again = await runStudioColourFamilies(temp.sql);
    expect(again.files).toBe(0);
    expect(await measured(beigeWhite)).toEqual([
      ['beige', 0.6],
      ['white', 0.3],
    ]);
  });

  it('measures a library design file and recomputes a file whose features changed', async () => {
    const libFile = await file([{ hex: '#9e9e9e', weight: 1 }]);
    await temp.sql`
      INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
      VALUES ('licensed', ${libFile}, ${owner.studioCategoryId}, 'A library design',
              '{"label":"tatva_editorial"}'::jsonb, 'published', now())`;
    await runStudioColourFamilies(temp.sql);
    expect(await measured(libFile)).toEqual([['grey', 1]]);

    await new Promise((r) => setTimeout(r, 10));
    await temp.sql`UPDATE file_features SET dominant_colours = '[{"hex":"#000000","weight":1}]'::jsonb
                   WHERE file_id = ${libFile}`;
    const run = await runStudioColourFamilies(temp.sql);
    expect(run.files).toBeGreaterThanOrEqual(1);
    expect(await measured(libFile)).toEqual([['black', 1]]);
  });

  it('skips inactive colour families and removes their rows', async () => {
    const olive = await ideaDesign([{ hex: '#757a3a', weight: 1 }]);
    await runStudioColourFamilies(temp.sql);
    expect(await measured(olive)).toEqual([['olive', 1]]);
    await temp.sql`UPDATE tags SET status = 'inactive' WHERE kind = 'colour_family' AND slug = 'olive'`;
    try {
      const run = await runStudioColourFamilies(temp.sql);
      expect(run.retired).toBe(1);
      // Olive is gone; the colour now goes to the nearest active family, which is not olive.
      await temp.sql`UPDATE file_features SET updated_at = now() WHERE file_id = ${olive}`;
      await runStudioColourFamilies(temp.sql);
      const now = await measured(olive);
      expect(now.map(([slug]) => slug)).not.toContain('olive');
      expect(now).toHaveLength(1);
    } finally {
      await temp.sql`UPDATE tags SET status = 'active' WHERE kind = 'colour_family' AND slug = 'olive'`;
    }
  });

  it('walks every due file in batches', async () => {
    const many = [];
    for (let i = 0; i < 5; i += 1) many.push(await ideaDesign([{ hex: '#ffffff', weight: 1 }]));
    const run = await runStudioColourFamilies(temp.sql, 2);
    expect(run.files).toBeGreaterThanOrEqual(5);
    for (const f of many) expect(await measured(f)).toEqual([['white', 1]]);
  });
});
