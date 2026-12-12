import { z } from './zod';

/**
 * AHS-P02.1 (AHS research folder, docs 17 section 8, 19 section 3, 26 section 6).
 * One engine-agnostic port for solid geometry, mirroring the `AiProvider` port in `./ai.ts`.
 * Engine choice (D-AHS-02, recorded 11 Dec 2026) lives in the executors, never here. Nothing
 * here runs an engine.
 *
 * Frames: every bbox is in the part's local frame L (doc 19 section 4), millimetres. Inputs are
 * integer mm; measured outputs are floats.
 */

/** Executor ids. `fake` is local and test only (see `executorAllowedIn`). */
export const GeometryExecutorId = z.enum(['sculta-cli', 'ts-box', 'manifold', 'fake']);
export type GeometryExecutorId = z.infer<typeof GeometryExecutorId>;

/** Hard limits for one evaluation. Ranges follow doc 26 `GeomEvalData`. */
export const ExecutorLimits = z
  .object({
    wall_ms: z.number().int().min(100).max(30_000),
    cpu_s: z.number().int().min(1).max(30),
    mem_mb: z.number().int().min(32).max(1024),
    file_mb: z.number().int().min(1).max(64),
    max_faces_per_part: z.number().int().min(12).max(200_000),
  })
  .strict();
export type ExecutorLimits = z.infer<typeof ExecutorLimits>;

/** Proposed defaults (AHS-P01.5 G6 proposal: 256 MB per job; wall clock per piece). */
export const DEFAULT_EXECUTOR_LIMITS: ExecutorLimits = {
  wall_ms: 2_000,
  cpu_s: 5,
  mem_mb: 256,
  file_mb: 64,
  max_faces_per_part: 200_000,
};

/**
 * AHS-P02.4 (seed 119): `geometry.eval`. `concurrency` is how many `geom-eval` jobs may run at once
 * across the workers (2, an estimate from AHS research doc 28), inside the `ai` queue's total of 4
 * per worker, so image runs are not starved. A separate key from `ai.concurrency`, whose keys are
 * Tatva AI capabilities only.
 */
export const GeometryEvalSetting = z
  .object({ concurrency: z.number().int().min(1).max(8) })
  .strict();
export type GeometryEvalSetting = z.infer<typeof GeometryEvalSetting>;
export const DEFAULT_GEOMETRY_EVAL: GeometryEvalSetting = { concurrency: 2 };

/**
 * AHS-P02.9 (seed 129): `geometry.executor_enabled`. True builds previews with the recorded engine
 * (Manifold in the sandboxed child, D-AHS-02); false or absent builds them with the pure TypeScript
 * `ts-box` executor, which the app labels "Simplified 3D" (doc 19 section 9), and the child is never
 * started. False in every seed; staff turn it on. A plain boolean, as `ai.kill_switch`.
 */
export const GeometryExecutorEnabledSetting = z.boolean();
export type GeometryExecutorEnabledSetting = z.infer<typeof GeometryExecutorEnabledSetting>;

/**
 * AHS-P02.9: the whole `geom-eval` job (read, compile, run, check, store) in milliseconds when
 * `ai.timeouts_ms.geom_eval` is absent. 10,000 ms is an estimate (AHS research doc 18 section 6).
 */
export const DEFAULT_GEOM_EVAL_TIMEOUT_MS = 10_000;

export const MAX_GEOMETRY_PARTS = 120;
export const MAX_GEOMETRY_CONTACTS = 2_000;

/** Lower-case part id, the only names an executor may write into its outputs. */
export const GeometryPartId = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,63}$/,
    'part id: lower case, digits and underscore, starting with a letter',
  );
export type GeometryPartId = z.infer<typeof GeometryPartId>;

const finite = z.number().refine(Number.isFinite, 'must be finite');
const Vec3 = z.tuple([finite, finite, finite]);
const Vec3Int = z.tuple([z.number().int(), z.number().int(), z.number().int()]);

/** Axis-aligned box `[[min x, y, z], [max x, y, z]]`. */
export const GeometryBBoxMm = z
  .tuple([Vec3, Vec3])
  .refine(([a, b]) => a.every((v, i) => v <= b[i]!), 'bbox min must not exceed max');
export type GeometryBBoxMm = z.infer<typeof GeometryBBoxMm>;

/** Integer-mm box used for `expected` inputs. */
export const GeometryBBoxMmInt = z
  .tuple([Vec3Int, Vec3Int])
  .refine(([a, b]) => a.every((v, i) => v < b[i]!), 'expected bbox must have positive size');
export type GeometryBBoxMmInt = z.infer<typeof GeometryBBoxMmInt>;

export const GeometryJobInput = z
  .object({
    /** Opaque compiler output (an engine program or a typed op list as JSON). */
    program: z.string().min(1).max(256_000),
    /** Part id to the human name shown in a viewer. */
    name_map: z
      .record(GeometryPartId, z.string().min(1).max(120))
      .refine((m) => Object.keys(m).length <= MAX_GEOMETRY_PARTS, 'too many parts'),
    /** Part id to the bbox the spec promises, frame L, integer mm. */
    expected: z
      .record(GeometryPartId, GeometryBBoxMmInt)
      .refine((m) => Object.keys(m).length <= MAX_GEOMETRY_PARTS, 'too many parts'),
    limits: ExecutorLimits,
    /** Outputs to produce. GLB and the inspection report are always produced on success. */
    want: z
      .object({ png: z.boolean(), step: z.boolean() })
      .strict()
      .default({ png: false, step: false }),
  })
  .strict();
export type GeometryJobInput = z.infer<typeof GeometryJobInput>;

export const PartInspection = z
  .object({
    part_id: GeometryPartId,
    bbox_mm: GeometryBBoxMm,
    volume_mm3: finite.min(0),
    watertight: z.boolean(),
    non_manifold_edges: z.number().int().min(0),
    boundary_edges: z.number().int().min(0),
    faces: z.number().int().min(0),
  })
  .strict();
export type PartInspection = z.infer<typeof PartInspection>;

/** Closest approach between two parts. `gap_mm` 0 means touching; negative means overlap depth. */
export const PartContact = z
  .object({ a: GeometryPartId, b: GeometryPartId, gap_mm: finite })
  .strict();
export type PartContact = z.infer<typeof PartContact>;

export const InspectionReport = z
  .object({
    executor_id: GeometryExecutorId,
    executor_version: z.string().min(1).max(200),
    parts: z.array(PartInspection).max(MAX_GEOMETRY_PARTS),
    contacts: z.array(PartContact).max(MAX_GEOMETRY_CONTACTS),
    envelope_mm: GeometryBBoxMm.nullable(),
  })
  .strict();
export type InspectionReport = z.infer<typeof InspectionReport>;

/**
 * Error codes. `LIMIT_EXCEEDED` is in doc 26 and missing from doc 25 (inconsistency recorded in the
 * AHS-P02.1 report); it is kept.
 */
export const GeometryErrorCode = z.enum([
  'GEOMETRY_FAILED',
  'TIMED_OUT',
  'CANCELLED',
  'LIMIT_EXCEEDED',
  'INTERNAL',
]);
export type GeometryErrorCode = z.infer<typeof GeometryErrorCode>;

export const GeometryMetrics = z
  .object({
    wall_ms: finite.min(0),
    cpu_ms: finite.min(0).nullable(),
    peak_rss_kb: z.number().int().min(0).nullable(),
  })
  .strict();
export type GeometryMetrics = z.infer<typeof GeometryMetrics>;

/** Outputs are bytes in memory; storing them is the worker's job (AHS-P02.4). */
export interface GeometryOutputs {
  glb?: Uint8Array;
  png?: Uint8Array;
  step?: Uint8Array;
}

export interface GeometryResult {
  ok: boolean;
  exit_code: number | null;
  error_code: GeometryErrorCode | null;
  /** Short, safe message for logs; never the program text. */
  error_message?: string;
  outputs: GeometryOutputs;
  inspection: InspectionReport | null;
  metrics: GeometryMetrics;
}

export interface GeometryCapabilities {
  step: boolean;
  png: boolean;
  booleans: boolean;
  bevel: boolean;
  /**
   * AHS-P09.4: the profile ops (`sweep`, `loft`, `revolve` in `PartOp`) this executor builds. The
   * compiler refuses an op whose value is false (PS-16), or draws the op's box labelled
   * "profile not shown" where the family allows it.
   */
  sweep: boolean;
  loft: boolean;
  revolve: boolean;
}

/** AHS-P09.4: the profile op kinds an executor may declare. */
export const PROFILE_OP_KINDS = ['sweep', 'loft', 'revolve'] as const;
export type ProfileOpKind = (typeof PROFILE_OP_KINDS)[number];

/** The one port. Executors evaluate a compiled program; they never see a plan or a member. */
export interface GeometryExecutor {
  readonly id: GeometryExecutorId;
  /** Engine version plus build identity (commit, package integrity or binary hash). */
  readonly version: string;
  readonly capabilities: GeometryCapabilities;
  evaluate(job: GeometryJobInput, signal?: AbortSignal): Promise<GeometryResult>;
  health(): Promise<{ ok: boolean }>;
}

/** The scripted `fake` executor may never be selected in staging or production. */
export function executorAllowedIn(
  id: GeometryExecutorId,
  env: 'local' | 'test' | 'staging' | 'production',
): boolean {
  return !(id === 'fake' && (env === 'staging' || env === 'production'));
}
