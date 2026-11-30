import { libraryAiRefusal, type AiUse, type AiUseRefusal } from '@tatva/ai';
import type { DbHandle } from '@tatva/db';
import { pgArray } from './sql-values';

/**
 * TC-15 (D-EV-06), read through `asset_rights_v` since Scenario 2 W0.06 (AC-09): which of these
 * files are licence-held assets (library images, design assets, finish maps) the Tatva AI may not
 * read for this use, with the reason. Catalogue product photos keep their EC-010 rule (D-EC-1002:
 * a photo whose permission allows changes, read from the same view as `edit_or_transform`), since
 * permissions record no Tatva AI use column yet. A file the view does not hold is not
 * judged here (its owner rule stays where it is). A held file is allowed only when one of its rights
 * rows allows Tatva AI use and is in force; training needs `ai_training` on that row as well. A
 * library asset with no licence still has its view row, all false: no licence, no permission.
 */
export async function libraryAiRefusals(
  db: DbHandle,
  fileIds: readonly string[],
  use: AiUse,
): Promise<Map<string, AiUseRefusal>> {
  const out = new Map<string, AiUseRefusal>();
  if (fileIds.length === 0) return out;
  const rows = await db.sql<{ file_id: string; ai_use: boolean; ai_training: boolean }[]>`
    SELECT r.file_id, bool_or(r.ai_use AND r.current) AS ai_use,
           bool_or(r.ai_use AND r.ai_training AND r.current) AS ai_training
      FROM asset_rights_v r
     WHERE r.file_id = ANY (${pgArray([...fileIds])}::uuid[])
       AND r.store IN ('library_assets', 'design_assets', 'catalogue_finish_maps')
     GROUP BY r.file_id`;
  for (const r of rows) {
    const refusal = libraryAiRefusal(
      { allowed_ai_features: r.ai_use === true, allowed_ai_training: r.ai_training === true },
      use,
    );
    if (refusal) out.set(r.file_id, refusal);
  }
  return out;
}
