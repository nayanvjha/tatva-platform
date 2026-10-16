import { schema } from '@tatva/db';
import { and, eq, inArray } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';
import type { CaseRow } from './verification-reads';

/**
 * Re-review of a verified professional's sensitive details (VERIFY-021, D-P7-17). Plain
 * functions over a transaction so the professionals module can open a case without depending on
 * the verification module (which depends on it).
 *
 * Guarded: business name, GSTIN, COA number, the primary category and adding a category that needs
 * COA registration. The change waits in `proposed_changes` (`{ field: { from, to } }`) on the one
 * open `re_review` case; the public value stays until ops verify it. Edits made while the
 * professional is not verified apply at once.
 */
export const GUARDED_PROFILE_FIELDS = ['business_name', 'gstin', 'coa_registration_no'] as const;
export type GuardedProfileField = (typeof GUARDED_PROFILE_FIELDS)[number];

/** A categories change as it is applied: the full requested set. */
export interface CategorySet {
  primary_category_id: string;
  additional_category_ids: string[];
}

export interface ProposedChange<T = unknown> {
  from: T;
  to: T;
}
export type ProposedChanges = Partial<
  Record<GuardedProfileField, ProposedChange<string | null>> &
    Record<'primary_category' | 'coa_category', ProposedChange<CategorySet>>
>;

const HOUR_MS = 3_600_000;

/**
 * Opens a re-review case for the changes, or adds them to the open one (a later edit of the same
 * field replaces the earlier proposal). A case sent back for more goes back to `pending` with a new
 * clock, as a resubmit does. Writes the `change_submitted` history row. Returns the case so the
 * caller can enqueue J-08 after commit. The professional row must be locked by the caller.
 */
export async function proposeChanges(
  tx: Tx,
  input: {
    professionalId: string;
    changes: ProposedChanges;
    requirementsVersion: string;
    slaHours: number;
  },
): Promise<CaseRow> {
  const now = new Date();
  const slaDueAt = new Date(now.getTime() + input.slaHours * HOUR_MS);
  const [open] = await tx
    .select()
    .from(schema.verificationCases)
    .where(
      and(
        eq(schema.verificationCases.professionalId, input.professionalId),
        inArray(schema.verificationCases.status, ['pending', 'needs_more']),
      ),
    )
    .for('update');
  let row: CaseRow;
  if (open) {
    if (open.kind !== 're_review') throw new Error('a verified professional has an initial case');
    const merged: Record<string, unknown> = { ...(open.proposedChanges ?? {}), ...input.changes };
    // Keep the first "from" of a field changed twice: that is what is public.
    for (const [field, change] of Object.entries(input.changes)) {
      const before = (open.proposedChanges ?? {})[field] as ProposedChange | undefined;
      if (before && change) merged[field] = { from: before.from, to: change.to };
    }
    const reopened = open.status === 'needs_more';
    [row] = (await tx
      .update(schema.verificationCases)
      .set({
        proposedChanges: merged,
        ...(reopened ? { status: 'pending', submittedAt: now, slaDueAt, slaAlertedAt: null } : {}),
      })
      .where(eq(schema.verificationCases.id, open.id))
      .returning()) as [CaseRow];
  } else {
    [row] = (await tx
      .insert(schema.verificationCases)
      .values({
        professionalId: input.professionalId,
        kind: 're_review',
        status: 'pending',
        requirementsVersion: input.requirementsVersion,
        proposedChanges: input.changes,
        submittedAt: now,
        slaDueAt,
      })
      .returning()) as [CaseRow];
  }
  await tx.insert(schema.verificationEvents).values({
    professionalId: input.professionalId,
    caseId: row.id,
    kind: 'change_submitted',
  });
  return row;
}

/** The field a re-review is about, for NTF-49 and NTF-50 (the first guarded key present). */
export function proposedField(changes: Record<string, unknown> | null): string | null {
  if (!changes) return null;
  const order = [...GUARDED_PROFILE_FIELDS, 'primary_category', 'coa_category'];
  return order.find((f) => f in changes) ?? null;
}
