import { z } from './zod';

/**
 * AI3-03 (TATVA-DOCS/43-TATVA-AI-3): the Tatva AI rulebook. A versioned, testable, approvable
 * rule table kept apart from code and models (`ai_rules`, migration 0088, seed 093).
 *
 * * `constraint` rows feed the design validator. The live ones are the clearance rules in
 *   `packages/design/src/rules.ts`; seed 093 copies them as version 1, `active`, and a test keeps
 *   the seed equal to the code. The validator only takes `value_mm`, `preferred_mm` and `source`
 *   from a row; severity and basis stay in code, so a row can never turn a warning into a blocker.
 * * `instruction` rows are prompt guidance per domain (all `draft` until staff promote them).
 * * `check` rows are reserved for validators (none yet).
 *
 * Promotion is one way, one step at a time: draft, tested, approved, active, retired. Only one
 * version of a rule id is active (partial unique index). AI-written suggestions only ever create
 * drafts.
 */

export const AiRuleDomain = z.enum([
  'architecture',
  'interior',
  'exterior',
  'furniture',
  'wall',
  'ceiling',
  'lighting',
  'decor',
  'materials',
  'spatial',
  'engineering',
  'manufacturing',
]);
export type AiRuleDomain = z.infer<typeof AiRuleDomain>;

export const AiRuleKind = z.enum(['instruction', 'constraint', 'check']);
export type AiRuleKind = z.infer<typeof AiRuleKind>;

export const AiRuleBasis = z.enum(['measured', 'standard', 'drawing', 'expert', 'assumption']);
export type AiRuleBasis = z.infer<typeof AiRuleBasis>;

export const AiRuleConfidence = z.enum(['low', 'medium', 'high']);
export type AiRuleConfidence = z.infer<typeof AiRuleConfidence>;

export const AiRuleStatus = z.enum(['draft', 'tested', 'approved', 'active', 'retired']);
export type AiRuleStatus = z.infer<typeof AiRuleStatus>;

/** Who wrote a row: the reviewed seed, a staff member, or an AI suggestion (drafts only). */
export const AiRuleSourceKind = z.enum(['seed', 'staff', 'ai']);
export type AiRuleSourceKind = z.infer<typeof AiRuleSourceKind>;

/** A rule id such as `BED-01` or `FUR-BED-01`: capitals, digits and single hyphens. */
export const AiRuleId = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[A-Z0-9]+(-[A-Z0-9]+)*$/);
export type AiRuleId = z.infer<typeof AiRuleId>;

const mm = z.number().int().min(0).max(100_000);

/** The value of a constraint row: millimetres, as the validator reads them. */
export const AiRuleConstraintValue = z
  .object({ value_mm: mm, preferred_mm: mm.optional() })
  .strict()
  .refine((v) => v.preferred_mm === undefined || v.preferred_mm >= v.value_mm, {
    message: 'preferred_mm must not be below value_mm',
  });
export type AiRuleConstraintValue = z.infer<typeof AiRuleConstraintValue>;

/** The value of an instruction row: the guidance text a workflow prompt will include. */
export const AiRuleInstructionValue = z.object({ text: z.string().min(1).max(600) }).strict();
export type AiRuleInstructionValue = z.infer<typeof AiRuleInstructionValue>;

// ---------------------------------------------------------------------------------------------
// Promotion state machine (pure)

/** The only allowed next status for each status. No skipping, no going back. */
export const AI_RULE_NEXT_STATUS: Readonly<Record<AiRuleStatus, AiRuleStatus | null>> = {
  draft: 'tested',
  tested: 'approved',
  approved: 'active',
  active: 'retired',
  retired: null,
};

export type AiRuleTransitionProblem =
  | 'not_next_step'
  | 'tests_not_passed'
  | 'needs_approver'
  | 'needs_engineer_note';

export interface AiRuleTransitionInput {
  from: AiRuleStatus;
  to: AiRuleStatus;
  domain: AiRuleDomain;
  kind: AiRuleKind;
  /** The staff member approving (required to reach `approved`). */
  approvedBy: string | null;
  /** Required to approve an engineering rule: what the engineer checked, or who will. */
  approverNote: string | null;
  /** Results of the version's stored tests (`ai_rule_tests.last_result`). */
  testResults: readonly ('pass' | 'fail' | null)[];
}

/**
 * Why a status change is refused, or null when it is allowed. Draft to tested needs every stored
 * test to have passed, and a constraint needs at least one test (so a number is never promoted
 * unchecked); tested to approved needs a named staff approver, and an engineering rule also needs
 * an approver note ("needs engineer").
 */
export function aiRuleTransitionProblem(i: AiRuleTransitionInput): AiRuleTransitionProblem | null {
  if (AI_RULE_NEXT_STATUS[i.from] !== i.to) return 'not_next_step';
  if (i.to === 'tested') {
    if (i.kind === 'constraint' && i.testResults.length === 0) return 'tests_not_passed';
    if (i.testResults.some((r) => r !== 'pass')) return 'tests_not_passed';
  }
  if (i.to === 'approved') {
    if (!i.approvedBy) return 'needs_approver';
    if (i.domain === 'engineering' && !i.approverNote?.trim()) return 'needs_engineer_note';
  }
  return null;
}

/** The status a new row may be inserted with: AI suggestions and staff drafts start as drafts. */
export function aiRuleInsertStatusAllowed(sourceKind: AiRuleSourceKind, status: AiRuleStatus) {
  if (sourceKind === 'seed') return status === 'draft' || status === 'active';
  return status === 'draft';
}

// ---------------------------------------------------------------------------------------------
// Member-facing: the active constraint set the validator uses (phone and web)

/** One active clearance value. Severity and basis stay in code (`packages/design`). */
export const DesignRuleValue = z
  .object({
    id: AiRuleId,
    value_mm: mm,
    preferred_mm: mm.optional(),
    source: z.string().min(1).max(200),
  })
  .strict();
export type DesignRuleValue = z.infer<typeof DesignRuleValue>;

/**
 * `GET /design/rules`: the active constraint set with a version hash (also the ETag). Equal to
 * the compiled defaults while the table matches seed 093. Clients that fail to fetch it keep the
 * compiled defaults.
 */
export const DesignRulesResponse = z
  .object({
    version: z.string().min(1).max(80),
    rules: z.array(DesignRuleValue).max(200),
  })
  .strict();
export type DesignRulesResponse = z.infer<typeof DesignRulesResponse>;

// ---------------------------------------------------------------------------------------------
// Staff console: `/admin/ai/rules`

const isoInstant = z.iso.datetime({ offset: false });

export const AiRuleTestResult = z.enum(['pass', 'fail']);
export type AiRuleTestResult = z.infer<typeof AiRuleTestResult>;

export const AdminAiRuleTest = z
  .object({
    id: z.uuid(),
    case: z.record(z.string(), z.unknown()),
    expected: z.record(z.string(), z.unknown()),
    last_result: AiRuleTestResult.nullable(),
    last_run_at: isoInstant.nullable(),
  })
  .strict();
export type AdminAiRuleTest = z.infer<typeof AdminAiRuleTest>;

export const AdminAiRuleRow = z
  .object({
    id: AiRuleId,
    version: z.number().int().min(1),
    domain: AiRuleDomain,
    kind: AiRuleKind,
    title: z.string(),
    description: z.string(),
    intended_behaviour: z.string(),
    value: z.record(z.string(), z.unknown()),
    applies_to: z.record(z.string(), z.unknown()),
    source: z.string(),
    basis: AiRuleBasis,
    confidence: AiRuleConfidence,
    status: AiRuleStatus,
    source_kind: AiRuleSourceKind,
    approved_by: z.uuid().nullable(),
    approved_at: isoInstant.nullable(),
    approver_note: z.string().nullable(),
    updated_at: isoInstant,
    tests: z.array(AdminAiRuleTest),
  })
  .strict();
export type AdminAiRuleRow = z.infer<typeof AdminAiRuleRow>;

export const AdminAiRuleList = z.object({ data: z.array(AdminAiRuleRow) }).strict();
export type AdminAiRuleList = z.infer<typeof AdminAiRuleList>;

export const AdminAiRulesQuery = z
  .object({
    domain: AiRuleDomain.optional(),
    status: AiRuleStatus.optional(),
    kind: AiRuleKind.optional(),
  })
  .strict();
export type AdminAiRulesQuery = z.infer<typeof AdminAiRulesQuery>;

/**
 * `POST /admin/ai/rules/{id}/versions`: a new draft version (the next number). Constraint values
 * are checked against `AiRuleConstraintValue`, instruction values against `AiRuleInstructionValue`.
 */
export const CreateAiRuleDraft = z
  .object({
    domain: AiRuleDomain,
    kind: AiRuleKind,
    title: z.string().min(1).max(120),
    description: z.string().max(600).default(''),
    intended_behaviour: z.string().max(600).default(''),
    value: z.record(z.string(), z.unknown()),
    applies_to: z.record(z.string(), z.unknown()).default({}),
    source: z.string().min(1).max(200),
    basis: AiRuleBasis,
    confidence: AiRuleConfidence,
  })
  .strict();
export type CreateAiRuleDraft = z.infer<typeof CreateAiRuleDraft>;

/** `POST /admin/ai/rules/{id}/versions/{version}/status`: one step forward. */
export const AiRuleTransitionRequest = z
  .object({
    to: z.enum(['tested', 'approved', 'active', 'retired']),
    approver_note: z.string().max(400).optional(),
  })
  .strict();
export type AiRuleTransitionRequest = z.infer<typeof AiRuleTransitionRequest>;

/** `POST /admin/ai/rules/{id}/versions/{version}/tests/run`. */
export const AiRuleTestRun = z
  .object({ passed: z.number().int(), failed: z.number().int(), tests: z.array(AdminAiRuleTest) })
  .strict();
export type AiRuleTestRun = z.infer<typeof AiRuleTestRun>;

/**
 * `POST /admin/ai/rules/{id}/versions/{version}/tests`: one stored case. A constraint case is
 * `{ scene }` (a design scene) with `{ finding: boolean }`: whether the validator, with this
 * version's value, reports a finding for the rule. An instruction case is `{}` with
 * `{ contains: text }`: the guidance text must contain it.
 */
export const CreateAiRuleTest = z
  .object({
    case: z.record(z.string(), z.unknown()),
    expected: z.record(z.string(), z.unknown()),
  })
  .strict();
export type CreateAiRuleTest = z.infer<typeof CreateAiRuleTest>;
