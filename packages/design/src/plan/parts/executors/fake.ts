import type {
  GeometryCapabilities,
  GeometryExecutor,
  GeometryJobInput,
  GeometryResult,
} from '@tatva/contracts';

/**
 * AHS-P02.1 `fake`: test only. Returns scripted results keyed by the SHA-256 (hex) of the program
 * text; an unscripted program fails with GEOMETRY_FAILED. `executorAllowedIn` refuses it in staging
 * and production, and `createGeometryExecutor` enforces that.
 */
export const FAKE_VERSION = 'fake 1 (AHS-P02.1)';

export async function programHash(program: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(program),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * `capabilities` (AHS-P09.4) lets a test stand for an executor that lacks an op, for example a
 * fake with `{ sweep: false, loft: false, revolve: false }`. Absent: it declares everything.
 */
export function createFakeExecutor(
  script: ReadonlyMap<string, GeometryResult>,
  capabilities: Partial<GeometryCapabilities> = {},
): GeometryExecutor {
  return {
    id: 'fake',
    version: FAKE_VERSION,
    capabilities: {
      step: true,
      png: true,
      booleans: true,
      bevel: true,
      sweep: true,
      loft: true,
      revolve: true,
      ...capabilities,
    },
    async evaluate(job: GeometryJobInput, signal?: AbortSignal): Promise<GeometryResult> {
      const none = { wall_ms: 0, cpu_ms: null, peak_rss_kb: null };
      if (signal?.aborted) {
        return {
          ok: false,
          exit_code: null,
          error_code: 'CANCELLED',
          outputs: {},
          inspection: null,
          metrics: none,
        };
      }
      const hit = script.get(await programHash(job.program));
      if (hit) return structuredClone(hit);
      return {
        ok: false,
        exit_code: 1,
        error_code: 'GEOMETRY_FAILED',
        error_message: 'no scripted result for this program',
        outputs: {},
        inspection: null,
        metrics: none,
      };
    },
    health() {
      return Promise.resolve({ ok: true });
    },
  };
}
