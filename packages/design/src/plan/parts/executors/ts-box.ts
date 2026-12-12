import type {
  GeometryBBoxMm,
  GeometryExecutor,
  GeometryJobInput,
  GeometryResult,
  InspectionReport,
  PartContact,
} from '@tatva/contracts';
import { MAX_GEOMETRY_CONTACTS } from '@tatva/contracts';
import { boxesToGlb } from './box-glb';

/**
 * AHS-P02.1 `ts-box`: the pure TypeScript fallback executor (doc 19 section 9). It ignores the
 * program's booleans and bevels and returns one true-size box per part from `job.expected`, with a
 * GLB (one node per part, named by part id) and an analytic inspection report. Deterministic.
 */
export const TS_BOX_VERSION = 'ts-box 1 (AHS-P02.1)';

/** Closest approach of two boxes: 0 touching, negative overlap depth, positive distance. */
export function boxGap(a: GeometryBBoxMm, b: GeometryBBoxMm): number {
  const s = [0, 1, 2].map((i) => Math.max(a[0][i]! - b[1][i]!, b[0][i]! - a[1][i]!));
  const apart = s.filter((v) => v > 0);
  if (apart.length === 0) return Math.max(...s);
  return Math.sqrt(apart.reduce((t, v) => t + v * v, 0));
}

export function inspectBoxes(
  expected: GeometryJobInput['expected'],
  executor: { id: 'ts-box' | 'fake'; version: string },
): InspectionReport {
  const ids = Object.keys(expected).sort();
  const parts = ids.map((id) => {
    const [[x0, y0, z0], [x1, y1, z1]] = expected[id]!;
    return {
      part_id: id,
      bbox_mm: [
        [x0, y0, z0],
        [x1, y1, z1],
      ] as GeometryBBoxMm,
      volume_mm3: (x1 - x0) * (y1 - y0) * (z1 - z0),
      watertight: true,
      non_manifold_edges: 0,
      boundary_edges: 0,
      faces: 12,
    };
  });
  const contacts: PartContact[] = [];
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const gap = boxGap(parts[i]!.bbox_mm, parts[j]!.bbox_mm);
      if (gap <= 0 && contacts.length < MAX_GEOMETRY_CONTACTS) {
        contacts.push({ a: parts[i]!.part_id, b: parts[j]!.part_id, gap_mm: gap });
      }
    }
  }
  const envelope: GeometryBBoxMm | null = parts.length
    ? [
        [0, 1, 2].map((a) => Math.min(...parts.map((p) => p.bbox_mm[0][a]!))) as [
          number,
          number,
          number,
        ],
        [0, 1, 2].map((a) => Math.max(...parts.map((p) => p.bbox_mm[1][a]!))) as [
          number,
          number,
          number,
        ],
      ]
    : null;
  return {
    executor_id: executor.id,
    executor_version: executor.version,
    parts,
    contacts,
    envelope_mm: envelope,
  };
}

function evaluateBoxes(job: GeometryJobInput, signal?: AbortSignal): GeometryResult {
  const t0 = performance.now();
  const metrics = () => ({ wall_ms: performance.now() - t0, cpu_ms: null, peak_rss_kb: null });
  if (signal?.aborted) {
    return {
      ok: false,
      exit_code: null,
      error_code: 'CANCELLED',
      outputs: {},
      inspection: null,
      metrics: metrics(),
    };
  }
  if (job.want.png || job.want.step) {
    return {
      ok: false,
      exit_code: null,
      error_code: 'GEOMETRY_FAILED',
      error_message: 'ts-box writes GLB only',
      outputs: {},
      inspection: null,
      metrics: metrics(),
    };
  }
  const ids = Object.keys(job.expected).sort();
  const glb = boxesToGlb(
    ids.map((id) => ({ id, label: job.name_map[id] ?? id, bbox: job.expected[id]! })),
  );
  if (glb.byteLength > job.limits.file_mb * 1024 * 1024) {
    return {
      ok: false,
      exit_code: null,
      error_code: 'LIMIT_EXCEEDED',
      outputs: {},
      inspection: null,
      metrics: metrics(),
    };
  }
  return {
    ok: true,
    exit_code: 0,
    error_code: null,
    outputs: { glb },
    inspection: inspectBoxes(job.expected, { id: 'ts-box', version: TS_BOX_VERSION }),
    metrics: metrics(),
  };
}

export function createTsBoxExecutor(): GeometryExecutor {
  return {
    id: 'ts-box',
    version: TS_BOX_VERSION,
    capabilities: {
      step: false,
      png: false,
      booleans: false,
      bevel: false,
      sweep: false,
      loft: false,
      revolve: false,
    },
    evaluate(job: GeometryJobInput, signal?: AbortSignal): Promise<GeometryResult> {
      return Promise.resolve(evaluateBoxes(job, signal));
    },
    health() {
      return Promise.resolve({ ok: true });
    },
  };
}
