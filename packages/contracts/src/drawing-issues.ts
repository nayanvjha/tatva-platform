import type { PlanStatusStep } from './plan';
import { z } from './zod';

/**
 * Scenario 2 W1.09: a formal drawing issue. One saved plan version, issued as revision A, B, ...
 * ("For client approval"), kept as a file that never changes. The revision table and the client's
 * approval stamp (from the one approvals record, W0.04) are printed on the sheets. Tatva AI never
 * issues or approves.
 */
export const DrawingIssuePurpose = z.enum([
  'information',
  'client_approval',
  'professional_review',
  'construction',
]);
export type DrawingIssuePurpose = z.infer<typeof DrawingIssuePurpose>;

export const DRAWING_ISSUE_PURPOSE_LABELS: Readonly<Record<DrawingIssuePurpose, string>> = {
  information: 'For information',
  client_approval: 'For client approval',
  professional_review: 'For professional review',
  construction: 'For construction',
};

/** Statuses that allow "For construction" (professionally reviewed or higher). */
export const CONSTRUCTION_STATUSES: readonly PlanStatusStep[] = [
  'professionally_reviewed',
  'site_verified',
  'execution_approved',
];

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // A to Z without I and O: 24 letters.

/** The revision letter of the nth issue of a plan (1 is A): A..Z without I and O, then AA, AB... */
export function revisionLetter(sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError('sequence starts at 1');
  let n = sequence;
  let out = '';
  while (n > 0) {
    n -= 1;
    out = LETTERS[n % LETTERS.length] + out;
    n = Math.floor(n / LETTERS.length);
  }
  return out;
}

export const DrawingIssueRenderStatus = z.enum(['queued', 'preparing', 'ready', 'failed']);
export type DrawingIssueRenderStatus = z.infer<typeof DrawingIssueRenderStatus>;

export const CreateDrawingIssue = z
  .object({
    /** The saved version to issue; the plan's current version when absent. */
    version: z.number().int().min(1).optional(),
    purpose: DrawingIssuePurpose,
    paper: z.enum(['A4', 'A3']),
    levels: z.array(z.string().min(1).max(64)).max(20).optional(),
    schedules: z
      .object({
        doors: z.boolean(),
        windows: z.boolean(),
        furniture: z.boolean(),
        materials: z.boolean(),
      })
      .strict(),
    note: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type CreateDrawingIssue = z.infer<typeof CreateDrawingIssue>;

export const DrawingIssueApprovalState = z.enum(['none', 'approved', 'rejected', 'withdrawn']);
export type DrawingIssueApprovalState = z.infer<typeof DrawingIssueApprovalState>;

export const DrawingIssue = z
  .object({
    id: z.uuid(),
    plan_id: z.uuid(),
    version: z.number().int().min(1),
    revision: z.string(),
    purpose: DrawingIssuePurpose,
    note: z.string().nullable(),
    paper: z.enum(['A4', 'A3']),
    lint_summary: z.object({ errors: z.number().int(), warnings: z.number().int() }).strict(),
    status_at_issue: z.string(),
    issued_by: z.string(),
    render_status: DrawingIssueRenderStatus,
    approval: DrawingIssueApprovalState,
    /** The revision that replaced this one ("Superseded by C"); derived, never stored. */
    superseded_by: z.string().nullable(),
    created_at: z.string(),
    /** `GET /plans/{id}/issues/{issueId}` only: short-lived links to the issued and stamped files. */
    files: z
      .array(
        z
          .object({
            role: z.enum(['issued', 'stamped']),
            url: z.string(),
            page_count: z.number().int(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();
export type DrawingIssue = z.infer<typeof DrawingIssue>;

export const DrawingIssueList = z.object({ items: z.array(DrawingIssue).max(200) }).strict();
export type DrawingIssueList = z.infer<typeof DrawingIssueList>;
