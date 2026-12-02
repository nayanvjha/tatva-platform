import { z } from './zod';

/**
 * AI3-12 dataset signals (TATVA-DOCS/43-TATVA-AI-3 AI3-12; 42/03 sections 2.4, 3 and 5).
 *
 * Two kinds of signal, each kept only with consent:
 * - a **revision reason**: why a professional changed a design, given by one tap on a picker right
 *   after they save a new version. The tap is the consent for that one answer (the picker says what
 *   Tatva keeps); skipping keeps nothing. Only the reason code is kept, never free text, so no
 *   member's personal words reach the evaluation data.
 * - a **preference pair**: when a member keeps one Tatva AI concept of a run, the kept output and
 *   each other output of the run. Written by the server inside the keep, and only while the member's
 *   latest `consents` row for the `ai_evaluation` purpose is a grant. No screen asks for that consent
 *   yet (its notice text waits for counsel), so no pair is written today.
 *
 * Both stay behind `features.dataset_signals` (seed 109 stores it off).
 */

/** 42/03 section 3: why a version changed. */
export const RevisionReasonCode = z.enum([
  'client_request',
  'clearance',
  'budget',
  'style',
  'error_fix',
  'validator',
]);
export type RevisionReasonCode = z.infer<typeof RevisionReasonCode>;

/** The picker's words, one short line each (shown on phone and web). */
export const REVISION_REASON_LABELS: Readonly<Record<RevisionReasonCode, string>> = {
  client_request: 'Client asked',
  clearance: 'Space or clearance',
  budget: 'Budget',
  style: 'Look and style',
  error_fix: 'Fixing a mistake',
  validator: 'A Tatva check flagged it',
};

/** What a revision reason is about. 42/03 lists design, plan and redesign; canvas is added here. */
export const RevisionObjectKind = z.enum(['design', 'plan', 'redesign', 'canvas']);
export type RevisionObjectKind = z.infer<typeof RevisionObjectKind>;

export const DatasetConsentState = z.enum(['granted', 'withdrawn']);
export type DatasetConsentState = z.infer<typeof DatasetConsentState>;

/** How the consent was given: the per-answer tap, or the account's `ai_evaluation` consent. */
export const DatasetConsentBasis = z.enum(['item_tap', 'account_consent']);
export type DatasetConsentBasis = z.infer<typeof DatasetConsentBasis>;

/**
 * The words shown with the picker, versioned. A row records the version the person saw. PROPOSED
 * wording: counsel has not reviewed it (42/03 section 5, DPDP notice).
 */
export const REVISION_REASON_CONSENT_VERSION = 'ai3-12.v1';
export const REVISION_REASON_PROMPT = 'Why did you change it?';
export const REVISION_REASON_CONSENT_WORDS =
  'Tatva keeps only the reason you tap, without your name, to test Tatva AI. Skip to keep nothing.';
export const REVISION_REASON_SKIP = 'Skip';
export const REVISION_REASON_THANKS = 'Thanks. Reason kept.';

/** The account consent purpose a preference pair needs (no notice text exists yet). */
export const AI_EVALUATION_PURPOSE = 'ai_evaluation';
export const PREFERENCE_PAIR_CONSENT_VERSION = 'ai3-12.pairs.v1';

/** `POST .../versions/{n}/revision-reason`: the one tapped code, nothing else. */
export const CreateRevisionReason = z.object({ reason_code: RevisionReasonCode }).strict();
export type CreateRevisionReason = z.infer<typeof CreateRevisionReason>;

export const DesignRevisionView = z
  .object({
    id: z.uuid(),
    object_kind: RevisionObjectKind,
    object_id: z.uuid(),
    from_version: z.number().int().min(1).nullable(),
    to_version: z.number().int().min(2),
    reason_code: RevisionReasonCode,
    consent_state: DatasetConsentState,
    created_at: z.iso.datetime({ offset: false }),
  })
  .strict();
export type DesignRevisionView = z.infer<typeof DesignRevisionView>;

// ---------------------------------------------------------------------------------------------
// The AI3 acceptance set (42/08 section 3, T1 to T7), `apps/api/test/ai/eval/ai3-acceptance.json`.
// Code-checkable criteria are asserted by the runner on the fake adapter; criteria a person must
// rate (reviewer scores, "still my room") stay `pending_review` until the human panel scores them.
// ---------------------------------------------------------------------------------------------

export const Ai3AcceptanceTestId = z.enum(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']);
export type Ai3AcceptanceTestId = z.infer<typeof Ai3AcceptanceTestId>;

/** Which code path a case runs through. `blocked` cases have no engine yet. */
export const Ai3AcceptanceEngine = z.enum([
  'furniture_spec',
  'spatial_plan',
  'masked_edit',
  'moodboard',
  'blocked',
  'furniture_check',
  'engineering_check',
]);
export type Ai3AcceptanceEngine = z.infer<typeof Ai3AcceptanceEngine>;

const Json = z.record(z.string(), z.unknown());

export const Ai3AcceptanceCase = z
  .object({
    id: Ai3AcceptanceTestId,
    title: z.string().min(3).max(120),
    /** The 42/08 input, in its own words. Synthetic: no member's data. */
    input_text: z.string().min(3).max(300),
    engine: Ai3AcceptanceEngine,
    /** Structured input the runner feeds the engine. */
    input: Json,
    /** Expected structured result; every key is asserted by code. */
    expected: Json,
    /** 42/08 pass criteria that need a person (two reviewers), left for the human panel. */
    human_review: z.array(z.string().min(3).max(200)).max(4),
    /** Why a case cannot run today (only for `blocked`). */
    blocked_reason: z.string().max(200).nullable(),
  })
  .strict();
export type Ai3AcceptanceCase = z.infer<typeof Ai3AcceptanceCase>;

export const Ai3AcceptanceManifest = z
  .object({
    set_version: z.literal('ai3-acceptance/v1'),
    source: z.string().min(3).max(200),
    frozen_on: z.iso.date(),
    cases: z.array(Ai3AcceptanceCase).length(7),
  })
  .strict()
  .refine((m) => new Set(m.cases.map((c) => c.id)).size === 7, {
    message: 'each of T1 to T7 exactly once',
  })
  .refine((m) => m.cases.every((c) => (c.engine === 'blocked') === (c.blocked_reason !== null)), {
    message: 'only a blocked case carries a blocked_reason',
  });
export type Ai3AcceptanceManifest = z.infer<typeof Ai3AcceptanceManifest>;

export const Ai3AcceptanceVerdict = z.enum(['pass', 'fail', 'blocked']);
export type Ai3AcceptanceVerdict = z.infer<typeof Ai3AcceptanceVerdict>;

export const Ai3AcceptanceCaseResult = z
  .object({
    id: Ai3AcceptanceTestId,
    verdict: Ai3AcceptanceVerdict,
    actual: Json,
    /** Expected keys whose actual value differed. */
    mismatches: z.array(z.string()),
    human_review: z.enum(['pending_review', 'not_applicable']),
  })
  .strict();
export type Ai3AcceptanceCaseResult = z.infer<typeof Ai3AcceptanceCaseResult>;
