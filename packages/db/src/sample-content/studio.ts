import type { Sql, TransactionSql } from 'postgres';
import { assertSampleEnvironment, type GuardOptions } from './index';

/**
 * Staging seed designs for the Design Studio (28-DESIGN-STUDIO, DS-07). Each published photo of a
 * labelled sample professional becomes one published studio design with `is_seed = true`, which
 * the app shows with the "Sample" tag. The photo stays the sample's Tatva-owned file with its full
 * rights record (`SAMPLE_RIGHTS`); nothing is copied or relabelled.
 *
 * Same hard guard as the sample content: every entry point throws unless `APP_ENV` is `staging`
 * (tests pass `{ allowTestDatabase: true }` with `APP_ENV=test`). Idempotent: one design per photo
 * (`studio_designs_image_uq`), so a second run adds nothing.
 */

/** The Studio category for a sample photo's room; a pooja word in the caption wins. */
export const SEED_CATEGORY_BY_ROOM: Readonly<Record<string, string>> = {
  living: 'living-rooms',
  bedroom: 'bedrooms',
  master_bedroom: 'bedrooms',
  kids_bedroom: 'bedrooms',
  kitchen: 'modular-kitchens',
  dining: 'dining',
  bathroom: 'bathrooms',
  balcony: 'balconies',
  study: 'study-and-work',
  pooja: 'pooja-corners',
};

/** Shown on every seed design: says plainly what it is (DS-07). */
export const SEED_SUMMARY =
  "Sample design for staging, from Tatva's own photo library. Not a real client's home.";

export function seedCategoryFor(room: string | null, caption: string | null): string | null {
  if (caption && /\b(mandir|pooja|puja)\b/i.test(caption)) return 'pooja-corners';
  return room ? (SEED_CATEGORY_BY_ROOM[room] ?? null) : null;
}

export interface StudioSeedResult {
  candidates: number;
  created: number;
}

/** Writes one seed design per sample photo that has a Studio category; returns what it did. */
export async function seedStudioDesigns(
  sql: Sql,
  opts: GuardOptions & { appEnv?: string } = {},
): Promise<StudioSeedResult> {
  assertSampleEnvironment(opts.appEnv ?? process.env.APP_ENV, opts);
  return sql.begin(async (tx: TransactionSql) => {
    const photos = await tx<
      { id: string; room: string | null; caption: string | null; title: string; n: number }[]
    >`
      SELECT pi.id, COALESCE(pi.room_type, pp.room_type)::text AS room, pi.caption, pp.title,
             row_number() OVER (ORDER BY pp.published_at DESC, pi.sort_order, pi.id)::int AS n
        FROM portfolio_images pi
        JOIN portfolio_projects pp ON pp.id = pi.project_id
        JOIN professionals pr ON pr.id = pp.professional_id
       WHERE pr.is_sample AND pp.status = 'published' AND pp.published_at IS NOT NULL
         AND (pi.pair_role IS NULL OR pi.pair_role = 'after')`;
    const categories = new Map(
      (
        await tx<{ id: string; slug: string }[]>`
          SELECT id, slug::text AS slug FROM studio_categories WHERE status = 'active'`
      ).map((c) => [c.slug, c.id]),
    );
    let created = 0;
    for (const p of photos) {
      const slug = seedCategoryFor(p.room, p.caption);
      const categoryId = slug ? categories.get(slug) : undefined;
      if (!categoryId) continue;
      const title = (p.caption ?? p.title).slice(0, 80);
      if (title.length < 3) continue;
      // Spread the publication times so the seed feed has a stable newest-first order.
      const rows = await tx<{ id: string }[]>`
        INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary, is_seed,
                                    status, published_at)
        VALUES ('idea', ${p.id}, ${categoryId}, ${title}, ${SEED_SUMMARY}, true, 'published',
                now() - make_interval(mins => ${p.n}))
        ON CONFLICT (portfolio_image_id) WHERE portfolio_image_id IS NOT NULL DO NOTHING
        RETURNING id`;
      // The one search text builder (0028, D-TC-13), as curation writes use it.
      for (const r of rows) {
        await tx`UPDATE studio_designs SET search_text = studio_search_text(${r.id}::uuid) WHERE id = ${r.id}`;
      }
      created += rows.length;
    }
    return { candidates: photos.length, created };
  });
}

/** Deletes every seed design (the photos stay; `removeSampleContent` removes those). */
export async function removeStudioSeed(
  sql: Sql,
  opts: GuardOptions & { appEnv?: string } = {},
): Promise<number> {
  assertSampleEnvironment(opts.appEnv ?? process.env.APP_ENV, opts);
  const rows = await sql`DELETE FROM studio_designs WHERE is_seed RETURNING id`;
  return rows.length;
}
