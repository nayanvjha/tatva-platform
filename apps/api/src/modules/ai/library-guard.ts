import { libraryAiRefusal, type AiUse, type AiUseRefusal } from '@tatva/ai';
import type { DbHandle } from '@tatva/db';
import { pgArray } from './sql-values';

/**
 * TC-15 (D-EV-06): which of these files are library assets the AI may not read for this use, with
 * the reason. A file that is not a library asset is not judged here (its owner rule stays where it
 * is). A library asset with no licence row is refused: no licence, no permission.
 */
export async function libraryAiRefusals(
  db: DbHandle,
  fileIds: readonly string[],
  use: AiUse,
): Promise<Map<string, AiUseRefusal>> {
  const out = new Map<string, AiUseRefusal>();
  if (fileIds.length === 0) return out;
  const rows = await db.sql<
    { file_id: string; allowed_ai_features: boolean | null; allowed_ai_training: boolean | null }[]
  >`
    SELECT la.file_id, l.allowed_ai_features, l.allowed_ai_training
      FROM library_assets la LEFT JOIN content_licences l ON l.id = la.licence_id
     WHERE la.file_id = ANY (${pgArray([...fileIds])}::uuid[])`;
  for (const r of rows) {
    const refusal = libraryAiRefusal(
      {
        allowed_ai_features: r.allowed_ai_features === true,
        allowed_ai_training: r.allowed_ai_training === true,
      },
      use,
    );
    if (refusal) out.set(r.file_id, refusal);
  }
  return out;
}
