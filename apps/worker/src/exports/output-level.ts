import { outputLevel, type OutputLevelResult } from '@tatva/contracts';
import type { Sql } from 'postgres';

/**
 * W1.01: the output level of one saved plan version, from its status and whether a professional's
 * approval of that exact version is recorded (W0.04 `approvals`, not superseded). Printed on the
 * sheets and stored on the export row at issue time.
 */
export async function planVersionLevel(
  sql: Sql,
  planId: string,
  version: number,
  status: string | null,
): Promise<OutputLevelResult> {
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM approvals a
       WHERE a.subject_kind = 'plan_version' AND a.subject_id = ${planId}
         AND a.subject_version = ${version} AND a.approver_role = 'professional'
         AND a.decision = 'approved'
         AND NOT EXISTS (SELECT 1 FROM approvals b WHERE b.supersedes_id = a.id)
    ) AS ok`;
  return outputLevel({ planStatus: status, hasApproval: row?.ok === true });
}
