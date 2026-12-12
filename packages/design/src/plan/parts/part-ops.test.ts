import { type PartFamily, type PartSpec, type PartSpecParams, partBoxMm } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from '../index';
import { assemblyFindings } from './assembly-checks';
import { buildWithGenerator } from './build';
import { PART_CHECK_TOLERANCES, specRuleFindings } from './checks';
import { buildPartSpec, PART_FAMILIES } from './commands';
import { compilePart } from './compile';
import { PartSpecError } from './errors';
import { chairFamily } from './families/chair';
import { deskFamily } from './families/desk';
import { freeCabinetFamily } from './families/free-cabinet';
import { shelfUnitFamily, storageFamily } from './families/shelf-unit';
import { tableFamily } from './families/table';
import { partDisplayName } from './name-map';
import {
  applyPartOps,
  mirroredPartId,
  PART_OP_KEYS,
  partOpValues,
  resolvePartOps,
} from './part-ops';
import { planWithTable } from './__fixtures__/plan-with-table';
import { specHash } from './spec-hash';

const RAW = {
  table: tableFamily,
  desk: deskFamily,
  chair: chairFamily,
  shelf_unit: shelfUnitFamily,
  storage: storageFamily,
  free_cabinet: freeCabinetFamily,
} as const;

const TABLE = { overall_width: 1200, overall_depth: 600, table_height: 750 };
const build = (family: PartFamily, params: PartSpecParams) => buildPartSpec(family, params).spec;
const refusal = (family: PartFamily, params: PartSpecParams): PartSpecError => {
  try {
    build(family, params);
  } catch (e) {
    if (e instanceof PartSpecError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
};
const errorsOf = (spec: PartSpec) =>
  specRuleFindings('piece_1', spec).filter((f) => f.severity === 'error');
const program = (spec: PartSpec) => {
  const r = compilePart({ kind: 'spec', spec }, 'manifold');
  expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
  return JSON.stringify(r.job);
};
const boxes = (spec: PartSpec) => Object.fromEntries(spec.parts.map((p) => [p.id, partBoxMm(p)]));

describe('modelling operations (AHS-P05.6)', () => {
  it('leaves every family byte-for-byte unchanged without an op key', () => {
    for (const [family, gen] of Object.entries(RAW)) {
      const wrapped = PART_FAMILIES.get(family as PartFamily)!;
      const params = family === 'table' ? TABLE : {};
      const a = buildWithGenerator(gen, params);
      const b = buildWithGenerator(wrapped, params);
      expect(JSON.stringify(b.spec)).toBe(JSON.stringify(a.spec));
      expect(wrapped.resolve(params)).toEqual(gen.resolve(params));
      expect(wrapped.keys.filter((k) => k.startsWith('op_'))).toEqual([...PART_OP_KEYS]);
    }
  });

  it('round edges: a vertical bevel on every board, built by the executor (no PS-07)', () => {
    const plain = build('desk', {});
    const spec = build('desk', { op_round_edges: 5 });
    const rounded = spec.parts.filter((p) => p.ops.some((o) => o.op === 'bevel'));
    expect(rounded.length).toBeGreaterThan(2);
    for (const p of rounded) {
      expect(p.ops[0]!.op).toBe('box');
      expect(p.ops[1]).toEqual({ op: 'bevel', edges: 'vertical', r: 5 });
    }
    expect(boxes(spec)).toEqual(boxes(plain));
    expect(errorsOf(spec)).toEqual([]);
    const job = program(spec);
    expect(job).toContain('rounded_box');
    expect(job).not.toContain('bevel_visual');
  });

  it('round edges larger than half the board thickness are refused with the board named', () => {
    const e = refusal('desk', { op_round_edges: 10 });
    expect(e.rule).toBe('PS-07');
    expect(e.message).toMatch(/^Round edges of 10 mm are larger than half the 18 mm board of /);
  });

  it('array: copies of every part side by side, ids prefixed, contacts kept within a copy', () => {
    const spec = build('table', { ...TABLE, op_array_count: 3, op_array_gap: 100 });
    const one = build('table', TABLE);
    expect(spec.parts).toHaveLength(one.parts.length * 3);
    expect(spec.envelope).toEqual([3 * 1200 + 2 * 100, 600, 750]);
    const leg = spec.parts.find((p) => p.id === 'copy3_leg_fl')!;
    expect(leg.frame.at[0]).toBe(one.parts.find((p) => p.id === 'leg_fl')!.frame.at[0] + 2 * 1300);
    expect(partDisplayName('copy3_leg_fl')).toBe('Leg fl (copy 3)');
    expect(errorsOf(spec)).toEqual([]);
    // No copy is reported as floating, and no contact is declared across copies.
    const asm = assemblyFindings('piece_1', spec, PART_CHECK_TOLERANCES).drafts;
    expect(asm.filter((d) => ['AS-01', 'AS-02', 'AS-03'].includes(d.rule_id))).toEqual([]);
    program(spec);
  });

  it('array: refused past the size and part limits', () => {
    expect(refusal('table', { ...TABLE, op_array_count: 6, op_array_gap: 0 }).rule).toBe('PS-05');
    expect(refusal('table', { ...TABLE, op_array_count: 7 }).rule).toBe('PS-03');
  });

  it('cut-out: a rectangle or a round hole through the top, overshooting both faces', () => {
    const rect = build('table', {
      ...TABLE,
      op_cutout_shape: 'rectangle',
      op_cutout_width: 300,
      op_cutout_depth: 120,
      op_cutout_x: 400,
      op_cutout_y: 200,
    });
    const top = rect.parts.find((p) => p.id === 'top')!;
    const t = (top.ops[0] as { size: number[] }).size[2]!;
    expect(top.ops.at(-1)).toEqual({ op: 'cut_box', at: [250, 140, -1], size: [300, 120, t + 2] });
    expect(errorsOf(rect)).toEqual([]);
    expect(program(rect)).toContain('cut_box');
    const round = build('table', { ...TABLE, op_cutout_shape: 'round', op_cutout_width: 80 });
    expect(round.parts.find((p) => p.id === 'top')!.ops.at(-1)).toEqual({
      op: 'cut_cyl',
      at: [560, 260, -1],
      r: 40,
      h: t + 2,
      axis: 'z',
    });
    expect(errorsOf(round)).toEqual([]);
    expect(round.envelope).toEqual(rect.envelope);
  });

  it('cut-out: refused outside the top, or on a piece with no top', () => {
    const e = refusal('table', {
      ...TABLE,
      op_cutout_shape: 'rectangle',
      op_cutout_width: 300,
      op_cutout_x: 100,
    });
    expect(e.rule).toBe('PS-18');
    expect(e.message).toMatch(/at least 20 mm inside the edges of the 1200 by 600 mm top/);
  });

  it('mirror left to right: a left pedestal desk becomes the right pedestal desk', () => {
    const left = build('desk', { pedestal: 'left', drawers: 2, op_mirror: 'x' });
    const right = build('desk', { pedestal: 'right', drawers: 2 });
    const byId = (s: PartSpec) => new Map(s.parts.map((p) => [p.id, partBoxMm(p)]));
    expect(byId(left)).toEqual(byId(right));
    expect(errorsOf(left)).toEqual([]);
    program(left);
  });

  it('mirror: twice is the piece again; side words swap one to one', () => {
    const parts = build('desk', { pedestal: 'left', drawers: 2 }).parts;
    const v = { ...partOpValues({}), mirror: 'x' as const };
    const twice = applyPartOps(applyPartOps(parts, v).parts, v);
    expect(twice.findings).toEqual([]);
    expect(twice.parts).toEqual(parts);
    expect(mirroredPartId('leg_fl', 'x')).toBe('leg_fr');
    expect(mirroredPartId('leg_fl', 'y')).toBe('leg_bl');
    expect(mirroredPartId('drawer_1', 'x')).toBe('drawer_1');
  });

  it('mirror: a cut-out placed after the mirror stays where it was typed', () => {
    const p = { ...TABLE, op_cutout_shape: 'round', op_cutout_width: 60, op_cutout_x: 200 };
    const a = build('table', p);
    const b = build('table', { ...p, op_mirror: 'x' });
    expect(b.parts.find((x) => x.id === 'top')!.ops.at(-1)).toEqual(
      a.parts.find((x) => x.id === 'top')!.ops.at(-1),
    );
  });

  it('mirror front to back is refused on a piece whose fronts face the room', () => {
    const e = refusal('free_cabinet', { op_mirror: 'y' });
    expect(e.rule).toBe('PS-18');
    expect(e.message).toMatch(/to face the wall/);
    expect(errorsOf(build('table', { ...TABLE, op_mirror: 'y' }))).toEqual([]);
  });

  it('every family takes all four operations together with no layer 1 error', () => {
    for (const family of Object.keys(RAW) as PartFamily[]) {
      const params = {
        ...(family === 'table' ? TABLE : {}),
        op_round_edges: 2,
        op_array_count: 2,
        op_array_gap: 50,
        op_mirror: 'x',
      };
      const spec = build(family, params);
      expect(errorsOf(spec), family).toEqual([]);
      program(spec);
    }
  });

  it('refuses a word outside the enums and a fraction (PS-01)', () => {
    expect(resolvePartOps({ op_mirror: 'z' }).findings[0]!.rule).toBe('PS-01');
    expect(resolvePartOps({ op_round_edges: 2.5 }).findings[0]!.rule).toBe('PS-01');
    expect(resolvePartOps({ op_cutout_shape: 'star' }).findings[0]!.rule).toBe('PS-01');
  });

  it('each op is one edit_part_params: apply, undo and redo give the same spec hash', async () => {
    const base = applyPlanCommands(planWithTable(), [
      { type: 'set_part_spec', furniture_id: 'table_1', family: 'table', params: TABLE },
    ]);
    const before = await specHash(base.furniture[0]!.part_spec!);
    const edits: PartSpecParams[] = [
      { op_round_edges: 3 },
      { op_array_count: 2, op_array_gap: 100 },
      { op_cutout_shape: 'round', op_cutout_width: 60 },
      { op_mirror: 'x' },
    ];
    for (const params of edits) {
      const cmd = { type: 'edit_part_params' as const, furniture_id: 'table_1', params };
      const applied = applyPlanCommands(base, [cmd]);
      const h1 = await specHash(applied.furniture[0]!.part_spec!);
      // Undo is the plan before the command (the editor's history); redo applies it again.
      expect(await specHash(base.furniture[0]!.part_spec!)).toBe(before);
      const redone = applyPlanCommands(base, [cmd]);
      expect(await specHash(redone.furniture[0]!.part_spec!)).toBe(h1);
      if (params.op_array_count === undefined)
        expect(applied.furniture[0]!.size.width_mm).toBe(1200);
      else expect(applied.furniture[0]!.size.width_mm).toBe(2500);
    }
  });

  it('compiles the same program every time (golden stability)', () => {
    const params = {
      ...TABLE,
      op_round_edges: 4,
      op_cutout_shape: 'rectangle',
      op_cutout_width: 200,
      op_mirror: 'x',
      op_array_count: 2,
      op_array_gap: 200,
    };
    const first = program(build('table', params));
    for (let i = 0; i < 10; i++) expect(program(build('table', params))).toBe(first);
  });
});
