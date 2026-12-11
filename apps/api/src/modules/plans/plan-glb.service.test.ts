import type { PlanScene } from '@tatva/contracts';
import {
  applyPlanCommands,
  BENCHMARK_HOME,
  compilePart,
  createTsBoxExecutor,
  parseGlb,
  planToGlb,
  specHash,
} from '@tatva/design';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { assemblyState, type AssemblyBuildRow, PlanGlbService } from './plan-glb.service';

// AHS-P03.4: the plan GLB uses a piece's part assembly when its current build is done, and the
// true-size box with a reason when it is missing, running or failed. No database: the lookup's
// rows are given; the SQL itself runs in CI's plan-geometry e2e suite.

const ACTOR = { userId: '00000000-0000-4000-8000-000000000001' } as never;
const PLAN = '00000000-0000-4000-8000-000000000002';

let scene: PlanScene;
let glb: Uint8Array;
let hash: string;

beforeAll(async () => {
  scene = applyPlanCommands(BENCHMARK_HOME, [
    {
      type: 'set_part_spec',
      furniture_id: 'bm_tv_unit',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
    },
  ]);
  const spec = scene.furniture.find((f) => f.id === 'bm_tv_unit')!.part_spec!;
  hash = await specHash(spec);
  const job = compilePart({ kind: 'spec', spec }, 'ts-box').job!;
  glb = (await createTsBoxExecutor().evaluate(job)).outputs.glb!;
});

function service(opts: { on: boolean; rows: AssemblyBuildRow[] }) {
  const execute = vi.fn(() => Promise.resolve(opts.rows));
  const read = vi.fn(() => Promise.resolve(Buffer.from(glb)));
  const isOn = vi.fn(() => Promise.resolve(opts.on));
  const s = new PlanGlbService(
    { db: { execute } } as never,
    { get: () => Promise.resolve({ scene }) } as never,
    { exportVariantModels: () => Promise.resolve(new Map()) } as never,
    { isOn } as never,
    { read } as never,
  );
  return { s, execute, read, isOn };
}

const nodes = (bytes: Uint8Array) => {
  const p = parseGlb(bytes);
  if (typeof p === 'string') throw new Error(p);
  return p.json.nodes as { name?: string; mesh?: number; extras?: Record<string, unknown> }[];
};
const tvBox = (bytes: Uint8Array) =>
  nodes(bytes).find((n) => n.extras?.furniture_id === 'bm_tv_unit' && n.mesh !== undefined);

describe('PlanGlbService part assemblies (AHS-P03.4)', () => {
  it('with part_model off it reads nothing and the bytes are the plain export', async () => {
    const { s, execute, read } = service({ on: false, rows: [] });
    const out = await s.glb(ACTOR, PLAN, 3);
    expect(execute).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(Buffer.from(out.glb).equals(Buffer.from(planToGlb(scene).glb))).toBe(true);
  });

  it('merges the assembly when the current build is done', async () => {
    const { s, read } = service({
      on: true,
      rows: [{ spec_hash: '', status: 'done', storage_key: 'geom/k.glb' }],
    });
    // The row is keyed by the spec's own hash.
    const { s: s2, read: read2 } = service({
      on: true,
      rows: [{ spec_hash: hash, status: 'done', storage_key: 'geom/k.glb' }],
    });
    const miss = await s.glb(ACTOR, PLAN, 3);
    expect(read).not.toHaveBeenCalled();
    expect(tvBox(miss.glb)?.extras?.reason).toBe('Updating 3D');
    const hit = await s2.glb(ACTOR, PLAN, 3);
    expect(read2).toHaveBeenCalledWith('geom/k.glb', expect.any(Number));
    const outer = nodes(hit.glb).find((n) => n.name === 'bm_tv_unit')!;
    expect(outer.extras).toMatchObject({ assembly: true, spec_hash: hash });
    expect(tvBox(hit.glb)).toBeUndefined();
  });

  it('draws the box with "3D check failed" for a failed build', async () => {
    const { s } = service({
      on: true,
      rows: [{ spec_hash: hash, status: 'failed', storage_key: null }],
    });
    expect(tvBox((await s.glb(ACTOR, PLAN, 3)).glb)?.extras).toMatchObject({
      model: false,
      reason: '3D check failed',
      spec_hash: hash,
    });
  });

  it('maps every build state to read, failed or updating', () => {
    const row = (status: AssemblyBuildRow['status'], key: string | null = null) => ({
      spec_hash: hash,
      status,
      storage_key: key,
    });
    expect(assemblyState(undefined)).toEqual({ reason: 'Updating 3D' });
    expect(assemblyState(row('queued'))).toEqual({ reason: 'Updating 3D' });
    expect(assemblyState(row('running'))).toEqual({ reason: 'Updating 3D' });
    expect(assemblyState(row('cancelled'))).toEqual({ reason: 'Updating 3D' });
    // A done build whose file was erased builds again: updating, not failed.
    expect(assemblyState(row('done'))).toEqual({ reason: 'Updating 3D' });
    expect(assemblyState(row('failed'))).toEqual({ reason: '3D check failed' });
    expect(assemblyState(row('done', 'geom/k.glb'))).toEqual({ read: 'geom/k.glb' });
  });
});
