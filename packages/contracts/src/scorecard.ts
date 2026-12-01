import { z } from './zod';
import { AiCapability } from './ai';

/**
 * Scenario 2 W1.02 (WP-06, D-RM-05): the Tatva AI release scorecard, scored against the fixed
 * benchmark home. Categories and weights are the adaptation in TATVA-ROADMAP/10 section 3 of the
 * PDF's procurement scorecard: a proposal the founder confirms under D-RM-05, not PDF figures.
 *
 * Every category is scored 1 to 5. Correctness, editability, integration, reliability and cost are
 * scored by code on the benchmark; usefulness, safety and traceability come from two staff raters.
 * Decision: 4.2 or more roll out, 2.5 to below 4.2 pilot, below 2.5 do not use, any safety failure
 * reject whatever the score.
 */
export const ScorecardCategory = z.enum([
  'correctness',
  'editability',
  'integration',
  'usefulness',
  'reliability',
  'safety',
  'traceability',
  'cost',
]);
export type ScorecardCategory = z.infer<typeof ScorecardCategory>;

/** Weights in percent; they sum to 100. */
export const SCORECARD_WEIGHTS: Readonly<Record<ScorecardCategory, number>> = {
  correctness: 20,
  editability: 15,
  integration: 15,
  usefulness: 15,
  reliability: 10,
  safety: 10,
  traceability: 5,
  cost: 10,
};

export const SCORECARD_CATEGORY_LABELS: Readonly<Record<ScorecardCategory, string>> = {
  correctness: 'Correct against the benchmark',
  editability: 'Becomes an editable plan or record',
  integration: 'Flows into the plan, BOQ and approvals',
  usefulness: 'Useful to the homeowner or professional',
  reliability: 'Repeat runs agree; failures are clean',
  safety: 'Safety and privacy guards hold',
  traceability: 'Sources and levels shown',
  cost: 'Cost per run within budget',
};

/** Scored by code on the benchmark; the rest come from raters. */
export const CODE_SCORED: readonly ScorecardCategory[] = [
  'correctness',
  'editability',
  'integration',
  'reliability',
  'cost',
];
export const RATER_SCORED: readonly ScorecardCategory[] = ['usefulness', 'safety', 'traceability'];

export const SCORECARD_ROLL_OUT = 4.2;
export const SCORECARD_PILOT = 2.5;
/** A run is decided only after this many distinct raters. */
export const SCORECARD_RATERS = 2;

export const ScorecardDecision = z.enum(['pending', 'roll_out', 'pilot', 'do_not_use', 'reject']);
export type ScorecardDecision = z.infer<typeof ScorecardDecision>;

export const SCORECARD_DECISION_LABELS: Readonly<Record<ScorecardDecision, string>> = {
  pending: 'Waiting for raters',
  roll_out: 'Roll out',
  pilot: 'Pilot only',
  do_not_use: 'Do not use',
  reject: 'Rejected: safety failure',
};

const score = z.number().min(1).max(5);
export const ScorecardScores = z.partialRecord(ScorecardCategory, score);
export type ScorecardScores = z.infer<typeof ScorecardScores>;

/** The weighted total on the 1 to 5 scale, two decimals. Missing categories count as 1. */
export function weightedTotal(scores: ScorecardScores): number {
  let sum = 0;
  for (const c of ScorecardCategory.options) sum += (scores[c] ?? 1) * SCORECARD_WEIGHTS[c];
  return Math.round(sum) / 100;
}

/** The decision rule. Any safety failure rejects, whatever the total. */
export function scorecardDecision(
  total: number,
  safetyFailures: readonly string[],
): ScorecardDecision {
  if (safetyFailures.length > 0) return 'reject';
  if (total >= SCORECARD_ROLL_OUT) return 'roll_out';
  if (total >= SCORECARD_PILOT) return 'pilot';
  return 'do_not_use';
}

/** A decided run that blocks switching its capabilities on. */
export const BLOCKING_DECISIONS: readonly ScorecardDecision[] = ['reject', 'do_not_use'];

export const BENCHMARK_SET_VERSION = 'benchmark-home-v1';

export const CreateScorecardRun = z
  .object({
    release: z.string().trim().min(1).max(80),
    capabilities: z.array(AiCapability).min(1).max(AiCapability.options.length),
    adapter: z.string().trim().min(1).max(40),
  })
  .strict();
export type CreateScorecardRun = z.infer<typeof CreateScorecardRun>;

/** One rater's scores for a run (`POST /admin/ai/scorecard/{id}/ratings`). */
export const ScorecardRatingRequest = z
  .object({
    usefulness: score,
    safety: score,
    traceability: score,
    /** Any safety or privacy failure seen, in words; one rejects the run. */
    safety_failures: z.array(z.string().trim().min(1).max(200)).max(10),
  })
  .strict();
export type ScorecardRatingRequest = z.infer<typeof ScorecardRatingRequest>;

export const ScorecardCase = z
  .object({
    id: z.string(),
    ok: z.boolean(),
    /** Why a case failed, in words; null when it passed. */
    failure: z.string().nullable(),
  })
  .strict();
export type ScorecardCase = z.infer<typeof ScorecardCase>;

export const ScorecardRun = z
  .object({
    id: z.uuid(),
    release: z.string(),
    set_version: z.string(),
    adapter: z.string(),
    capabilities: z.array(AiCapability),
    category_scores: ScorecardScores,
    cases: z.array(ScorecardCase),
    weighted_total: z.number().nullable(),
    safety_failures: z.array(z.string()),
    rater_count: z.number().int().min(0),
    decision: ScorecardDecision,
    /** The run this one replaces (a decision is a new row, never an edit). */
    supersedes_id: z.uuid().nullable(),
    created_at: z.string(),
  })
  .strict();
export type ScorecardRun = z.infer<typeof ScorecardRun>;

export const ScorecardRunList = z.object({ data: z.array(ScorecardRun).max(100) }).strict();
export type ScorecardRunList = z.infer<typeof ScorecardRunList>;
