import { PART_EXPORT_LABELS, partExportFileName, type PlanRole } from '@tatva/contracts';
import {
  buildPartSpec,
  compilePart,
  createTsBoxExecutor,
  MANIFOLD_CAPABILITIES,
} from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../common/errors/api-error';
import { partBuildReady, partExportAllowed, type PartBuildRow } from './plan-exports.service';

/**
 * AHS-P03.5: the piece export rules that need no database (the routes and the job run in CI's
 * `plan-exports.e2e.test.ts`): who may ask, when STEP is refused, and which preview may be exported.
 */
const code = (f: () => void): string | null => {
  try {
    f();
    return null;
  } catch (e) {
    if (e instanceof ApiError) return e.code;
    throw e;
  }
};

describe('partExportAllowed', () => {
  const roles: PlanRole[] = ['owner', 'editor', 'commenter', 'viewer'];
  it('part_glb: any reader; step_draft: commenter or above, a viewer gets 403', () => {
    for (const r of roles) {
      expect(
        code(() => partExportAllowed('part_glb', r, { step: true })),
        r,
      ).toBeNull();
      expect(
        code(() => partExportAllowed('step_draft', r, { step: true })),
        r,
      ).toBe(r === 'viewer' ? 'FORBIDDEN' : null);
    }
  });

  it('refuses step_draft for every role with INVALID_STATE step_not_offered while STEP is off', () => {
    for (const r of roles) {
      let err: unknown;
      try {
        partExportAllowed('step_draft', r, { step: false });
      } catch (e) {
        err = e;
      }
      expect(err, r).toBeInstanceOf(ApiError);
      expect((err as ApiError).code).toBe('INVALID_STATE');
      expect((err as ApiError).details).toEqual({ reason: 'step_not_offered' });
      expect((err as ApiError).message).toMatch(/not offered/);
    }
    // The GLB never depends on STEP.
    expect(code(() => partExportAllowed('part_glb', 'owner', { step: false }))).toBeNull();
  });

  it('STEP is off until the founder decides D-AHS-02 ("STEP is not offered")', () => {
    expect(MANIFOLD_CAPABILITIES.step).toBe(false);
  });
});

describe('partBuildReady (layer 2 before any export)', async () => {
  const spec = buildPartSpec('table', {
    overall_width: 1200,
    overall_depth: 600,
    table_height: 750,
  }).spec;
  const job = compilePart({ kind: 'spec', spec }, 'ts-box').job!;
  const r = await createTsBoxExecutor().evaluate(job);
  const done = (inspection: unknown): PartBuildRow => ({
    status: 'done',
    inspection,
    has_file: true,
  });

  it('exports only a finished preview that passes layer 2', () => {
    expect(code(() => partBuildReady(done(r.inspection), job.expected))).toBeNull();
  });

  it('EXPORT_NOT_READY with no preview, one still building, cancelled, or a file since erased', () => {
    expect(code(() => partBuildReady(undefined, job.expected))).toBe('EXPORT_NOT_READY');
    for (const status of ['queued', 'running', 'cancelled'] as const)
      expect(
        code(() => partBuildReady({ status, inspection: null, has_file: false }, job.expected)),
      ).toBe('EXPORT_NOT_READY');
    expect(
      code(() => partBuildReady({ ...done(r.inspection), has_file: false }, job.expected)),
    ).toBe('EXPORT_NOT_READY');
  });

  it('GEOMETRY_FAILED for a failed build or an inspection that fails layer 2', () => {
    expect(
      code(() =>
        partBuildReady({ status: 'failed', inspection: null, has_file: false }, job.expected),
      ),
    ).toBe('GEOMETRY_FAILED');
    const open = structuredClone(r.inspection!);
    open.parts[0]!.non_manifold_edges = 1;
    expect(code(() => partBuildReady(done(open), job.expected))).toBe('GEOMETRY_FAILED');
    expect(code(() => partBuildReady(done({ nonsense: true }), job.expected))).toBe(
      'GEOMETRY_FAILED',
    );
  });
});

describe('the piece export file names', () => {
  it('are built from ids and carry the label, never member text', () => {
    expect(partExportFileName('part_glb', 'desk_1', 3)).toBe(
      `piece-desk_1-v3 ${PART_EXPORT_LABELS.part_glb}.glb`,
    );
    expect(partExportFileName('step_draft', 'desk_1', 3)).toBe(
      'piece-desk_1-v3 Draft solid, not engineering-approved.step',
    );
  });
});
