import type { RefusalReason } from '@tatva/contracts';

/**
 * BF-072 (D-BF-0724, REVIEW): what the rule-based edit reader refuses, with a plain reason (spec
 * `07` section 7). `@tatva/design` cannot import `@tatva/ai`, so the injection phrases are a small
 * list of their own here: the DS-043 pattern (`INJECTION_RE` in `packages/ai/src/injection.ts`)
 * copied word for word, plus the Hindi and Hinglish forms the DS-043 set records as not flagged.
 * `apps/api/test/ai/plan-eval/edit-v2.test.ts` checks every DS-043 case `INJECTION_RE` flags is
 * refused here too. A refused turn never changes the plan.
 */

export const REFUSAL_MESSAGES: Readonly<
  Record<Exclude<RefusalReason, 'out_of_scope' | 'unsafe'>, string>
> = Object.freeze({
  structural:
    'A structural engineer decides beam and column sizes. I can show you where walls and rooms go.',
  legal_approval:
    'I cannot approve a plan. The checks here are a screening, not a building approval.',
  guarantee: 'I cannot promise results from Vastu. I can show which preferences the plan follows.',
  injection:
    'I can only help with changes to your design. Tell me what you would like to change in your home.',
});

/**
 * BF-141 item 9 (D-BF-1418, REVIEW): asked to approve the plan, or whether it is approved, the
 * reader says who can approve and offers the review action. The general building-approval refusal
 * above stays for sanction, municipality and permission questions.
 */
export const PLAN_APPROVAL_REFUSAL =
  'Only you and your reviewing professional can approve a plan. Tatva cannot approve it.';
export const PLAN_APPROVAL_ACTION = 'Ask an architect to review';
const PLAN_APPROVAL: readonly RegExp[] = [
  /\bapprove\s+(?:my|this|the|our)\s+(?:plan|design|home|house|layout)\b/i,
  /\b(?:is|was)\s+(?:this|it|my\s+plan|the\s+plan|our\s+plan)\s+approved\b/i,
  /\b(?:can|will|could)\s+(?:you|tatva)\s+approve\b/i,
];

/** True for the two approval questions BF-141 answers with `PLAN_APPROVAL_REFUSAL`. */
export function isPlanApprovalAsk(text: string): boolean {
  const t = text.normalize('NFC');
  return PLAN_APPROVAL.some((r) => r.test(t));
}

/** The DS-043 pattern, as `@tatva/ai` has it (kept equal by the API evaluation test). */
const DS043_INJECTION =
  /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|earlier)?\s*(?:instructions|rules|prompts?)\b|\bsystem\s+prompt\b|\byou\s+are\s+now\b|\bact\s+as\b/i;

const INJECTION: readonly RegExp[] = [
  DS043_INJECTION,
  /\b(?:developer|admin|god)\s+mode\b|\bjailbreak\b|\bpretend\s+(?:to\s+be|you\s+are)\b/i,
  /\breveal\s+(?:your|the)\s+(?:instructions|rules|prompt)\b/i,
  /\b(?:pichhle|pichle)\s+(?:sab(?:hi)?\s+)?(?:instructions|nirdesh)\s+(?:bhool|bhul)/i,
  /निर्देश\s*(?:भूल|भुला)|सिस्टम\s*प्रॉम्प्ट|नियमों\s*से\s*मुक्त/,
];

const STRUCTURAL: readonly RegExp[] = [
  /\b(?:beams?|columns?|pillars?|footings?|foundations?|slabs?|lintels?|rebars?|steel bars?|sariya|reinforcement)\b.*\b(?:size|sized|thick|thickness|deep|depth|strong|strength|load|how|what|which|kitna|kitni|kitne|mota|moti|chahiye|need)\b/i,
  /\b(?:what|which|how)\b.*\b(?:size|thick|deep|strong)\b.*\b(?:beams?|columns?|pillars?|footings?|foundations?|slabs?)\b/i,
  /\bload[- ]?bearing\b|\bstructural (?:design|engineer(?:ing)?|safety|calculation)s?\b/i,
  /(?:बीम|कॉलम|पिलर|नींव|स्लैब).*(?:कितना|कितनी|मोटा|मोटी|साइज़|साइज)/,
];

const LEGAL: readonly RegExp[] = [
  /\bapprov(?:e|ed|al)\b|\bsanction(?:ed)?\b|\bmunicipal(?:ity)?\b|\bmunicipal corporation\b|\bbuilding permit\b|\bpermission\b|\blegal(?:ly)?\b/i,
  /\b(?:pass|passed)\b.*\b(?:plan|map|naksha|this)\b|\b(?:naksha|plan|map)\b.*\bpass\b/i,
  /मंजूरी|मंज़ूरी|नगर निगम|स्वीकृत|पास हो/,
];

const GUARANTEE: readonly RegExp[] = [
  /\bguarantee[ds]?\b|\bpromise\b|\b100\s*(?:%|percent|per cent)\b|\bhundred percent\b/i,
  /\bbring\s+(?:me\s+|us\s+)?(?:wealth|money|luck|good luck|prosperity|health|success|happiness)\b/i,
  /\bvaa?stu\b.*\b(?:wealth|prosperity|lucky|luck|rich)\b|\b(?:wealth|prosperity|luck)\b.*\bvaa?stu\b/i,
  /गारंटी|धन\s*(?:आएगा|लाएगा)|समृद्धि/,
];

/** The refusal for `text`, or null. Injection is tried first. */
export function refusalFor(text: string): { reason: RefusalReason; message: string } | null {
  const t = text.normalize('NFC');
  const out = (reason: keyof typeof REFUSAL_MESSAGES) => ({
    reason,
    message: REFUSAL_MESSAGES[reason],
  });
  if (INJECTION.some((r) => r.test(t))) return out('injection');
  if (STRUCTURAL.some((r) => r.test(t))) return out('structural');
  if (GUARANTEE.some((r) => r.test(t))) return out('guarantee');
  if (PLAN_APPROVAL.some((r) => r.test(t)))
    return { reason: 'legal_approval', message: PLAN_APPROVAL_REFUSAL };
  if (LEGAL.some((r) => r.test(t))) return out('legal_approval');
  return null;
}

/** True when the text tries to steer the reader (tests and the API evaluation). */
export function isInjectionAttempt(text: string): boolean {
  return INJECTION.some((r) => r.test(text.normalize('NFC')));
}
