/**
 * Scenario 2 W0.04, the unified approval record: the one canonical form of what a person approved.
 * The API (each approval flow) and the worker (the backfill of older decisions) build the snapshot
 * here, from the frozen source rows, and hash `canonicalJson(snapshot)` with SHA-256, so a live
 * approval and a backfilled one of the same subject give the same `content_hash`.
 *
 * Every value is normalised here: ids lower case, versions and amounts integers, timestamps never
 * included (drivers return them as strings or as Dates). Pure functions; no hashing here, so the
 * package stays usable in the browser (the API and worker hash with node:crypto).
 */

/** Sorted keys, no spaces, `undefined` dropped; arrays keep their order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export const APPROVAL_SUBJECT_KINDS = [
  'estimate',
  'plan_quote',
  'execution',
  'redesign',
  'plan_version',
  'design_version',
  // Scenario 2 W1.09: a formal drawing issue.
  'drawing_issue',
  // Scenario 2 W3.02: a physical sample of a specification line (scope `material`).
  'sample',
  // Scenario 2 W4.04: the homeowner's confirm of an agreed milestone (scope `execution`).
  'milestone',
  // Scenario 2 W4.03: the homeowner's acceptance of handover, which closes the job (scope `execution`).
  'handover',
] as const;
export type ApprovalSubjectKind = (typeof APPROVAL_SUBJECT_KINDS)[number];

export const APPROVAL_SCOPES = ['commercial', 'design', 'execution', 'material'] as const;
export type ApprovalScope = (typeof APPROVAL_SCOPES)[number];

export const APPROVAL_DECISIONS = ['approved', 'rejected', 'withdrawn', 'superseded'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export const APPROVER_ROLES = ['homeowner', 'professional'] as const;
export type ApproverRole = (typeof APPROVER_ROLES)[number];

/** What `deletion.ts` writes over an erased approver's name (the freeze trigger allows only this). */
export const APPROVAL_FORMER_MEMBER = 'Former Tatva member';

/** The kinds the generic `POST /home-projects/:id/approvals` takes; the four flows own the rest. */
export const GENERIC_APPROVAL_KINDS = [
  'plan_version',
  'design_version',
  'drawing_issue',
  'sample',
] as const;
export type GenericApprovalKind = (typeof GENERIC_APPROVAL_KINDS)[number];

/** The wording a person reads before the generic design approval (versioned; never changed in place). */
export const DESIGN_APPROVAL_WORDING_VERSION = 'design-approve-v1';
export const designApprovalWording = (title: string, version: number) =>
  `I approve ${title}, version ${version}, as the design to work from. This is my own choice; it is not a contract and no money moves through Tatva.`;

/**
 * AI3-10: a verified professional's approval of a studio design version with a named scope
 * (42/05 layer 6). The scope words say how far it reaches. Structural and construction scopes use
 * the same words but stay closed (`validation.production_approvers` nobody) until counsel reviews
 * this wording (B-14). The words never say "certified" or "safe".
 */
export const DESIGN_SCOPE_APPROVAL_WORDING_VERSION = 'design-scope-approve-v1';
export const DESIGN_SCOPE_WORDS = {
  aesthetic: 'its look and finishes',
  dimensional: 'its sizes and layout',
  structural: 'its structure, as a qualified professional, after reading its Tatva check records',
  construction:
    'making and building it, as a qualified professional, after reading its Tatva check records',
} as const;
export type DesignScopeWord = keyof typeof DESIGN_SCOPE_WORDS;
export const designScopeApprovalWording = (
  title: string,
  version: number,
  scope: DesignScopeWord,
) =>
  `I approve ${title}, version ${version}, for ${DESIGN_SCOPE_WORDS[scope]}. Tatva checks are indicators, not tests; this approval is my own professional decision.`;

/** The estimate's wording version for approvals rows (the accept route has no wording of its own). */
export const ESTIMATE_APPROVAL_WORDING_VERSION = 'estimate-accept-v1';
export const REDESIGN_APPROVAL_WORDING_VERSION = 'redesign-approve-v1';

const id = (v: string | null | undefined) => (v ? v.toLowerCase() : null);
const int = (v: number | string | null | undefined) =>
  v === null || v === undefined ? null : Math.trunc(Number(v));

/** A professional's estimate at a version, with the design it was accepted against. */
export function estimateSnapshot(s: {
  job_id: string;
  version: number | string;
  total_paise: number | string;
  design_project_id: string | null;
  design_version: number | string | null;
  board_id: string | null;
}) {
  return {
    kind: 'estimate' as const,
    job_id: id(s.job_id),
    version: int(s.version),
    total_paise: int(s.total_paise),
    design: s.design_project_id
      ? { design_project_id: id(s.design_project_id), version: int(s.design_version) }
      : null,
    board_id: id(s.board_id),
  };
}

/** A quotation linked to a plan version; its own frozen snapshot hash stands for its lines. */
export function planQuoteSnapshot(s: {
  quote_id: string;
  plan_id: string;
  plan_version: number | string;
  snapshot_hash: string;
}) {
  return {
    kind: 'plan_quote' as const,
    quote_id: id(s.quote_id),
    plan_id: id(s.plan_id),
    plan_version: int(s.plan_version),
    snapshot_hash: s.snapshot_hash.toLowerCase(),
  };
}

/** A plan version approved for execution, with the submitted review it rests on. */
export function executionSnapshot(s: {
  plan_id: string;
  version: number | string;
  review_id: string | null;
}) {
  return {
    kind: 'execution' as const,
    plan_id: id(s.plan_id),
    version: int(s.version),
    review_id: id(s.review_id),
  };
}

/** A room redesign version (its picture is the version's file). */
export function redesignSnapshot(s: {
  design_project_id: string;
  version_id: string;
  number: number | string;
  file_id: string | null;
}) {
  return {
    kind: 'redesign' as const,
    design_project_id: id(s.design_project_id),
    version_id: id(s.version_id),
    number: int(s.number),
    file_id: id(s.file_id),
  };
}

/** A plan or studio design at a version (the generic approval). */
export function versionSnapshot(s: {
  kind: GenericApprovalKind;
  subject_id: string;
  version: number | string;
}) {
  return { kind: s.kind, subject_id: id(s.subject_id), version: int(s.version) };
}

/**
 * Scenario 2 W3.02: the wording a homeowner reads before deciding on a physical sample. The words
 * say that a screen colour is not approval and that the decision covers the real sample only.
 */
export const SAMPLE_APPROVAL_WORDING_VERSION = 'sample-approve-v1';
export const sampleApprovalWording = (product: string, approve: boolean) =>
  approve
    ? `I have seen the physical sample of ${product} and approve it for this line. Screen colour is not approval; this approval is for the real sample.`
    : `I have seen the physical sample of ${product} and do not approve it for this line.`;

/**
 * W3.02: what a specification line names, for the sample hash: the maker, the code, the variant,
 * the finish and the colour, with the sheen. A change to any of these after a sample was recorded
 * makes that sample stale (SAMPLE_STALE). Notes, coats and state are not part of it.
 */
export function specLineSnapshot(s: {
  line_id: string;
  variant_id: string | null;
  finish_id: string | null;
  colour_id: string | null;
  maker: string | null;
  code: string | null;
  sheen: string | null;
}) {
  return {
    kind: 'spec_line' as const,
    line_id: id(s.line_id),
    variant_id: id(s.variant_id),
    finish_id: id(s.finish_id),
    colour_id: id(s.colour_id),
    maker: s.maker ?? null,
    code: s.code ?? null,
    sheen: s.sheen ?? null,
  };
}

/** W3.02: a recorded sample as approved: the sample, its photo and the line hash at recording. */
export function sampleSnapshot(s: {
  sample_id: string;
  line_id: string;
  file_id: string | null;
  line_hash: string;
}) {
  return {
    kind: 'sample' as const,
    sample_id: id(s.sample_id),
    line_id: id(s.line_id),
    file_id: id(s.file_id),
    line_hash: s.line_hash.toLowerCase(),
  };
}

/**
 * Scenario 2 W4.04: the words a homeowner reads before confirming a milestone, with the fixed
 * no-money line (D-PR-01): Tatva records the confirmation and moves no money.
 */
export const MILESTONE_CONFIRM_WORDING_VERSION = 'milestone-confirm-v1';
export const milestoneConfirmWording = (title: string) =>
  `I confirm that ${title} is done as agreed. Tatva records this confirmation; no money moves through Tatva.`;

/** W4.04: a milestone as confirmed: its agreed terms, its current date and its photos (sorted). */
export function milestoneSnapshot(s: {
  milestone_id: string;
  job_id: string;
  estimate_version: number;
  title: string;
  agreed_condition: string;
  agreed_amount_paise: number | null;
  due_date: string;
  evidence_file_ids: readonly string[];
}) {
  return {
    kind: 'milestone' as const,
    milestone_id: id(s.milestone_id),
    job_id: id(s.job_id),
    estimate_version: s.estimate_version,
    title: s.title,
    agreed_condition: s.agreed_condition,
    agreed_amount_paise: s.agreed_amount_paise,
    due_date: s.due_date,
    evidence_file_ids: s.evidence_file_ids.map((f) => id(f)).sort(),
  };
}

/**
 * Scenario 2 W4.03: the words a homeowner reads before accepting handover, which closes the job. The
 * not-done count is stated when there is one (D-PR-13: such lines close only because she saw them),
 * and the fixed no-money line ends it (D-PR-01, F-PR-3 counsel review).
 */
export const HANDOVER_ACCEPT_WORDING_VERSION = 'handover-accept-v1';
export const handoverAcceptWording = (title: string, proName: string, notDone: number) =>
  [
    `I accept handover of ${title} and close the job.`,
    notDone > 0
      ? `I have seen the ${notDone === 1 ? 'line' : `${notDone} lines`} marked not done.`
      : null,
    `Tatva records what you and ${proName} agreed. Tatva does not collect, hold or release money.`,
  ]
    .filter(Boolean)
    .join(' ');

/**
 * W4.03: the handover as accepted: the job, the accepted version, each line's result (not-done lines
 * listed again on their own), every snag and issue and every milestone with its state, and the hash
 * of the handover pack the homeowner saw, if any. Sorted, no timestamps, no names.
 */
export function handoverSnapshot(s: {
  job_id: string;
  estimate_version: number;
  lines: readonly { line_key: string; result: string | null }[];
  issues: readonly { id: string; status: string }[];
  milestones: readonly { id: string; status: string }[];
  pack_content_hash: string | null;
}) {
  const byKey = <T extends Record<string, unknown>>(rows: T[], key: keyof T) =>
    rows.sort((a, b) =>
      String(a[key]) < String(b[key]) ? -1 : String(a[key]) > String(b[key]) ? 1 : 0,
    );
  const lines = byKey(
    s.lines.map((l) => ({ line_key: id(l.line_key), result: l.result })),
    'line_key',
  );
  return {
    kind: 'handover' as const,
    job_id: id(s.job_id),
    estimate_version: s.estimate_version,
    lines,
    not_done: lines.filter((l) => l.result === 'not_done').map((l) => l.line_key),
    issues: byKey(
      s.issues.map((i) => ({ id: id(i.id), status: i.status })),
      'id',
    ),
    milestones: byKey(
      s.milestones.map((m) => ({ id: id(m.id), status: m.status })),
      'id',
    ),
    pack_content_hash: s.pack_content_hash ? s.pack_content_hash.toLowerCase() : null,
  };
}
