import { z } from 'zod';
import { GeometryErrorCode, InspectionReport } from './geometry';
import { PartFamily, PartId, PartSpec, PartSpecParams, PlanId } from './plan';

/**
 * AHS-P02.2: the API shapes around the part spec (doc 25 section 3). `PartSpec` itself lives on
 * `PlanFurniture` in `plan.ts` and is never redefined here. AHS-P02.5 serves the read and the
 * person's own edit (`GET /plans/{id}/parts`, `POST /plans/{id}/parts/apply`) behind the
 * `part_model` switch (404 while off); the proposal and job shapes have no route yet.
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

/** One row of the part-by-part difference between the current piece and a proposal. */
export const PartDiffRow = z
  .object({
    part_id: PartId,
    change: z.enum(['added', 'removed', 'changed']),
    /** Which part fields changed (for `changed`), for example `frame`, `ops`, `finish_id`. */
    fields: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(12),
  })
  .strict();
export type PartDiffRow = z.infer<typeof PartDiffRow>;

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

export const GeometryJobStatus = z.enum(['queued', 'running', 'done', 'failed', 'cancelled']);
export type GeometryJobStatus = z.infer<typeof GeometryJobStatus>;

/** The API view of one geometry evaluation (AHS-P02.4 runs it). */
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
  })
  .strict();
export type GeometryJob = z.infer<typeof GeometryJob>;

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

export const PartCheckReport = z
  .object({
    spec_hash: sha256,
    findings: z.array(PartCheckFinding).max(200),
  })
  .strict();
export type PartCheckReport = z.infer<typeof PartCheckReport>;

/** AHS-P02.5: `GET /plans/{id}/parts?version=` (the current version when absent). */
export const PartsQuery = z.object({ version: z.coerce.number().int().min(1).optional() }).strict();
export type PartsQuery = z.infer<typeof PartsQuery>;

/** The pieces of one plan version that carry a part spec, in plan order. */
export const PartsView = z
  .object({
    plan_id: z.string().uuid(),
    version: z.number().int().min(1),
    pieces: z.array(z.object({ object_id: PlanId, part_spec: PartSpec }).strict()).max(500),
  })
  .strict();
export type PartsView = z.infer<typeof PartsView>;

/** The four part commands (doc 19 section 2); placement stays in the plan's furniture commands. */
export const PART_COMMAND_TYPES = [
  'set_part_spec',
  'edit_part_params',
  'set_part_finish',
  'clear_part_spec',
] as const;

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
]);
export type PartCommandInput = z.infer<typeof PartCommandInput>;

/**
 * `POST /plans/{id}/parts/apply` (`Idempotency-Key` required). Each command is checked against the
 * allow-list by the server first, so a placement command is answered `PART_SPEC_INVALID` with rule
 * `part.route_placement` (a pointer to the plan commands), not a bare validation failure.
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

/** The new version; validation records are filled by AHS-P02.8 (empty until then). */
export const ApplyPartCommandsResult = z
  .object({
    version: z.number().int().min(1),
    validation_record_ids: z.array(z.string().uuid()).max(50),
  })
  .strict();
export type ApplyPartCommandsResult = z.infer<typeof ApplyPartCommandsResult>;
