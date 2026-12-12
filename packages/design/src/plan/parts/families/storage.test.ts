import { describe, expect, it } from 'vitest';
import { GeometryJobInput, type PartSpecParams } from '@tatva/contracts';
import { canonicalJson } from '../../generate-v2/rng';
import { drivesProblems } from '../__fixtures__/drives-probe';
import { overlappingParts } from '../__fixtures__/part-overlap';
import { buildPartSpec, PART_FAMILIES } from '../commands';
import { compilePart } from '../compile';
import { PartSpecError } from '../errors';
import { containmentFindings } from '../hierarchy';
import { specHash } from '../spec-hash';
import { SHELF_UNIT_RANGES, storageFamily } from './shelf-unit';

// AHS-P04.4 `storage@1` (chest, TV unit, shoe rack): drawers under even shelves.

const rule = (params: PartSpecParams): string => {
  try {
    buildPartSpec('storage', params);
  } catch (e) {
    expect(e).toBeInstanceOf(PartSpecError);
    return (e as PartSpecError).rule;
  }
  return 'ok';
};
const compiles = (params: PartSpecParams) => {
  const r = compilePart({ kind: 'family', family: 'storage', params }, 'manifold');
  expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
  // Both back ends compile it, and no two part boxes share volume.
  const ts = compilePart({ kind: 'family', family: 'storage', params }, 'ts-box');
  expect(GeometryJobInput.safeParse(ts.job).success).toBe(true);
  expect(overlappingParts(buildPartSpec('storage', params).spec)).toEqual([]);
  return r.job!;
};
const CHEST = {
  overall_width: 900,
  overall_depth: 450,
  overall_height: 1200,
  drawers: 3,
  shelf_pitch: 250,
};
const ids = (params: PartSpecParams) =>
  buildPartSpec('storage', params).spec.parts.map((p) => p.id);

describe('storage@1', () => {
  it('is registered and keeps both counts out of the length keys', () => {
    expect(PART_FAMILIES.get('storage')?.version).toBe(storageFamily.version); // AHS-P05.6: wrapped by withPartOps
    expect(storageFamily.counts).toEqual(['shelves', 'drawers']);
  });

  it('the default spec is valid with no drawers', () => {
    expect(ids({}).some((id) => id.startsWith('drawer_'))).toBe(false);
    compiles({});
  });

  it('every boundary value passes PS-01 to PS-08; one past each is refused PS-03', () => {
    for (const [k, r] of Object.entries(SHELF_UNIT_RANGES)) {
      // Eight drawers need the smallest pitch to fit the default height.
      const extra: PartSpecParams = k === 'drawers' ? { shelf_pitch: 200 } : {};
      for (const v of [r.min, r.max]) {
        expect(rule({ ...extra, [k]: v }), `${k} ${v}`).toBe('ok');
        compiles({ ...extra, [k]: v });
      }
      expect(rule({ ...extra, [k]: r.min - 1 }), `${k} below`).toBe('PS-03');
      expect(rule({ ...extra, [k]: r.max + 1 }), `${k} above`).toBe('PS-03');
    }
  });

  it('a chest: three drawers, a deck over them and shelves above; drawer ids by position', () => {
    const got = ids(CHEST);
    expect(got.filter((id) => /^drawer_\d+$/.test(id))).toEqual([
      'drawer_1',
      'drawer_2',
      'drawer_3',
    ]);
    expect(got).toContain('drawer_3_box');
    expect(got).toContain('deck');
    // One more drawer appends drawer_4 and renames nothing.
    expect(ids({ ...CHEST, drawers: 4 }).filter((id) => /^drawer_\d+$/.test(id))).toEqual([
      'drawer_1',
      'drawer_2',
      'drawer_3',
      'drawer_4',
    ]);
    const spec = buildPartSpec('storage', CHEST).spec;
    expect(spec.parts.find((p) => p.id === 'drawer_2_box')!.parent).toBe('drawer_2');
    expect(containmentFindings(spec, storageFamily)).toEqual([]);
  });

  it('no two part boxes share volume (touching faces are fine), with and without drawers', () => {
    const cases: PartSpecParams[] = [
      CHEST,
      {},
      { overall_height: 2400, shelves: 12, shelf_pitch: 200 },
    ];
    for (const params of cases)
      expect(overlappingParts(buildPartSpec('storage', params).spec)).toEqual([]);
  });

  it('drawers that do not fit inside the carcass are refused G-12', () => {
    expect(rule({ overall_height: 900, drawers: 3 })).toBe('G-12');
    // Drawers that fill the height leave no deck and no shelves.
    const full = ids({ overall_height: 1000, drawers: 3, shelf_pitch: 300 });
    expect(full).not.toContain('deck');
    expect(full.some((id) => id.startsWith('shelf_'))).toBe(false);
    expect(rule({ overall_height: 1000, drawers: 3, shelf_pitch: 300, shelves: 1 })).toBe('G-12');
  });

  it('the span warning is a warning only and never says "safe"', () => {
    const { warnings } = buildPartSpec('storage', CHEST);
    expect(warnings.map((w) => [w.rule, w.severity])).toEqual([['PS-03', 'warning']]);
    expect(warnings[0]!.message).not.toMatch(/safe/i);
  });

  it('gives identical canonical JSON and hash on repeated generation', async () => {
    const a = buildPartSpec('storage', CHEST).spec;
    const b = buildPartSpec('storage', CHEST).spec;
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(await specHash(a)).toBe(await specHash(b));
  });

  it('declares drives that match the generator both ways', () => {
    expect(
      drivesProblems(
        storageFamily,
        // An even shelf count: with an odd one the middle shelf sits at the zone's centre, which
        // the board thickness does not move, so that probe could never see it move.
        { overall_width: 900, overall_depth: 450, overall_height: 1800, drawers: 3, shelves: 4 },
        {
          overall_width: [10, 37],
          overall_depth: [10, 37],
          overall_height: [10, 37],
          board_thickness: [1, 4, 7, -3, -6],
          shelf_pitch: [10, 40],
          shelves: [1, -2],
          drawers: [1, -2],
        },
      ),
    ).toEqual([]);
  });

  it('golden: a 900 x 450 x 1200 chest of three drawers, 100 times the same', async () => {
    const j = compiles(CHEST);
    for (let i = 0; i < 99; i++) expect(compiles(CHEST).program).toBe(j.program);
    await expect(j.program).toMatchFileSnapshot(
      '../__golden__/storage_900x450x1200_drawers_3.solid-ops.json',
    );
  });
});
