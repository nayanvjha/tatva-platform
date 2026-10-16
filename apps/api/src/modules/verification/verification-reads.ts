import type { VerificationDocType } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';

/**
 * Small verification reads shared with other modules (the professionals self view and its
 * completeness list) without a module cycle: plain functions over a runner, no injection.
 */
export type Runner = DbHandle['db'] | Tx;
export type CaseRow = typeof schema.verificationCases.$inferSelect;
export type DocumentRow = typeof schema.verificationDocuments.$inferSelect;

/** The professional's latest case of either kind (newest submission first), or null. */
export async function latestCase(runner: Runner, professionalId: string): Promise<CaseRow | null> {
  const [row] = await runner
    .select()
    .from(schema.verificationCases)
    .where(eq(schema.verificationCases.professionalId, professionalId))
    .orderBy(desc(schema.verificationCases.createdAt), desc(schema.verificationCases.id))
    .limit(1);
  return row ?? null;
}

/**
 * Whether verification still belongs on the completeness list (D-P7-41): it leaves once an
 * initial case is in review, sent back or verified, and while the professional is verified or
 * suspended. A rejected or withdrawn case puts it back.
 */
export async function verificationStillMissing(
  runner: Runner,
  professionalId: string,
  verificationStatus: string,
): Promise<boolean> {
  if (verificationStatus === 'verified' || verificationStatus === 'suspended') return false;
  const [open] = await runner
    .select({ id: schema.verificationCases.id })
    .from(schema.verificationCases)
    .where(
      and(
        eq(schema.verificationCases.professionalId, professionalId),
        inArray(schema.verificationCases.status, ['pending', 'needs_more', 'verified']),
      ),
    )
    .limit(1);
  return !open;
}

/**
 * Document types checked for the public facts (H-33 in P8): the accepted documents of every
 * verified case. Empty unless the professional is verified now. Types only, never numbers.
 */
export async function checkedDocTypes(
  runner: Runner,
  professionalId: string,
  verificationStatus: string,
): Promise<VerificationDocType[]> {
  if (verificationStatus !== 'verified') return [];
  const rows = await runner
    .selectDistinct({ docType: schema.verificationDocuments.docType })
    .from(schema.verificationDocuments)
    .innerJoin(
      schema.verificationCases,
      eq(schema.verificationCases.id, schema.verificationDocuments.caseId),
    )
    .where(
      and(
        eq(schema.verificationCases.professionalId, professionalId),
        eq(schema.verificationCases.status, 'verified'),
        eq(schema.verificationDocuments.status, 'accepted'),
      ),
    );
  return rows.map((r) => r.docType as VerificationDocType).sort();
}

/**
 * The FD-1 first project (D-P7-05, D-P7-59): the non-deleted project, not removed by Tatva,
 * with the most attached photos, draft or published. "Attached" is the P-05 counting rule
 * (P6 addendum B1): checking, waiting for review or ready; held, removed and blocked photos do
 * not count.
 */
export async function firstProjectPhotos(runner: Runner, professionalId: string): Promise<number> {
  const rows = await runner.execute<{ n: number }>(sql`
    SELECT count(pi.id)::int AS n
      FROM portfolio_projects pp
      LEFT JOIN portfolio_images pi ON pi.project_id = pp.id
       AND pi.moderation_hidden_at IS NULL
       AND EXISTS (SELECT 1 FROM files f WHERE f.id = pi.file_id AND f.deleted_at IS NULL
                     AND f.scan_status <> 'blocked'
                     AND f.moderation_status NOT IN ('removed', 'flagged'))
     WHERE pp.professional_id = ${professionalId}
       AND pp.deleted_at IS NULL
       AND pp.moderation_hidden_at IS NULL
     GROUP BY pp.id
     ORDER BY n DESC
     LIMIT 1`);
  return Number(rows[0]?.n ?? 0);
}
