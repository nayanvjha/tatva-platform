import {
  PartCommandInput,
  type PartSpec,
  type PartSpecParams,
  type PlanScene,
} from '@tatva/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { applyPlanCommands, type PlanCommand } from '../index';
import { planWithTable } from './__fixtures__/plan-with-table';
import { buildPartSpec, PART_FAMILIES } from './commands';
import { type PartAxis, partDimensionEdit, partMeasure, paramsDriving } from './dimension';
import { PartSpecError } from './errors';
import { tableFamily } from './families/table';
import type { FamilyGenerator, ParamDrive } from './families/types';
import { specHash } from './spec-hash';

// AHS-P03.2: `drives` declarations and `set_part_dimension`.

const BASE: PartSpecParams = {
  overall_width: 1200,
  overall_depth: 600,
  table_height: 750,
  top_thickness: 25,
  leg_section: 50,
  leg_centre_offset: 60,
  corner_radius: 0,
  drawer_width: 500,
  drawer_depth: 400,
  drawer_height: 100,
  drawer_wall: 12,
};
const AXES: PartAxis[] = ['x', 'y', 'z'];
const MEASURES: ParamDrive['measure'][] = ['size', 'position'];

/** Every (part, axis, measure) whose value differs between two specs. */
function moved(a: PartSpec, b: PartSpec): string[] {
  const out: string[] = [];
  for (const p of a.parts) {
    const q = b.parts.find((x) => x.id === p.id)!;
    for (const axis of AXES)
      for (const m of MEASURES)
        if (partMeasure(p, axis, m) !== partMeasure(q, axis, m)) out.push(`${p.id}.${axis}.${m}`);
  }
  return out.sort();
}

/** What `table@1` declares a param drives, expanded over the parts that exist. */
function declared(spec: PartSpec, param: string): string[] {
  const out: string[] = [];
  for (const d of tableFamily.drives?.[param] ?? [])
    for (const p of spec.parts)
      if (new RegExp(d.part_id_pattern).test(p.id)) out.push(`${p.id}.${d.axis}.${d.measure}`);
  return [...new Set(out)].sort();
}

const plan = (params: PartSpecParams = BASE): PlanScene =>
  applyPlanCommands(planWithTable(), [
    { type: 'set_part_spec', furniture_id: 'table_1', family: 'table', params },
  ]);
const specOf = (p: PlanScene) => p.furniture[0]!.part_spec!;
const dim = (part_id: string, axis: PartAxis, value_mm: number): PlanCommand => ({
  type: 'set_part_dimension',
  furniture_id: 'table_1',
  part_id,
  axis,
  value_mm,
});
const refused = (fn: () => unknown, rule: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(PartSpecError);
    expect((e as PartSpecError).rule).toBe(rule);
    return e as PartSpecError;
  }
  throw new Error(`expected ${rule}`);
};

describe('table@1 drives', () => {
  it('declares every key, and each declaration matches the generator both ways (+10 mm)', () => {
    const base = buildPartSpec('table', BASE).spec;
    expect(Object.keys(tableFamily.drives ?? {}).sort()).toEqual([...tableFamily.keys].sort());
    for (const k of tableFamily.keys) {
      const bumped = buildPartSpec('table', { ...BASE, [k]: (BASE[k] as number) + 10 }).spec;
      expect(moved(base, bumped), k).toEqual(declared(base, k));
    }
  });

  it('the prompt examples hold: width drives the top x, thickness the top z, section the legs x and y', () => {
    expect(paramsDriving(tableFamily, 'top', { axis: 'x', measure: 'size' })).toEqual([
      'overall_width',
    ]);
    expect(paramsDriving(tableFamily, 'top', { axis: 'z', measure: 'size' })).toEqual([
      'top_thickness',
    ]);
    for (const axis of ['x', 'y'] as const)
      expect(paramsDriving(tableFamily, 'leg_fl', { axis, measure: 'size' })).toEqual([
        'leg_section',
      ]);
  });
});

describe('set_part_dimension', () => {
  it('rewrites a top width as overall_width; the spec equals the edit_part_params one, hash included', async () => {
    const p = applyPlanCommands(plan(), [dim('top', 'x', 1400)]);
    const viaEdit = applyPlanCommands(plan(), [
      { type: 'edit_part_params', furniture_id: 'table_1', params: { overall_width: 1400 } },
    ]);
    expect(specOf(p).params.overall_width).toBe(1400);
    expect(specOf(p).envelope).toEqual([1400, 600, 750]);
    expect(specOf(p)).toEqual(specOf(viaEdit));
    expect(await specHash(specOf(p))).toBe(await specHash(specOf(viaEdit)));
    expect(p.furniture[0]!.size.width_mm).toBe(1400);
  });

  it('a leg section through any leg sets all four (one shared param), x and y alike', () => {
    const p = applyPlanCommands(plan(), [dim('leg_br', 'y', 40)]);
    expect(specOf(p).params.leg_section).toBe(40);
    for (const leg of specOf(p).parts.filter((x) => x.role === 'leg')) {
      expect(partMeasure(leg, 'x', 'size')).toBe(40);
      expect(partMeasure(leg, 'y', 'size')).toBe(40);
    }
  });

  it('drawer sizes go through drawer_width, drawer_depth and drawer_height', () => {
    let p = plan();
    p = applyPlanCommands(p, [
      dim('drawer', 'x', 450),
      dim('drawer', 'y', 350),
      dim('drawer', 'z', 90),
    ]);
    expect(specOf(p).params).toMatchObject({
      drawer_width: 450,
      drawer_depth: 350,
      drawer_height: 90,
    });
  });

  it('refuses a leg height: table_height and top_thickness both drive it (part.no_driving_param)', () => {
    const e = refused(
      () => applyPlanCommands(plan(), [dim('leg_fl', 'z', 800)]),
      'part.no_driving_param',
    );
    expect(e.param).toBe('axis');
    expect(e.message).toContain('table_height');
  });

  it('refuses a part no param drives (part.no_driving_param)', () => {
    const bare: FamilyGenerator = { ...tableFamily, drives: undefined };
    refused(
      () => partDimensionEdit(specOf(plan()), bare, 'top', 'x', 1300),
      'part.no_driving_param',
    );
  });

  it('refuses an unknown part (PS-02), a piece with no parts and a value out of range', () => {
    refused(() => applyPlanCommands(plan(), [dim('shelf_9', 'x', 300)]), 'PS-02');
    refused(() => applyPlanCommands(planWithTable(), [dim('top', 'x', 1300)]), 'part.no_spec');
    refused(() => applyPlanCommands(plan(), [dim('top', 'x', -1)]), 'PS-03');
    // The family's own range still applies: overall_width is 300 to 3000 mm.
    refused(() => applyPlanCommands(plan(), [dim('top', 'x', 3500)]), 'PS-03');
  });

  it('the input schema takes whole millimetres from 0 to 6,000 only', () => {
    const c = { type: 'set_part_dimension', furniture_id: 'table_1', part_id: 'top', axis: 'x' };
    expect(PartCommandInput.safeParse({ ...c, value_mm: 1300 }).success).toBe(true);
    expect(PartCommandInput.safeParse({ ...c, value_mm: 6001 }).success).toBe(false);
    expect(PartCommandInput.safeParse({ ...c, value_mm: 12.5 }).success).toBe(false);
    expect(PartCommandInput.safeParse({ ...c, value_mm: -1 }).success).toBe(false);
    expect(PartCommandInput.safeParse({ ...c, axis: 'w', value_mm: 1 }).success).toBe(false);
    expect(PartCommandInput.safeParse({ ...c, value_mm: 1, frame: {} }).success).toBe(false);
  });

  it('is idempotent: the current size returns the same plan object; a repeat changes nothing', () => {
    const p = plan();
    expect(applyPlanCommands(p, [dim('top', 'x', 1200)])).toBe(p);
    const once = applyPlanCommands(p, [dim('top', 'x', 1300)]);
    expect(applyPlanCommands(once, [dim('top', 'x', 1300)])).toBe(once);
  });

  it('refuses when the generator cannot give that size exactly (part.dimension_unreachable)', () => {
    // A test-only family whose one part is twice its param: the one-for-one step misses.
    const twice: FamilyGenerator = {
      family: 'desk',
      version: 'desk@1',
      keys: ['w'],
      resolve: (raw) => ({ params: { w: 500, ...raw }, findings: [] }),
      parts: (p) => [
        {
          id: 'top',
          role: 'top',
          frame: { at: [0, 0, 0], rot_z_deg: 0 },
          ops: [{ op: 'box', size: [2 * (p.w as number), 500, 25] }],
          finish_id: null,
          board_mm: 25,
          grain: 'length',
        },
      ],
      drives: { w: [{ part_id_pattern: '^top$', axis: 'x', measure: 'size' }] },
    };
    (PART_FAMILIES as Map<string, FamilyGenerator>).set('desk', twice);
    const p = applyPlanCommands(planWithTable(), [
      { type: 'set_part_spec', furniture_id: 'table_1', family: 'desk', params: { w: 500 } },
    ]);
    refused(() => applyPlanCommands(p, [dim('top', 'x', 1100)]), 'part.dimension_unreachable');
  });
});

afterEach(() => {
  (PART_FAMILIES as Map<string, FamilyGenerator>).delete('desk');
});
