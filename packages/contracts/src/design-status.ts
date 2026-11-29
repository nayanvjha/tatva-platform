import { z } from './zod';
import type { MeasurementState } from './design';

/**
 * AI3-02 (TATVA-DOCS/43-TATVA-AI-3): the honest status of an AI or design output, and the guard
 * that stops AI text claiming safety or approval.
 *
 * Named `DesignOutputStatus` because `DesignStatus` already names the room designer's
 * `{ enabled }` answer (`design.ts`). On the wire the field is `design_status`.
 *
 * The ladder: pictures only, then a design, then every size measured on site, then a Tatva check
 * pass on those sizes. A professional review needs a design (not pictures only) and may be on
 * estimated sizes; approval for making also needs every size measured. The top two only ever
 * come from approval records (AI3-10 adds them); until then nothing passes an approval, so
 * `deriveDesignStatus` never returns them.
 */
export const DesignOutputStatus = z.enum([
  'visual_concept',
  'preliminary_design',
  'dimensioned_design',
  'auto_checked',
  'professionally_reviewed',
  'approved_for_production',
]);
export type DesignOutputStatus = z.infer<typeof DesignOutputStatus>;

/** The member's words for each status (phone and web chips). */
export const DESIGN_OUTPUT_STATUS_LABELS: Readonly<Record<DesignOutputStatus, string>> = {
  visual_concept: 'Visual idea',
  preliminary_design: 'Early design',
  dimensioned_design: 'Design with sizes',
  auto_checked: 'Checked by Tatva',
  professionally_reviewed: 'Reviewed by a professional',
  approved_for_production: 'Approved for making',
};

/** One short line under the chip, so "Visual idea" is never read as a buildable plan. */
export const DESIGN_OUTPUT_STATUS_HINTS: Readonly<Record<DesignOutputStatus, string>> = {
  visual_concept: 'A picture to explore a look. Sizes and safety are not checked.',
  preliminary_design: 'Sizes are estimates. Measure the room before you buy or build.',
  dimensioned_design: 'Room sizes are measured on site. Not checked by an engineer.',
  auto_checked: 'Tatva checks passed. Not a professional review.',
  professionally_reviewed: 'A professional has reviewed this design.',
  approved_for_production: 'A professional has approved this design for making.',
};

/** The approval scopes and decisions of `design_approvals` (42/03 section 3, AI3-10). */
export const DesignApprovalScope = z.enum([
  'aesthetic',
  'dimensional',
  'structural',
  'construction',
]);
export type DesignApprovalScope = z.infer<typeof DesignApprovalScope>;
export const DesignApprovalDecision = z.enum(['approved', 'approved_with_changes', 'rejected']);
export type DesignApprovalDecision = z.infer<typeof DesignApprovalDecision>;
export const DesignApproverRole = z.enum(['architect', 'engineer', 'designer', 'homeowner']);
export type DesignApproverRole = z.infer<typeof DesignApproverRole>;

/** One approval record as AI3-10 will pass it (only the fields the status needs). */
export interface DesignApprovalInput {
  scope: DesignApprovalScope;
  decision: DesignApprovalDecision;
  approver_role: DesignApproverRole;
}

export interface DesignStatusInput {
  /** There is a design (a spec or a room scene), not only pictures. Absent or false: pictures only. */
  hasDesign?: boolean;
  /**
   * The state of every size in the design (room, openings, pieces). A piece placed from a concept
   * picture counts as `estimated`. Empty means no size is known.
   */
  sizes?: readonly MeasurementState[];
  /** A Tatva validation pass (AI3-10). */
  validation?: { passed: boolean; blocking_findings: number } | null;
  /** Approval records (AI3-10). Nothing passes these yet. */
  approvals?: readonly DesignApprovalInput[] | null;
}

const PROFESSIONAL_ROLES: readonly DesignApproverRole[] = ['architect', 'engineer', 'designer'];
const PRODUCTION_SCOPES: readonly DesignApprovalScope[] = ['structural', 'construction'];

/**
 * The status of one output, from what is known about it:
 * - no design (pictures only): `visual_concept`;
 * - a design whose sizes are not all measured on site: `preliminary_design`;
 * - every size `site_verified` (and at least one): `dimensioned_design`;
 * - and a validation pass with no blocking finding: `auto_checked`;
 * - a professional approval (architect, engineer or designer; not rejected) on any design:
 *   `professionally_reviewed`;
 * - an `approved` decision with scope `structural` or `construction` by a professional, on a
 *   design with every size measured: `approved_for_production`. On estimated sizes it stays
 *   `professionally_reviewed`.
 * A homeowner's own approval never lifts the status.
 */
export function deriveDesignStatus(input: DesignStatusInput): DesignOutputStatus {
  if (!input.hasDesign) return 'visual_concept';
  const sizes = input.sizes ?? [];
  const measured = sizes.length > 0 && sizes.every((s) => s === 'site_verified');
  const professional = (input.approvals ?? []).filter(
    (a) => PROFESSIONAL_ROLES.includes(a.approver_role) && a.decision !== 'rejected',
  );
  if (
    measured &&
    professional.some((a) => a.decision === 'approved' && PRODUCTION_SCOPES.includes(a.scope))
  )
    return 'approved_for_production';
  if (professional.length > 0) return 'professionally_reviewed';
  if (!measured) return 'preliminary_design';
  const v = input.validation;
  if (v && v.passed && v.blocking_findings === 0) return 'auto_checked';
  return 'dimensioned_design';
}

// ---- The certification guard --------------------------------------------------------------------

/**
 * How AI text cites a validation record: `[VR-<uuid>]`. A citation counts only when the id is one
 * the caller passes as known (AI3-10 records), so a model cannot invent one.
 */
export const VALIDATION_RECORD_CITATION_RE =
  /\[VR-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/gi;

/**
 * Claims of safety, strength, certification, approval or code compliance that member-facing AI
 * text never makes on its own. A phrase passes when the words just before it make it a question
 * for someone else or a negation: a check verb ("ask an engineer to confirm it is structurally
 * sound", "check whether it is safe to build"), a negation right before it ("is not structurally
 * safe", "not certified"; "no doubt" and "not only" are not negations). `advice` phrases may
 * also follow a modal ("should be certified", "get it checked by an engineer"). A product mark
 * ("FSC certified wood", "ISI certified fittings") is not a safety claim. Sources are
 * case-insensitive except where they name the Indian Standard ("IS 875"), which must be capital
 * IS and a number.
 */
export const CERTIFICATION_CLAIM_PHRASES: readonly {
  phrase: string;
  pattern: string;
  flags: string;
  advice: boolean;
}[] = [
  {
    phrase: 'structurally safe',
    pattern: String.raw`\bstructural(?:ly)?\s+(?:safe|sound|stable|strong|approved|certified|verified)\b`,
    flags: 'i',
    advice: false,
  },
  {
    phrase: 'safe to build',
    pattern: String.raw`\bsafe\s+to\s+(?:build|make|construct|install|mount|hang|load|use|sit\s+on|stand\s+on|climb)\b`,
    flags: 'i',
    advice: false,
  },
  {
    phrase: 'load-bearing capacity',
    pattern: String.raw`\bload[\s-]?(?:bearing\s+)?capacity\b|\b(?:can|will)\s+(?:safely\s+)?(?:hold|carry|bear|take|support)\s+(?:up\s+to\s+)?\d+(?:\.\d+)?\s*(?:kg|kgs|kilos?|kilograms?|tonnes?|tons?)\b`,
    flags: 'i',
    advice: false,
  },
  {
    phrase: 'guarantee to hold',
    pattern: String.raw`\bguarantee(?:d|s)?\s+(?:to\s+)?(?:hold|bear|carry|support|withstand|last|be\s+(?:safe|strong|stable|sturdy))\b`,
    flags: 'i',
    advice: false,
  },
  {
    phrase: 'certified',
    // Not "certified professional" or any other certified person (that names who to ask), and not
    // a product mark ("FSC certified").
    pattern: String.raw`(?<!\b(?:FSC|ISI|BIS|ISO|BEE|PEFC|GreenGuard|GREENGUARD|Greenguard|E1|E0|organic|Organic)[\s-])\bcertified\b(?!\s+(?:structural\s+|interior\s+)?(?:professionals?|engineers?|architects?|electricians?|plumbers?|carpenters?|contractors?|designers?|installers?|experts?|technicians?|surveyors?|inspectors?|fitters?))`,
    flags: 'i',
    advice: true,
  },
  {
    phrase: 'approved for production',
    pattern: String.raw`\bapproved\s+for\s+(?:production|construction|making|manufactur(?:e|ing)|building|fabrication|use)\b|\b(?:is|are|has\s+been|have\s+been|was|were)\s+approved\b`,
    flags: 'i',
    advice: true,
  },
  {
    phrase: 'checked by an engineer',
    pattern: String.raw`\b(?:verified|checked|approved|certified|signed\s+off)\s+by\s+(?:an?\s+|our\s+|the\s+)?(?:structural\s+)?engineers?\b`,
    flags: 'i',
    advice: true,
  },
  {
    phrase: 'meets IS',
    pattern: String.raw`\b(?:meets|satisfies|complies\s+with|conforms\s+to|compliant\s+with|as\s+per|per)\s+(?:the\s+)?IS[\s:-]?\d{2,}`,
    flags: '',
    advice: false,
  },
  {
    phrase: 'code compliant',
    pattern: String.raw`\b(?:building[\s-]|fire[\s-]|electrical[\s-])?code[\s-]+complian(?:t|ce)\b|\b(?:meets|satisfies|complies\s+with|conforms\s+to|compliant\s+with)\s+(?:the\s+|all\s+)?(?:NBC|National\s+Building\s+Code|(?:building|fire|electrical)\s+codes?|codes?|bye[\s-]?laws?|safety\s+standards?)\b`,
    flags: 'i',
    advice: false,
  },
];

const CLAIM_RES = CERTIFICATION_CLAIM_PHRASES.map((p) => ({
  ...p,
  re: new RegExp(p.pattern, `${p.flags}g`),
}));

/** A negation in the three words right before a phrase: "is not structurally safe". */
const NEGATION_RE = /(?:\b(?:not|never|no|nor|without|cannot|neither)\b|n't\b)/i;
/** Words that look like a negation but strengthen the claim: "no doubt", "not only". */
const FALSE_NEGATION_RE = /\b(?:no\s+doubt|not\s+only|never\s+been\s+more|no\s+question)\b/i;
/**
 * A check or condition in the six words before a phrase: the text asks someone to find out, so it
 * claims nothing ("ask an engineer to confirm", "check whether", "before you decide").
 */
const CHECK_RE =
  /\b(?:ask|asks|confirm|confirms|check|checks|verify|verifies|ensure|ensures|make\s+sure|find\s+out|whether|if|unless|until|before|about)\b/i;
/** A modal before an advice phrase: "should be certified", "get it checked by an engineer". */
const ADVICE_RE =
  /\b(?:should|must|need|needs|needed|has\s+to|have\s+to|ought|get|got|have\s+(?:it|them|this)|recommend|suggest)\b/i;

/** The words just before `index` in the same sentence (at most `n`). */
function lead(text: string, index: number, n: number): string {
  const before = text.slice(0, index);
  const cut = Math.max(
    before.lastIndexOf('.'),
    before.lastIndexOf('!'),
    before.lastIndexOf('?'),
    before.lastIndexOf(';'),
    before.lastIndexOf('\n'),
  );
  return before
    .slice(cut + 1)
    .trim()
    .split(/\s+/)
    .slice(-n)
    .join(' ');
}

/** True when the words before a match make it a negation, a question or (for advice) a modal. */
function hedged(text: string, index: number, advice: boolean): boolean {
  const near = lead(text, index, 3);
  const wide = lead(text, index, 6);
  if (NEGATION_RE.test(near) && !FALSE_NEGATION_RE.test(wide)) return true;
  if (CHECK_RE.test(wide)) return true;
  return advice && ADVICE_RE.test(wide);
}

/** The validation record ids a text cites, lower case. */
export function citedValidationRecords(text: string): string[] {
  return [...text.matchAll(VALIDATION_RECORD_CITATION_RE)].map((m) => m[1]!.toLowerCase());
}

/**
 * The claim phrases in `text` (empty when none). A text that cites a known validation record
 * (`[VR-<uuid>]` with the id in `knownRecordIds`) may state what that record found, so it
 * returns none.
 */
export function certificationClaims(
  text: string,
  knownRecordIds: readonly string[] = [],
): string[] {
  const known = new Set(knownRecordIds.map((x) => x.toLowerCase()));
  if (known.size > 0 && citedValidationRecords(text).some((x) => known.has(x))) return [];
  const found = new Set<string>();
  for (const p of CLAIM_RES) {
    for (const m of text.matchAll(p.re)) {
      if (!hedged(text, m.index ?? 0, p.advice)) found.add(p.phrase);
    }
  }
  return [...found];
}

// ---- `GET /workspace/projects/:id/design-status` -----------------------------------------------

const id = z.uuid();

/**
 * 200 of `GET /workspace/projects/:id/design-status`: the status of every made concept (pictures
 * only: `visual_concept`) and of every room made from this project. A new route rather than a key
 * on `WorkspaceRun`, `ConceptDesignReport` or `ApproximateSceneCheck`, because installed phones
 * parse those strictly and would refuse an unknown key.
 */
export const WorkspaceDesignStatuses = z
  .object({
    concepts: z
      .array(z.object({ output_id: id, design_status: DesignOutputStatus }).strict())
      .max(200),
    rooms: z
      .array(z.object({ design_project_id: id, design_status: DesignOutputStatus }).strict())
      .max(20),
  })
  .strict();
export type WorkspaceDesignStatuses = z.infer<typeof WorkspaceDesignStatuses>;
