import { FeatureSwitchSetting } from '@tatva/contracts';
import type { Sql } from 'postgres';

/**
 * J-34 licence review sweep (21/07 section 9.4), registered on the maintenance queue and disabled:
 * while `features.licensed_content` is off (OD-01 default (a)) it exits at once and touches
 * nothing. When OD-01 option B is signed, it holds every licensed file whose `review_due_at` has
 * passed (`flagged`, never public) until staff re-verify the licence at its source and save the
 * rights record again (`docs/content/licensed-ingestion.md`). It never fetches a page or an image.
 */
export const LICENCE_REVIEW_JOB = 'licence-review-sweep';

export interface LicenceReviewResult {
  skipped?: 'disabled';
  held: number;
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
  return { held: held.length };
}
