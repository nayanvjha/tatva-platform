import type { CategoryRef, LocalityRef, ProfessionalCard } from '@tatva/contracts';
import { projectPublicSql, readyImageSql } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { publicImage, type PublicFile } from './images';

/** "Usually replies in" only after this many enquiries (DISCOVERY-007, REQ-PRO-012, SC-29). */
export const FIRST_REPLY_MIN_SAMPLE = 10;

interface CardRow {
  id: string;
  slug: string;
  display_name: string;
  business_name: string | null;
  years_experience: number | null;
  verified_at: string;
  first_reply_median_s: number | null;
  is_sample: boolean;
  categories: CategoryRef[] | null;
  localities: LocalityRef[] | null;
  own_cover: PublicFile | null;
  project_cover: PublicFile | null;
  project_title: string | null;
}

/** ISO 8601 in UTC with milliseconds, as every API instant (08 §1.16). */
export const isoSql = (column: string) =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/**
 * Card fields for public professionals, in the order of `ids` (DISCOVERY-007). The caller has
 * already applied the public scope; the cover is the professional's own cover when it is a clean,
 * approved image, else the cover of their latest public project (its chosen cover, or its first
 * ready image), else none. A category that needs a registration (Architect) shows only after the
 * COA check (MVP-D-059). Only public fields are read (PROFILE-017).
 */
export async function loadCards(
  sql: Sql,
  storage: Storage,
  ids: readonly string[],
): Promise<ProfessionalCard[]> {
  if (ids.length === 0) return [];
  const rows = await sql<CardRow[]>`
    SELECT pr.id, pr.slug, pr.display_name, pr.business_name, pr.years_experience, pr.is_sample,
           ${sql.unsafe(isoSql('pr.verified_at'))} AS verified_at,
           CASE WHEN pr.first_reply_sample_size >= ${FIRST_REPLY_MIN_SAMPLE}
                THEN pr.first_reply_median_s END AS first_reply_median_s,
           (SELECT json_agg(json_build_object('id', c.id, 'slug', c.slug, 'name', c.name)
                            ORDER BY (c.id = pr.primary_category_id) DESC, c.sort_order, c.name)
              FROM categories c
             WHERE c.status = 'active'
               AND (c.requires_registration IS NULL OR pr.coa_checked_at IS NOT NULL)
               AND (c.id = pr.primary_category_id
                 OR c.id IN (SELECT category_id FROM professional_categories
                             WHERE professional_id = pr.id))) AS categories,
           (SELECT json_agg(json_build_object('id', l.id, 'slug', l.slug, 'name', l.name)
                            ORDER BY l.sort_order, l.name)
              FROM localities l JOIN professional_localities pl ON pl.locality_id = l.id
             WHERE pl.professional_id = pr.id AND l.active) AS localities,
           (SELECT json_build_object('id', cf.id, 'variants', cf.variants, 'variants_meta', cf.variants_meta)
              FROM files cf
             WHERE cf.id = pr.cover_file_id AND cf.scan_status = 'clean' AND cf.exif_stripped
               AND cf.moderation_status = 'approved' AND cf.deleted_at IS NULL) AS own_cover,
           lp.file AS project_cover,
           lp.title AS project_title
    FROM professionals pr
    JOIN users u ON u.id = pr.user_id
    LEFT JOIN LATERAL (
      SELECT pp.title,
             json_build_object('id', f.id, 'variants', f.variants, 'variants_meta', f.variants_meta) AS file
        FROM portfolio_projects pp
        JOIN portfolio_images pi ON pi.project_id = pp.id
        JOIN files f ON f.id = pi.file_id
       WHERE pp.professional_id = pr.id
         AND ${sql.unsafe(projectPublicSql('pp', 'pr', 'u'))}
         AND ${sql.unsafe(readyImageSql('pi', 'f'))}
       ORDER BY pp.published_at DESC NULLS LAST, (pi.id = pp.cover_image_id) DESC, pi.sort_order,
                pi.id
       LIMIT 1) lp ON true
    WHERE pr.id = ANY(${ids as string[]}::uuid[])`;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const cards: ProfessionalCard[] = [];
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) continue;
    const categories = r.categories ?? [];
    const primary = categories[0];
    // A public professional always holds an active category (ownerPublicSql); skip if not.
    if (!primary) continue;
    const cover = r.own_cover
      ? await publicImage(storage, r.own_cover, 'display', `Work by ${r.display_name}`)
      : r.project_cover
        ? await publicImage(
            storage,
            r.project_cover,
            'display',
            `Work by ${r.display_name}: ${r.project_title ?? ''}`.replace(/: $/, ''),
          )
        : null;
    cards.push({
      id: r.id,
      slug: r.slug,
      display_name: r.display_name,
      business_name: r.business_name,
      primary_category: primary,
      categories,
      localities: r.localities ?? [],
      years_experience: r.years_experience,
      cover,
      verified_at: r.verified_at,
      first_reply_median_s: r.first_reply_median_s,
      is_sample: r.is_sample,
    });
  }
  return cards;
}
