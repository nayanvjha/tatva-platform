import { FeatureSwitchSetting } from '@tatva/contracts';
import type { Sql } from 'postgres';
import { systemLibraryMove } from './library-moves';

/**
 * J-34 licence review sweep (21/07 section 9.4), registered on the maintenance queue and disabled:
 * while `features.licensed_content` is off (OD-01 default (a)) it exits at once and touches
 * nothing. When OD-01 option B is signed, it holds every licensed file whose `review_due_at` has
 * passed (`flagged`, never public) until staff re-verify the licence at its source and save the
 * rights record again (`docs/content/licensed-ingestion.md`). It never fetches a page or an image.
 *
 * Track C Part 3 (TC3.4, D-TC-50): when on, it also sends every approved or published library
 * asset whose licence `review_due_at` has passed back to `under_review` (its design hidden in the
 * same transaction), so staff re-verify the licence before members see it again.
 */
export const LICENCE_REVIEW_JOB = 'licence-review-sweep';

export interface LicenceReviewResult {
  skipped?: 'disabled';
  held: number;
  /** Library assets sent back to review (only when the switch is on). */
  reviewed?: number;
}

export async function runLicenceReview(sql: Sql): Promise<LicenceReviewResult> {
  const [row] = await sql<{ value: unknown }[]>`
    SELECT value FROM settings WHERE key = 'features.licensed_content'`;
  const flag = FeatureSwitchSetting.safeParse(row?.value);
  if (!flag.success || !flag.data.enabled) return { skipped: 'disabled', held: 0 };
  const held = await sql<{ id: string }[]>`
    UPDATE files SET moderation_status = 'flagged'
     WHERE source_kind = 'licensed' AND deleted_at IS NULL
       AND moderation_status IN ('approved', 'pending')
       AND (rights->>'review_due_at')::timestamptz < now()
    RETURNING id`;
  for (const f of held) {
    await sql`
      INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after)
      VALUES ('system', 'licence.review_due', 'file', ${f.id}, '{"held":true}'::jsonb)`;
  }
  const due = await sql<{ id: string }[]>`
    SELECT a.id FROM library_assets a JOIN content_licences l ON l.id = a.licence_id
     WHERE a.status IN ('approved', 'published') AND l.review_due_at <= now()
     ORDER BY a.id`;
  let reviewed = 0;
  for (const { id } of due) {
    const moved = await sql.begin((tx) =>
      systemLibraryMove(tx, id, 'under_review', 'The licence review date has passed (J-34)'),
    );
    if (moved.ok) reviewed += 1;
  }
  return { held: held.length, reviewed };
}
