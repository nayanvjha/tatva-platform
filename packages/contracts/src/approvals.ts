import { z } from './zod';
import { DesignApprovalScope } from './design-status';

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

/**
 * Scenario 2 W0.04, the unified approval record (migration 0093). One append-only row per human
 * decision on a subject at a version: an estimate, a plan quote, an execution approval, a room
 * redesign, or (through the generic route) a plan or studio design version. Tatva AI never makes
 * an approval. The lists match `@tatva/core` approvals.ts (an API test checks they agree).
 */
export const ApprovalSubjectKind = z.enum([
  'estimate',
  'plan_quote',
  'execution',
  'redesign',
  'plan_version',
  'design_version',
  /** Scenario 2 W1.09: a formal drawing issue (subject_version is its plan version). */
  'drawing_issue',
  /** Scenario 2 W3.02: a physical sample of a specification line (scope `material`, version 1). */
  'sample',
  /** Scenario 2 W4.04: the homeowner's confirm of an agreed milestone (scope `execution`). */
  'milestone',
  /** Scenario 2 W4.03: the homeowner's acceptance of handover, which closes the job (scope `execution`). */
  'handover',
]);
export type ApprovalSubjectKind = z.infer<typeof ApprovalSubjectKind>;
export const ApprovalScope = z.enum(['commercial', 'design', 'execution', 'material']);
export type ApprovalScope = z.infer<typeof ApprovalScope>;
export const ApprovalDecision = z.enum(['approved', 'rejected', 'withdrawn', 'superseded']);
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;
export const ApproverRole = z.enum(['homeowner', 'professional']);
export type ApproverRole = z.infer<typeof ApproverRole>;

/** One row of a project's Approvals history (`GET /home-projects/{id}/approvals`), newest first. */
export const Approval = z
  .object({
    id,
    home_project_id: id.nullable(),
    subject_kind: ApprovalSubjectKind,
    subject_id: id,
    subject_version: z.number().int().min(0),
    scope: ApprovalScope,
    decision: ApprovalDecision,
    approver_name: z.string().max(120),
    approver_role: ApproverRole,
    wording_version: z.string().max(40),
    /** SHA-256 of the canonical JSON of what was approved (64 hex). */
    content_hash: z.string().regex(/^[0-9a-f]{64}$/),
    /** The earlier row this one follows in the subject's chain, or null for the first. */
    supersedes_id: id.nullable(),
    /** Written later for a decision made before this record existed. */
    backfilled: z.boolean(),
    decided_at: isoInstant,
  })
  .strict();
export type Approval = z.infer<typeof Approval>;

export const ApprovalList = z.object({ data: z.array(Approval).max(200) }).strict();
export type ApprovalList = z.infer<typeof ApprovalList>;

/**
 * `POST /home-projects/{id}/approvals`: a person approves or rejects a plan or studio design version
 * in the project. The four existing flows keep their own routes. 409 APPROVAL_CONFLICT when a live
 * approval of that version by the same role exists; 409 APPROVAL_STALE when the version is not the
 * current one.
 */
export const ApprovalCreate = z
  .object({
    /** W1.09: `drawing_issue` (the homeowner only; `version` is the issue's plan version). */
    /** W3.02: `sample` (the project owner only; scope `material`, version 1). */
    subject_kind: z.enum(['plan_version', 'design_version', 'drawing_issue', 'sample']),
    subject_id: id,
    version: z.number().int().min(1),
    scope: z.enum(['design', 'material']),
    decision: z.enum(['approved', 'rejected']),
    wording_version: z.string().min(1).max(40),
    /**
     * AI3-10: a verified professional's approval of a studio design version names how far it
     * reaches (42/05 layer 6). Only with `design_version`, by the project's professional, while
     * `features.validation_records` is on; the wording version is then `design-scope-approve-v1`.
     * `structural` and `construction` also need `validation.production_approvers` (nobody by seed)
     * and at least one validation record of that version.
     */
    design_scope: DesignApprovalScope.optional(),
    /** AI3-10: the validation records of this design version the professional read. */
    validation_record_ids: z.array(id).min(1).max(50).optional(),
    /** W3.02: why a sample is rejected (required to reject a sample; kept on the sample record). */
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict()
  .refine((b) => (b.subject_kind === 'sample') === (b.scope === 'material'), {
    message: 'A sample is decided with the material scope, and only a sample is',
    path: ['scope'],
  })
  .refine((b) => b.subject_kind !== 'sample' || b.decision !== 'rejected' || !!b.reason, {
    message: 'Say why the sample is rejected',
    path: ['reason'],
  });
export type ApprovalCreate = z.infer<typeof ApprovalCreate>;
