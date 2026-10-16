import { readyImageSql, readyPortfolioImageCountSql } from './visibility';

/**
 * Runs one parameterised statement (`$1`, `$2`, ...) in the caller's transaction and returns its
 * rows. The worker passes postgres.js `tx.unsafe`; the API wraps its Drizzle transaction. This
 * keeps the portfolio hold rule in one place for both (D-P6-07).
 */
export type SqlRunner = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

/**
 * REQ-PRO-008 completeness items in their display order (contracts `MissingItem`; a test in the
 * API checks the two lists are the same).
 */
export const MISSING_ITEM_ORDER = [
  'business_name',
  'bio',
  'primary_category',
  'services',
  'localities',
  'portfolio_images',
  'verification_documents',
] as const;

export interface WithheldImage {
  projectId: string;
  projectTitle: string;
  professionalId: string;
  ownerUserId: string;
  /** The project's status before the rule ran. */
  priorStatus: string;
  /** True when the rule moved a published project to `held_for_review`. */
  held: boolean;
}

/**
 * The hold rule (SRS §13.3 rule 10, PORTFOLIO-013, addendum B4, D-P6-07): an image that stops
 * being shown (flagged by a moderator, or removed by staff) withholds only itself, unless its
 * project is published and no other ready image remains; then the project becomes
 * `held_for_review` and audit `portfolio.project_hold` is written (actor system, prior status,
 * the file). A draft or hidden project only withholds the image.
 *
 * With `moveCover`, a stored cover that points at this image moves to the next ready image by
 * `sort_order`, else null (staff remove; a flagged image may still be approved, so J-12 leaves
 * the cover and the read model skips it).
 *
 * The caller has already locked the project row (`FOR UPDATE`) and updated the file row, in that
 * order (the API's lock order). Returns null when the image or its project no longer exists.
 * Running it twice changes nothing more.
 */
export async function withholdPortfolioImage(
  run: SqlRunner,
  imageId: string,
  opts: { moveCover: boolean },
): Promise<WithheldImage | null> {
  const [row] = (await run(
    `SELECT pi.file_id, pp.id AS project_id, pp.title, pp.status::text AS status,
            pp.cover_image_id, pp.professional_id, pr.user_id
     FROM portfolio_images pi
     JOIN portfolio_projects pp ON pp.id = pi.project_id
     JOIN professionals pr ON pr.id = pp.professional_id
     WHERE pi.id = $1 AND pp.deleted_at IS NULL`,
    [imageId],
  )) as {
    file_id: string;
    project_id: string;
    title: string;
    status: string;
    cover_image_id: string | null;
    professional_id: string;
    user_id: string;
  }[];
  if (!row) return null;
  const others = (await run(
    `SELECT pi.id FROM portfolio_images pi
     JOIN files f ON f.id = pi.file_id
     WHERE pi.project_id = $1 AND pi.id <> $2 AND ${readyImageSql('pi', 'f')}
     ORDER BY pi.sort_order, pi.id`,
    [row.project_id, imageId],
  )) as { id: string }[];

  const held = row.status === 'published' && others.length === 0;
  if (held) {
    await run(`UPDATE portfolio_projects SET status = 'held_for_review' WHERE id = $1`, [
      row.project_id,
    ]);
    await run(
      `INSERT INTO audit_log (actor_type, action, entity_type, entity_id, before, after)
       VALUES ('system', 'portfolio.project_hold', 'portfolio_project', $1, $2::jsonb, $3::jsonb)`,
      [
        row.project_id,
        JSON.stringify({ status: row.status }),
        JSON.stringify({ status: 'held_for_review', file_id: row.file_id }),
      ],
    );
  }
  if (opts.moveCover && row.cover_image_id === imageId) {
    await run(`UPDATE portfolio_projects SET cover_image_id = $2 WHERE id = $1`, [
      row.project_id,
      others[0]?.id ?? null,
    ]);
  }
  return {
    projectId: row.project_id,
    projectTitle: row.title,
    professionalId: row.professional_id,
    ownerUserId: row.user_id,
    priorStatus: row.status,
    held,
  };
}

/**
 * Recomputes only the `portfolio_images` completeness item of one professional (D-P6-09,
 * D-P6-51): present while fewer than `limits.professional.min_onboarding_images` ready photos
 * exist across non-deleted projects. Every other item is kept as it is, in `MISSING_ITEM_ORDER`.
 * A missing setting keeps the item (fail closed). The API's full recompute
 * (`ProfessionalsService.refreshMissing`) gives the same answer for this item.
 */
export async function refreshPortfolioCompleteness(
  run: SqlRunner,
  professionalId: string,
): Promise<void> {
  await run(
    `UPDATE professionals pr SET profile_missing_items = ARRAY(
       SELECT t.item FROM unnest($2::text[]) WITH ORDINALITY AS t(item, ord)
       WHERE (t.item <> 'portfolio_images' AND t.item = ANY(pr.profile_missing_items))
          OR (t.item = 'portfolio_images' AND (${readyPortfolioImageCountSql('pr')} < (
                SELECT (s.value->>'min_onboarding_images')::int FROM settings s
                WHERE s.key = 'limits.professional')) IS NOT FALSE)
       ORDER BY t.ord)
     WHERE pr.id = $1`,
    [professionalId, `{${MISSING_ITEM_ORDER.join(',')}}`],
  );
}
