import {
  type PartCheckFinding,
  PartSpec,
  type PlanScene,
  type PartSpecParams,
  type PartSpecPart,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from '../index';
import { buildWithGenerator, regenerate } from './build';
import { buildPartSpec } from './commands';
import { PartSpecError } from './errors';
import { tableFamily } from './families/table';
import type { FamilyGenerator } from './families/types';
import { childrenOf, containmentFindings, pathOf, subtree } from './hierarchy';
import { specHash } from './spec-hash';
import { planWithTable } from './__fixtures__/plan-with-table';

// AHS-P03.1: part hierarchy, stable ids, regeneration that keeps overrides (PS-13, PS-14, PS-15).

const STEP1 = { overall_width: 1200, overall_depth: 600, table_height: 450 };
const DRAWER = { drawer_width: 500, drawer_depth: 500, drawer_height: 100, drawer_wall: 12 };

/**
 * A test-only storage family: a carcass root, `n` drawers inside it (each with a front and a
 * handle), ids by semantic position, so `drawer_2` never renames `drawer_1`.
 */
const storage = (contains?: FamilyGenerator['contains']): FamilyGenerator => ({
  family: 'storage',
  version: 'storage@1',
  keys: ['drawers', 'poke'],
  resolve: (p) => ({ params: { drawers: 1, poke: 0, ...p }, findings: [] }),
  parts: (p) => {
    const n = p.drawers as number;
    const box = (
      id: string,
      parent: string | null,
      role: PartSpecPart['role'],
      at: [number, number, number],
      size: [number, number, number],
    ): PartSpecPart => ({
      id,
      parent,
      role,
      frame: { at, rot_z_deg: 0 },
      ops: [{ op: 'box', size }],
      finish_id: null,
      board_mm: null,
      grain: 'none',
    });
    const out = [box('carcass', null, 'side', [0, 0, 0], [600, 500, 200 * n + 40])];
    for (let i = 1; i <= n; i++) {
      const z = 20 + 200 * (i - 1);
      out.push(
        box(
          `drawer_${i}`,
          'carcass',
          'drawer_box',
          [20, 20 + (p.poke as number), z],
          [560, 460, 180],
        ),
      );
      out.push(box(`drawer_${i}_front`, `drawer_${i}`, 'front', [20, 480, z], [560, 18, 180]));
      out.push(
        box(`drawer_${i}_handle`, `drawer_${i}_front`, 'handle', [280, 498, z + 80], [40, 2, 20]),
      );
    }
    return out;
  },
  ...(contains ? { contains } : {}),
});

const ids = (s: PartSpec) => s.parts.map((p) => p.id);
const rules = (f: readonly PartCheckFinding[]) => f.map((x) => x.rule);

describe('part hierarchy helpers', () => {
  const { spec } = buildWithGenerator(storage(), { drawers: 2 });

  it('childrenOf, subtree and pathOf follow the parents', () => {
    expect(childrenOf(spec.parts, null).map((p) => p.id)).toEqual(['carcass']);
    expect(childrenOf(spec.parts, 'carcass').map((p) => p.id)).toEqual(['drawer_1', 'drawer_2']);
    expect(subtree(spec.parts, 'drawer_1').map((p) => p.id)).toEqual([
      'drawer_1',
      'drawer_1_front',
      'drawer_1_handle',
    ]);
    expect(pathOf(spec.parts, 'drawer_2_handle')).toEqual([
      'carcass',
      'drawer_2',
      'drawer_2_front',
      'drawer_2_handle',
    ]);
    expect(subtree(spec.parts, 'nope')).toEqual([]);
    expect(pathOf(spec.parts, 'nope')).toEqual([]);
  });

  it('table@1: the top is the root, legs and drawer hang from it', () => {
    const t = buildPartSpec('table', { ...STEP1, ...DRAWER }).spec;
    expect(childrenOf(t.parts, null).map((p) => p.id)).toEqual(['top']);
    expect(childrenOf(t.parts, 'top').map((p) => p.id)).toEqual([
      'leg_bl',
      'leg_br',
      'leg_fl',
      'leg_fr',
      'drawer',
    ]);
  });

  it('pathOf stops on malformed input that never passed PS-13 (no loop)', () => {
    const a = { ...spec.parts[0]!, id: 'a', parent: 'b' };
    const b = { ...spec.parts[0]!, id: 'b', parent: 'a' };
    expect(pathOf([a, b], 'a').length).toBeLessThanOrEqual(3);
  });

  it('120 parts at depth 4: every helper over every part takes under 1 ms each (estimate)', () => {
    const many: PartSpecPart[] = [];
    for (let i = 0; i < 120; i++)
      many.push({ ...spec.parts[0]!, id: `p${i}`, parent: i % 4 === 0 ? null : `p${i - 1}` });
    const t0 = performance.now();
    for (let r = 0; r < 20; r++)
      for (const p of many) {
        childrenOf(many, p.id);
        subtree(many, p.id);
        pathOf(many, p.id);
      }
    // 20 rounds of 120 x 3 calls; the per-call budget is 1 ms, the mean must be far below it.
    expect((performance.now() - t0) / (20 * 120 * 3)).toBeLessThan(1);
    expect(pathOf(many, 'p7')).toEqual(['p4', 'p5', 'p6', 'p7']);
  });
});

describe('PS-13 through the builder', () => {
  const broken = (mutate: (parts: PartSpecPart[]) => PartSpecPart[]): FamilyGenerator => {
    const g = storage();
    return { ...g, parts: (p) => mutate(g.parts(p)) };
  };
  const refusedWith = (g: FamilyGenerator, rule: string) => {
    let err: unknown;
    try {
      buildWithGenerator(g, { drawers: 1 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(PartSpecError);
    expect((err as PartSpecError).rule).toBe(rule);
  };

  it('refuses a missing parent, a forward reference, a cycle and depth 5', () => {
    refusedWith(
      broken((ps) => ps.map((p) => (p.id === 'drawer_1' ? { ...p, parent: 'x' } : p))),
      'PS-13',
    );
    refusedWith(
      broken((ps) => ps.map((p) => (p.id === 'carcass' ? { ...p, parent: 'drawer_1' } : p))),
      'PS-13',
    );
    refusedWith(
      broken((ps) => ps.map((p) => (p.id === 'carcass' ? { ...p, parent: 'drawer_1_handle' } : p))),
      'PS-13',
    );
    refusedWith(
      broken((ps) => [
        ...ps,
        {
          ...ps[3]!,
          id: 'knob',
          parent: 'drawer_1_handle',
          frame: { at: [290, 498, 100], rot_z_deg: 0 },
        },
      ]),
      'PS-13',
    );
  });
});

describe('PS-14 containment', () => {
  it('a drawer poking out of its carcass warns, and errors only as a load path', () => {
    expect(
      rules(buildWithGenerator(storage({ drawer_box: 'warning' }), { drawers: 1 }).warnings),
    ).toEqual([]);
    const warn = buildWithGenerator(storage({ drawer_box: 'warning' }), { drawers: 1, poke: 30 });
    expect(rules(warn.warnings)).toEqual(['PS-14']);
    expect(warn.warnings[0]!.part_id).toBe('drawer_1');
    expect(() =>
      buildWithGenerator(storage({ drawer_box: 'error' }), { drawers: 1, poke: 30 }),
    ).toThrow(PartSpecError);
  });

  it('table@1 declares none, so its hanging drawer is not checked', () => {
    const t = buildPartSpec('table', { ...STEP1, ...DRAWER }).spec;
    expect(containmentFindings(t, tableFamily)).toEqual([]);
  });
});

describe('regenerate: stable ids and overrides', () => {
  const finished = (s: PartSpec, id: string, finish_id: string): PartSpec => ({
    ...s,
    parts: s.parts.map((p) => (p.id === id ? { ...p, finish_id } : p)),
  });

  it('adding a drawer appends drawer_2 and its children; drawer_1 keeps its id and finish', () => {
    const one = finished(
      buildWithGenerator(storage(), { drawers: 1 }).spec,
      'drawer_1_front',
      'oak-natural',
    );
    const two = regenerate(one, { drawers: 2 }, storage());
    expect(ids(two.spec).slice(0, 4)).toEqual(ids(one));
    expect(ids(two.spec).slice(4)).toEqual(['drawer_2', 'drawer_2_front', 'drawer_2_handle']);
    expect(two.spec.parts.find((p) => p.id === 'drawer_1_front')!.finish_id).toBe('oak-natural');
    expect(two.dropped).toEqual([]);
  });

  it('removing a drawer removes only its subtree and reports its dropped finish (PS-15)', () => {
    let two = buildWithGenerator(storage(), { drawers: 2 }).spec;
    two = finished(finished(two, 'drawer_2_handle', 'brass'), 'drawer_1', 'oak-natural');
    const one = regenerate(two, { drawers: 1 }, storage());
    expect(ids(one.spec)).toEqual(['carcass', 'drawer_1', 'drawer_1_front', 'drawer_1_handle']);
    expect(one.spec.parts.find((p) => p.id === 'drawer_1')!.finish_id).toBe('oak-natural');
    expect(one.dropped).toHaveLength(1);
    expect(one.dropped[0]).toMatchObject({
      rule: 'PS-15',
      severity: 'warning',
      part_id: 'drawer_2_handle',
    });
  });

  it('a part spec written before AHS-P03.1 (no parent keys) parses and hashes unchanged', async () => {
    const t = buildPartSpec('table', { ...STEP1, ...DRAWER }).spec;
    const legacy = {
      ...t,
      parts: t.parts.map(({ parent: _p, ...rest }) => rest),
    };
    const parsed = PartSpec.parse(legacy);
    expect(parsed).toEqual(legacy);
    // Pinned on origin/main 6f110e54, before `parent` existed (nl-trial step 2 params).
    expect(await specHash(parsed)).toBe(
      '9c28497a096e1fdcbd09117660041662003ba2d079fcb0be9360c266ec772344',
    );
  });
});

describe('nl-trial steps 1 to 5 through edit_part_params', () => {
  it('unchanged parts keep their ids at every step; step 2 adds only the drawer', () => {
    const edit = (params: PartSpecParams) =>
      ({ type: 'edit_part_params', furniture_id: 'table_1', params }) as const;
    let p: PlanScene = applyPlanCommands(planWithTable(), [
      { type: 'set_part_spec', furniture_id: 'table_1', family: 'table', params: STEP1 },
    ]);
    const idsOf = (x: PlanScene) => x.furniture[0]!.part_spec!.parts.map((q) => q.id);
    const step1 = idsOf(p);
    expect(step1).toEqual(['top', 'leg_bl', 'leg_br', 'leg_fl', 'leg_fr']);
    p = applyPlanCommands(p, [edit(DRAWER)]);
    expect(idsOf(p)).toEqual([...step1, 'drawer']);
    const step2 = idsOf(p);
    const later: PartSpecParams[] = [
      { corner_radius: 30 },
      { table_height: 500 },
      { leg_section: 35 },
    ];
    for (const params of later) {
      p = applyPlanCommands(p, [edit(params)]);
      expect(idsOf(p)).toEqual(step2);
    }
  });
});
