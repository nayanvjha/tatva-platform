import { z } from 'zod';
import { GeometryErrorCode, InspectionReport, MAX_GEOMETRY_PARTS } from './geometry';
import {
  PartFamily,
  PartId,
  PartRole,
  PartSpec,
  PartSpecParams,
  PlanFindingSeverity,
  PlanId,
  PlanRuleBasis,
} from './plan';

/**
 * AHS-P02.2: the API shapes around the part spec (doc 25 section 3). `PartSpec` itself lives on
 * `PlanFurniture` in `plan.ts` and is never redefined here. AHS-P02.5 serves the read and the
 * person's own edit (`GET /plans/{id}/parts`, `POST /plans/{id}/parts/apply`) behind the
 * `part_model` switch (404 while off). AHS-P02.4 serves the geometry job shapes
 * (`/plans/{id}/geometry-jobs`). AHS-P02.6 serves approve and reject of a stored proposal.
 */

/**
 * What a Tatva AI proposal may carry: a family and its params, nothing else. Parts, envelope and
 * frames are computed by the family generator in code (doc 19 rule 5), so `parts` is refused.
 */
export const PartSpecProposalInput = z
  .object({
    family: PartFamily,
    params: PartSpecParams,
  })
  .strict();
export type PartSpecProposalInput = z.infer<typeof PartSpecProposalInput>;

const mmInt = z.number().int().min(-200_000).max(200_000);
const mmXyz = z.tuple([mmInt, mmInt, mmInt]);
const DiffFinishId = z.string().trim().min(1).max(80);

/**
 * AHS-P03.2: a part's box in the piece's local frame (mm), from the generator's own boxes
 * (`partBoxMm`, the compiler's `expected` boxes), never read back from a mesh.
 */
export const PartBoxMm = z.object({ min: mmXyz, max: mmXyz }).strict();
export type PartBoxMm = z.infer<typeof PartBoxMm>;

/**
 * One row of the part-by-part difference between two specs of one piece (AHS-P02.2; AHS-P03.2
 * adds the boxes, the params and the finishes). Computed by code (`diffPartSpecs`), so a preview,
 * the apply answer and Tatva AI's explanation show the same rows.
 */
export const PartDiffRow = z
  .object({
    part_id: PartId,
    change: z.enum(['added', 'removed', 'changed']),
    /** Which part fields changed (for `changed`), for example `frame`, `ops`, `finish_id`. */
    fields: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(12),
    /** Null for an added part. */
    bbox_before: PartBoxMm.nullable(),
    /** Null for a removed part. */
    bbox_after: PartBoxMm.nullable(),
    /** Changed family params that the family declares as driving this part (`drives`). */
    params_changed: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(40),
    finish_before: DiffFinishId.nullable(),
    finish_after: DiffFinishId.nullable(),
  })
  .strict();
export type PartDiffRow = z.infer<typeof PartDiffRow>;

const PiecePlace = z
  .object({
    x_mm: mmInt,
    y_mm: mmInt,
    rotation_deg: z.number().min(0).lt(360),
  })
  .strict();

/**
 * AHS-P03.2: what happened to the whole piece: its envelope (from the spec), its place on the
 * plan, whether its footprint moved or changed, and whether it now lacks walking space (layer 3,
 * a warning, re-checked whenever the footprint changed). A move or turn leaves the spec alone.
 */
export const PieceChange = z
  .object({
    object_id: PlanId,
    envelope_before: mmXyz.nullable(),
    envelope_after: mmXyz.nullable(),
    at_before: PiecePlace,
    at_after: PiecePlace,
    spec_changed: z.boolean(),
    footprint_changed: z.boolean(),
    /** Null when the footprint did not change, so nothing was re-checked. */
    clearance_shortfall: z.boolean().nullable(),
  })
  .strict();
export type PieceChange = z.infer<typeof PieceChange>;

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);

/** A proposal ready for review: the spec is computed by code from `PartSpecProposalInput`. */
export const PartSpecProposal = z
  .object({
    /** The `ai_runs` id of the run that proposed it. */
    proposal_id: z.string().uuid(),
    plan_id: z.string().uuid(),
    base_version: z.number().int().min(1),
    object_id: PlanId,
    spec: PartSpec,
    spec_hash: sha256,
    diff: z.array(PartDiffRow).max(240),
    missing: z.array(z.string().max(80)).max(20),
    expires_at: z.string().datetime(),
  })
  .strict();
export type PartSpecProposal = z.infer<typeof PartSpecProposal>;

/**
 * AHS-P02.6: `POST /plans/{id}/parts/proposals/{pid}/approve` (`Idempotency-Key` required). The
 * proposal is read from its run on the server; the body names only the version it was shown on.
 * The answer is `ApplyPartCommandsResult` (the new version). Acceptance is recorded on the run and
 * the version, never in `approvals` (D-AHS-13).
 */
export const ApprovePartProposal = z.object({ base_version: z.number().int().min(1) }).strict();
export type ApprovePartProposal = z.infer<typeof ApprovePartProposal>;

/** AHS-P02.6: `POST /plans/{id}/parts/proposals/{pid}/reject` (204). Kept for AHS-P10.3. */
export const RejectPartProposal = z
  .object({ reason: z.string().trim().max(200).nullable() })
  .strict();
export type RejectPartProposal = z.infer<typeof RejectPartProposal>;

export const GeometryJobStatus = z.enum(['queued', 'running', 'done', 'failed', 'cancelled']);
export type GeometryJobStatus = z.infer<typeof GeometryJobStatus>;

/**
 * The API view of one geometry evaluation (AHS-P02.4 runs it). `artefacts` are file ids the member
 * never opens directly: the GLB is read through the plan's preview route.
 */
export const GeometryJob = z
  .object({
    job_id: z.string().uuid(),
    status: GeometryJobStatus,
    spec_hash: sha256,
    artefacts: z
      .object({
        glb_file_id: z.string().uuid().nullable(),
        png_file_id: z.string().uuid().nullable(),
      })
      .strict(),
    inspection: InspectionReport.nullable(),
    error_code: GeometryErrorCode.nullable(),
    /** AHS-P02.7: the Tatva AI proposal this preview shows, or null for the piece's stored spec. */
    proposal_id: z.string().uuid().nullable(),
    /**
     * AHS-P02.9: true when the pure TypeScript `ts-box` executor built (or builds) this preview
     * because `geometry.executor_enabled` is off. The app labels such a preview "Simplified 3D".
     */
    simplified: z.boolean(),
  })
  .strict();
export type GeometryJob = z.infer<typeof GeometryJob>;

/**
 * AHS-P02.4: `POST /plans/{id}/geometry-jobs`. The piece's stored spec at `version` is built by the
 * worker; the body names it and never carries a spec or a program.
 *
 * AHS-P02.7: with `proposal_id`, the spec is the caller's own stored Tatva AI proposal for this
 * plan (`ai_runs.output.part_proposal`), not yet expired; `version` and `object_id` must equal the
 * proposal's `base_version` and `object_id`. The spec is still read by the server, never sent.
 */
export const GeometryJobRequest = z
  .object({
    version: z.number().int().min(1),
    object_id: PlanId,
    proposal_id: z.string().uuid().optional(),
  })
  .strict();
export type GeometryJobRequest = z.infer<typeof GeometryJobRequest>;

/** `GET /plans/{id}/geometry-jobs?cursor=`: newest first, 20 a page; the cursor is opaque. */
export const GeometryJobsQuery = z
  .object({
    cursor: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,120}$/)
      .optional(),
  })
  .strict();
export type GeometryJobsQuery = z.infer<typeof GeometryJobsQuery>;

export const GeometryJobList = z
  .object({ items: z.array(GeometryJob).max(20), next_cursor: z.string().nullable() })
  .strict();
export type GeometryJobList = z.infer<typeof GeometryJobList>;

/**
 * `GET /plans/{id}/parts/{object_id}/preview.glb?version=` (the current version when absent): the
 * preview of the piece's stored spec. AHS-P02.7: `proposal_id` asks for the preview of the caller's
 * own proposal instead (its base version; `version`, when given, must match).
 */
export const PartPreviewQuery = z
  .object({
    version: z.coerce.number().int().min(1).optional(),
    proposal_id: z.string().uuid().optional(),
  })
  .strict();
export type PartPreviewQuery = z.infer<typeof PartPreviewQuery>;

/** One part-spec check finding (doc 20 layer 1). A stub until the compiler adds PS-03 and PS-06+. */
export const PartCheckFinding = z
  .object({
    rule: z.string().regex(/^PS-\d{2}$/),
    severity: z.enum(['error', 'warning']),
    part_id: PartId.nullable(),
    message: z.string().min(1).max(200),
  })
  .strict();
export type PartCheckFinding = z.infer<typeof PartCheckFinding>;

/**
 * AHS-P02.8: one finding of the part checks (doc 20 layers 1 to 3), computed by code. `id` is
 * stable for the same rule, piece and parts (`G-06:table_1:leg_fl:leg_fr`), so a repair attempt
 * and a record can name it. `measured` and `allowed` are code-computed numbers in `unit`, never a
 * model's. Layer 1 is the spec rules (`PS-*`, `G-12`, the cabinet rules), layer 2 the executor
 * inspection (`G-02` to `G-09`, read from the preview job), layer 3 the plan checks (`PL-*`).
 * Every tolerance is a proposal (doc 20 section 8b; D-AHS-10), not a calibrated gate. A passing
 * report never says a piece is strong, stable or buildable.
 */
export const PartFinding = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_.:-]{1,160}$/),
    rule_id: z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/),
    layer: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    severity: PlanFindingSeverity,
    object_id: PlanId,
    /** The part the finding is about, or null for the whole piece. */
    part_id: z.string().max(64).nullable(),
    /** The second part of a pair rule (`G-06`, `G-07`), else null. */
    other_part_id: z.string().max(64).nullable(),
    measured: z.number().refine(Number.isFinite).nullable(),
    allowed: z.number().refine(Number.isFinite).nullable(),
    unit: z.enum(['mm', 'mm3', 'ratio', 'count']).nullable(),
    basis: PlanRuleBasis,
    source: z.string().max(120).nullable(),
    message: z.string().min(1).max(200),
  })
  .strict();
export type PartFinding = z.infer<typeof PartFinding>;

export const PartCheckStatus = z.enum(['pass', 'fail', 'incomplete']);
export type PartCheckStatus = z.infer<typeof PartCheckStatus>;

/**
 * AHS-P02.8: the part checks of one or more pieces of one plan version. A piece fails on any error;
 * it is `incomplete` while layer 2 has no inspection (no built preview of that spec yet), and
 * `pass` only when every layer that applies ran without an error. Warnings never fail a piece
 * (clearance shortfalls stay warnings, D-BF-0901).
 */
export const PartCheckReport = z
  .object({
    status: PartCheckStatus,
    checks_version: z.string().min(1).max(40),
    pieces: z
      .array(
        z
          .object({
            object_id: PlanId,
            status: PartCheckStatus,
            /** The layers that ran for this piece (layer 2 only with an inspection). */
            layers: z.array(z.union([z.literal(1), z.literal(2), z.literal(3)])).max(3),
          })
          .strict(),
      )
      .max(20),
    findings: z.array(PartFinding).max(500),
  })
  .strict();
export type PartCheckReport = z.infer<typeof PartCheckReport>;

/**
 * AHS-P02.8: `POST /plans/{id}/parts/checks` (any reader; synchronous, engine only, no Tatva AI
 * call). The pieces of `version` to check; layer 2 reads the inspection of a built preview of the
 * same spec from the server, never from the body.
 */
export const PartChecksRequest = z
  .object({
    version: z.number().int().min(1),
    object_ids: z.array(PlanId).min(1).max(20),
  })
  .strict();
export type PartChecksRequest = z.infer<typeof PartChecksRequest>;

/**
 * AHS-P02.8: the `validation_methods` rows the part checks record under (seed 128, all `draft`).
 * The layer is 42/05 section 2's (2 geometry and dimension, 3 rule-based constraints), not doc 20's
 * own layer number: the spec rules and the plan checks are rules (3); the executor inspection
 * measures geometry (2).
 */
export const PART_CHECK_METHODS = {
  'part.spec_rules': { version: '1', layer: 3 },
  'part.inspection': { version: '1', layer: 2 },
  'part.room_clearance': { version: '1', layer: 3 },
  'plan.validate': { version: '1', layer: 3 },
} as const;
export type PartCheckMethodId = keyof typeof PART_CHECK_METHODS;
export const PART_CHECK_METHOD_IDS = Object.keys(PART_CHECK_METHODS) as PartCheckMethodId[];

/** AHS-P02.5: `GET /plans/{id}/parts?version=` (the current version when absent). */
export const PartsQuery = z.object({ version: z.coerce.number().int().min(1).optional() }).strict();
export type PartsQuery = z.infer<typeof PartsQuery>;

/**
 * AHS-P03.3: the label every part check view carries (doc 17 P4). A check that passes never says a
 * piece is strong, stable, buildable or safe (P5).
 */
export const PART_PREVIEW_LABEL = 'Geometry preview, not manufacturing-ready';

/**
 * AHS-P03.3: the piece's checks in three words. `needs_attention` when any finding is an error or
 * a warning; `could_not_check` when nothing was found but the 3D preview of this spec has not been
 * built (layer 2 did not run); `pass` only when every layer that applies ran without one.
 */
export const PartInspectionSummary = z.enum(['pass', 'needs_attention', 'could_not_check']);
export type PartInspectionSummary = z.infer<typeof PartInspectionSummary>;

const mm3 = z.number().refine(Number.isFinite).min(0);

/**
 * AHS-P03.3: one part's measures, computed by code: from the built preview's inspection when there
 * is one (`measured_from: 'preview'`), else from the spec's own boxes. `name` is written by code
 * from the part id (never member text). `volume_mm3` is null for a part whose shape is not planar
 * and has no preview yet; `watertight` is null without a preview. Contacts are the parts whose
 * boxes share a face with this one; intersections the parts whose boxes overlap it by more than
 * the G-06 tolerance (`joint` true for a declared joint, which G-06 allows).
 */
export const PartInspectionRow = z
  .object({
    part_id: PartId,
    name: z.string().min(1).max(80),
    role: PartRole,
    size_mm: z.tuple([z.number().int().min(0), z.number().int().min(0), z.number().int().min(0)]),
    volume_mm3: mm3.nullable(),
    watertight: z.boolean().nullable(),
    contacts: z.array(PartId).max(MAX_GEOMETRY_PARTS),
    intersections: z
      .array(z.object({ part_id: PartId, volume_mm3: mm3, joint: z.boolean() }).strict())
      .max(MAX_GEOMETRY_PARTS),
  })
  .strict();
export type PartInspectionRow = z.infer<typeof PartInspectionRow>;

/**
 * AHS-P03.3: one part check finding in plain words. `sentence` and `rule_line` are written by code
 * from the rule id, the part names and the computed numbers; the finding's engine message is never
 * copied (a plan message can carry a person's labels). `status` uses the checks screen's words.
 */
export const PartInspectionFinding = z
  .object({
    id: PartFinding.shape.id,
    rule_id: PartFinding.shape.rule_id,
    layer: PartFinding.shape.layer,
    severity: PlanFindingSeverity,
    status: z.enum(['important_issue', 'needs_attention', 'looks_good']),
    part_id: z.string().max(64).nullable(),
    other_part_id: z.string().max(64).nullable(),
    measured: PartFinding.shape.measured,
    allowed: PartFinding.shape.allowed,
    unit: PartFinding.shape.unit,
    basis: PlanRuleBasis,
    sentence: z.string().min(1).max(240),
    rule_line: z.string().min(1).max(240),
  })
  .strict();
export type PartInspectionFinding = z.infer<typeof PartInspectionFinding>;

/**
 * AHS-P03.3: the inspection and check findings of one piece (doc 20 layers 1 to 3, AHS-P02.8's
 * `partChecks`), readable by a person and by later parts. Read only; nothing here is a model's.
 */
export const PartInspectionView = z
  .object({
    object_id: PlanId,
    summary: PartInspectionSummary,
    summary_text: z.string().min(1).max(200),
    label: z.literal(PART_PREVIEW_LABEL),
    checks_version: z.string().min(1).max(40),
    measured_from: z.enum(['preview', 'spec']),
    layers: z.array(z.union([z.literal(1), z.literal(2), z.literal(3)])).max(3),
    parts: z.array(PartInspectionRow).max(MAX_GEOMETRY_PARTS),
    findings: z.array(PartInspectionFinding).max(500),
  })
  .strict();
export type PartInspectionView = z.infer<typeof PartInspectionView>;

/**
 * The pieces of one plan version that carry a part spec, in plan order. AHS-P03.3: each carries
 * its `checks` (the newest built preview of the same spec for layer 2, else `could_not_check`).
 */
export const PartsView = z
  .object({
    plan_id: z.string().uuid(),
    version: z.number().int().min(1),
    pieces: z
      .array(
        z
          .object({
            object_id: PlanId,
            part_spec: PartSpec,
            checks: PartInspectionView.nullable(),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();
export type PartsView = z.infer<typeof PartsView>;

/**
 * The part commands (doc 19 section 2); placement stays in the plan's furniture commands.
 * AHS-P03.2 adds `set_part_dimension`, rewritten by code into `edit_part_params`.
 */
export const PART_COMMAND_TYPES = [
  'set_part_spec',
  'edit_part_params',
  'set_part_finish',
  'clear_part_spec',
  'set_part_dimension',
] as const;

/**
 * AHS-P03.2: what `/parts/apply` takes: the part commands plus the two piece transforms, which
 * are the plan's own `move_furniture` and `rotate_furniture` (same shape, keyed by `id`) and never
 * change the spec. Adding, resizing and removing a piece stay plan commands.
 */
export const PART_APPLY_COMMAND_TYPES = [
  ...PART_COMMAND_TYPES,
  'move_furniture',
  'rotate_furniture',
] as const;

/** AHS-P03.2: the largest dimension a person may type for one part (doc 19 rule 4, an estimate). */
export const PART_DIMENSION_MAX_MM = 6_000;

const FinishId = z.string().trim().min(1).max(80);
export const PartCommandInput = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('set_part_spec'),
      furniture_id: PlanId,
      family: PartFamily,
      params: PartSpecParams,
      family_version: z
        .string()
        .regex(/^[a-z_]+@\d+$/)
        .optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('edit_part_params'),
      furniture_id: PlanId,
      /** Absolute values; an "adjust by +50" intent is resolved by code before the command. */
      params: PartSpecParams,
      preserve: z.array(PartId).max(240).optional(),
      upgrade: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('set_part_finish'),
      furniture_id: PlanId,
      part_id: PartId,
      finish_id: FinishId,
    })
    .strict(),
  z.object({ type: z.literal('clear_part_spec'), furniture_id: PlanId }).strict(),
  z
    .object({
      type: z.literal('set_part_dimension'),
      furniture_id: PlanId,
      part_id: PartId,
      /** An axis of the piece's local frame: x width, y depth, z height. */
      axis: z.enum(['x', 'y', 'z']),
      /** The part's new size on that axis; the param that drives it is found by code. */
      value_mm: z.number().int().min(0).max(PART_DIMENSION_MAX_MM),
    })
    .strict(),
]);
export type PartCommandInput = z.infer<typeof PartCommandInput>;

/** The plan's `move_furniture` (an absolute centre or a relative step, exactly one). */
export const MoveFurnitureInput = z
  .object({
    type: z.literal('move_furniture'),
    id: PlanId,
    to: z.object({ x_mm: mmInt, y_mm: mmInt }).strict().optional(),
    by: z.object({ dx_mm: mmInt, dy_mm: mmInt }).strict().optional(),
  })
  .strict()
  .refine((c) => (c.to === undefined) !== (c.by === undefined), {
    error: 'give exactly one of to or by',
  });
export type MoveFurnitureInput = z.infer<typeof MoveFurnitureInput>;

/** The plan's `rotate_furniture` (quarter turns only). */
export const RotateFurnitureInput = z
  .object({
    type: z.literal('rotate_furniture'),
    id: PlanId,
    rotation_deg: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  })
  .strict();
export type RotateFurnitureInput = z.infer<typeof RotateFurnitureInput>;

/** One `/parts/apply` command after the allow-list (AHS-P03.2). */
export const PartApplyCommandInput = z.union([
  PartCommandInput,
  MoveFurnitureInput,
  RotateFurnitureInput,
]);
export type PartApplyCommandInput = z.infer<typeof PartApplyCommandInput>;

/**
 * `POST /plans/{id}/parts/apply` (`Idempotency-Key` required). Each command is checked against the
 * allow-list (`PART_APPLY_COMMAND_TYPES`) by the server first, so another placement command (add,
 * resize, remove) is answered `PART_SPEC_INVALID` with rule `part.route_placement` (a pointer to
 * the plan commands), not a bare validation failure.
 */
export const ApplyPartCommands = z
  .object({
    base_version: z.number().int().min(1),
    object_id: PlanId,
    commands: z
      .array(z.object({ type: z.string().trim().min(1).max(40) }).passthrough())
      .min(1)
      .max(20),
  })
  .strict();
export type ApplyPartCommands = z.infer<typeof ApplyPartCommands>;

/**
 * The new version. AHS-P02.8: approving a Tatva AI proposal records its part checks in
 * `validation_records` (one row per method) and lists their ids; a person's own apply records
 * none. AHS-P03.2 adds the code-computed difference from `base_version` (the same rows on a replay) and the piece's
 * change (null when nothing changed).
 */
export const ApplyPartCommandsResult = z
  .object({
    version: z.number().int().min(1),
    validation_record_ids: z.array(z.string().uuid()).max(50),
    diff: z.array(PartDiffRow).max(240),
    piece: PieceChange.nullable(),
  })
  .strict();
export type ApplyPartCommandsResult = z.infer<typeof ApplyPartCommandsResult>;

// ---------------------------------------------------------------------------------------------
// AHS-P02.7 part B: Tatva AI part proposals (`POST /plans/{id}/parts/proposals`)

/** `POST /plans/{id}/parts/proposals` (`Idempotency-Key` required): one piece, the person's words. */
export const PartProposalRequest = z
  .object({
    base_version: z.number().int().min(1),
    object_id: PlanId,
    message: z.string().trim().min(1).max(600),
  })
  .strict();
export type PartProposalRequest = z.infer<typeof PartProposalRequest>;

/**
 * Why a proposal call answered a question instead of a proposal. `ask_user`: Tatva AI asked;
 * `unknown_object`: the call named a piece the plan version does not have; `object_mismatch`: it
 * named another piece than the one asked about; `missing`: no length came with the person's words;
 * `validation_failed`: the value is out of range or impossible (asked about, never clamped);
 * `has_spec`, `no_spec`, `locked`, `nothing`: as the words say; `unavailable`: Tatva AI's answer
 * was refused by the checks or did not come back. AHS-P02.8 `checks_failed`: the part checks still
 * found an error after the automatic repairs (at most two), so nothing is proposed.
 */
export const PartProposalQuestionReason = z.enum([
  'ask_user',
  'unknown_object',
  'object_mismatch',
  'missing',
  'validation_failed',
  'has_spec',
  'no_spec',
  'locked',
  'nothing',
  'unavailable',
  'checks_failed',
]);
export type PartProposalQuestionReason = z.infer<typeof PartProposalQuestionReason>;

/**
 * The answer of one proposal call (201; also `GET /plans/{id}/parts/proposals/{pid}`). Every kind
 * names the `ai_runs` id it was stored under. A proposal is never applied here: AHS-P02.6 applies
 * it after a person approves. `summary` and `question` are written by code (a model question
 * carries no measurement). No preview yet: the geometry job attaches after AHS-P02.4.
 */
export const PartProposalResult = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('proposal'),
      proposal: PartSpecProposal,
      summary: z.string().min(1).max(300),
      /**
       * AHS-P02.8: the part checks of the proposal on a copy of the plan (layers 1 and 3; layer 2
       * waits for the preview, so the status is `incomplete` until then). Absent on older runs.
       */
      checks: PartCheckReport.optional(),
      /** AHS-P02.8: automatic repairs made before this answer (0 to 2). Absent on older runs. */
      repairs: z.number().int().min(0).max(2).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('question'),
      run_id: z.string().uuid(),
      reason: PartProposalQuestionReason,
      question: z.string().min(1).max(200),
      /** The part rule a refused value broke (`validation_failed`), else null. */
      rule: z.string().max(40).nullable(),
      /** AHS-P02.8 (`checks_failed`): the findings that stopped the repairs. */
      findings: z.array(PartFinding).max(50).optional(),
      /** AHS-P02.8: automatic repairs made before this answer (0 to 2). Absent on older runs. */
      repairs: z.number().int().min(0).max(2).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('route'),
      run_id: z.string().uuid(),
      /** nl-trial 8: placing a piece is a plan change, not a part edit. */
      route: z.literal('placement'),
      text: z.string().min(1).max(200),
    })
    .strict(),
]);
export type PartProposalResult = z.infer<typeof PartProposalResult>;
