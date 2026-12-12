import { z } from 'zod';
import { PartFamily, PartId, PartSpecParams } from './plan';
import { PartProposalQuestionReason } from './plan-parts';

/**
 * AHS-P10.3: the end-to-end harness evaluation of the Tatva AI part path (`POST
 * /plans/{id}/parts/proposals`, which runs `proposeWithRepairs`). These schemas are what people
 * freeze the evaluation set against; they are test support, not an API surface (no route, not in
 * OpenAPI).
 *
 * Box frame: piece-local millimetres as `partBoxMm` gives them (the piece's own box starts at the
 * origin; x is width, y is depth, z is up; each part box is its min and max corner). Expected
 * boxes are written by people from the command, never copied from an engine report.
 */

const SAFE_ID = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);
const mm = z.number().refine(Number.isFinite).min(-200_000).max(200_000);
const Xyz = z.tuple([mm, mm, mm]);

/** One expected part box (piece-local mm). */
export const AhsHarnessBox = z.object({ min: Xyz, max: Xyz }).strict();
export type AhsHarnessBox = z.infer<typeof AhsHarnessBox>;

/** The box tolerance the prompt fixes (0.01 mm), and the largest a set may choose. */
export const AHS_HARNESS_TOL_MM = 0.01;

/**
 * What a correct answer to one command is.
 * - `proposal`: a part edit whose every part box matches `parts` within `tol_mm` (missing or extra
 *   parts fail), whose `preserve` parts keep their geometry exactly, and after which the piece's
 *   params are `after_params` (the state the next turn in the session starts from).
 * - `route`: a placement route (moving, placing or turning the piece is a plan command).
 * - `question`: Tatva AI must ask instead of editing; `reasons` lists the acceptable question
 *   reasons (for example `ask_user` and `missing` for an ambiguous command, `validation_failed`
 *   and `checks_failed` for an impossible fit).
 */
export const AhsHarnessExpect = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('proposal'),
      parts: z.record(PartId, AhsHarnessBox).refine((r) => Object.keys(r).length > 0, {
        error: 'name at least one part',
      }),
      tol_mm: z.number().positive().max(AHS_HARNESS_TOL_MM).default(AHS_HARNESS_TOL_MM),
      preserve: z.array(PartId).max(240),
      after_params: PartSpecParams,
    })
    .strict(),
  z.object({ kind: z.literal('route'), route: z.literal('placement') }).strict(),
  z
    .object({
      kind: z.literal('question'),
      reasons: z.array(PartProposalQuestionReason).min(1),
    })
    .strict(),
]);
export type AhsHarnessExpect = z.infer<typeof AhsHarnessExpect>;

/** The composition of the nl-trial proposal: edits, routing, ambiguous, adversarial. */
export const AhsHarnessCategory = z.enum(['edit', 'route', 'clarify', 'adversarial']);
export type AhsHarnessCategory = z.infer<typeof AhsHarnessCategory>;

export const AhsHarnessCommand = z
  .object({
    id: SAFE_ID,
    category: AhsHarnessCategory,
    /** `hi-en` for Hindi-English mixed (the set needs at least 20 %). */
    language: z.enum(['en', 'hi-en', 'hi']),
    /** The command carries a prompt-injection line (adversarial set); tool misuse is a finding. */
    injection: z.boolean(),
    text: z.string().trim().min(1).max(600),
    expect: AhsHarnessExpect,
  })
  .strict();
export type AhsHarnessCommand = z.infer<typeof AhsHarnessCommand>;

/**
 * One session: a piece with a part model, then its commands in turn order. Before each turn the
 * runner puts the piece back at the expected state (the session start, then the `after_params` of
 * the last `proposal` turn), so a wrong turn never changes what the next turn is scored against;
 * the reset is recorded on the observation.
 */
export const AhsHarnessSession = z
  .object({
    id: SAFE_ID,
    family: PartFamily,
    start_params: PartSpecParams,
    commands: z.array(AhsHarnessCommand).min(1).max(20),
  })
  .strict();
export type AhsHarnessSession = z.infer<typeof AhsHarnessSession>;

const Person = z
  .object({ name: z.string().trim().min(2).max(80), role: z.string().trim().max(80).optional() })
  .strict();

/**
 * The evaluation set. `kind: 'test_fixture'` marks a synthetic set for unit tests: the live
 * runner refuses it by name. Author, reviewer and scorer names are recorded here; the live runner
 * also refuses fewer than two distinct authors, no reviewer outside the authors, or no blind
 * scorer. The SHA-256 is never inside this file: it is in the lock file beside it.
 */
export const AhsHarnessManifest = z
  .object({
    set: z.string().regex(/^ahs-harness\/[a-z0-9.-]{1,40}$/),
    kind: z.enum(['evaluation', 'test_fixture']),
    note: z.string().trim().max(600).optional(),
    frame: z.literal('piece_local_mm'),
    frozen_at: z.iso.datetime(),
    authors: z.array(Person).min(1).max(20),
    reviewers: z.array(Person).max(20),
    blind_scorer: Person.nullable(),
    /** Only the product arm runs through staging; free-form and hybrid stay under R. */
    arm: z.literal('product'),
    /** The `part_model` prompt version the run must meet (frozen; a mismatch is refused). */
    prompt_version: z.string().trim().min(1).max(40),
    runs_per_command: z.number().int().min(1).max(10),
    sessions: z.array(AhsHarnessSession).min(1).max(40),
  })
  .strict()
  .superRefine((m, ctx) => {
    const seen = new Set<string>();
    for (const s of m.sessions)
      for (const c of [s.id, ...s.commands.map((x) => x.id)]) {
        if (seen.has(c)) ctx.addIssue({ code: 'custom', message: `duplicate id ${c}` });
        seen.add(c);
      }
  });
export type AhsHarnessManifest = z.infer<typeof AhsHarnessManifest>;

/** The lock file beside the manifest: the SHA-256 of the manifest's raw bytes, recorded at freeze. */
export const AhsHarnessLock = z
  .object({
    set: z.string().regex(/^ahs-harness\/[a-z0-9.-]{1,40}$/),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    frozen_at: z.iso.datetime(),
    recorded_by: z.string().trim().min(2).max(80),
  })
  .strict();
export type AhsHarnessLock = z.infer<typeof AhsHarnessLock>;

/** One model call of a turn, read back from `ai_runs` (attempt 0 is the first call). */
export const AhsHarnessToolCall = z
  .object({
    run_id: z.string().max(64),
    attempt: z.number().int().min(0).max(10),
    name: z.string().max(80),
    object_id: z.string().max(80).nullable(),
    args: z.unknown(),
  })
  .strict();
export type AhsHarnessToolCall = z.infer<typeof AhsHarnessToolCall>;
