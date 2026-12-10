import { z } from 'zod';
import { GeometryErrorCode, InspectionReport } from './geometry';
import { PartFamily, PartId, PartSpec, PartSpecParams, PlanId } from './plan';

/**
 * AHS-P02.2: the API shapes around the part spec (doc 25 section 3). `PartSpec` itself lives on
 * `PlanFurniture` in `plan.ts` and is never redefined here. No route serves these yet: the
 * `part_model` switch is off and not built.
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
