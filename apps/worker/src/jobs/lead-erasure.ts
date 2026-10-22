import type { Sql } from 'postgres';

/**
 * J-18 lead contact erasure (07 J-18, D-P8-45; daily): name, phone, email and message are
 * removed 12 months after a lead last changed, unless it became an account. The row stays
 * (kind, category, locality, source, status) with `erased_at` set (`leads_erased_ck`).
 */
export const LEAD_ERASURE_JOB = 'j18-lead-erasure';

export async function runLeadErasure(sql: Sql): Promise<{ erased: number }> {
  const result = await sql`
    UPDATE leads
       SET name = NULL, phone = NULL, email = NULL, message = NULL, erased_at = now()
     WHERE erased_at IS NULL AND converted_user_id IS NULL
       AND updated_at < now() - interval '12 months'`;
  return { erased: result.count };
}
