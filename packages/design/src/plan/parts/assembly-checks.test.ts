import { describe, expect, it } from 'vitest';
import {
  PartCheckReport,
  type PartFinding,
  type PartSpec,
  type PlanFurniture,
  type PlanScene,
} from '@tatva/contracts';
import { DEFAULT_RULES } from '../../rules';
import { clearanceZones, FRONT_SWING_RULE } from '../furniture/clearance';
import { partFindingSentence, partRuleLine } from '../checks-view';
import {
  assemblyFixtures,
  brokenAssemblies,
  inspectionFor,
  wardrobeAgainstBed,
} from './__fixtures__/broken-assemblies';
import { planWithTable } from './__fixtures__/plan-with-table';
import { ASSEMBLY_FIGURES, assemblyFindings, frontSwingFindings } from './assembly-checks';
import {
  CLEARANCE_RULE_RE,
  inspectionFindings,
  PART_CHECK_TOLERANCES,
  PART_CHECKS_VERSION,
  partChecks,
  specRuleFindings,
} from './checks';
import { buildPartSpec, PART_FAMILIES } from './commands';
import { CHAIR_PARAMS } from './families/chair';
import { DESK_PARAMS } from './families/desk';
import { FREE_CABINET_RANGES } from './families/free-cabinet';
import { SHELF_UNIT_RANGES } from './families/shelf-unit';
import { TABLE_RANGES } from './families/table';
import type { FamilyGenerator } from './families/types';
import { partPlainName } from './inspection-view';

/**
 * AHS-P04.6 acceptance:
 * 1. each broken fixture yields exactly its expected rule ids and severities;
 * 2. every valid AHS-P04.1 to P04.4 family fixture (defaults, each range end, the desk options)
 *    yields no assembly error;
 * 3. a declared joint never yields AS-01;
 * 4. no message or plain sentence says safe, strong, stable or certified.
 */

const T = PART_CHECK_TOLERANCES;
const asm = (spec: PartSpec) => assemblyFindings('piece_1', spec, T).drafts;
const short = (f: readonly Pick<PartFinding, 'rule_id' | 'severity' | 'part_id'>[]) =>
  f.map((x) => `${x.rule_id} ${x.severity} ${x.part_id ?? '-'}`).sort();

describe('acceptance 1: each broken fixture gives exactly its expected findings', () => {
  it.each(assemblyFixtures().map((b) => [b.name, b] as const))('%s', (_n, b) => {
    // Layer 1 in full (the spec rules and the assembly rules, as partChecks runs them).
    const rules = specRuleFindings('piece_1', b.spec);
    const contained = new Set(
      rules.flatMap((f) => (f.rule_id === 'PS-14' && f.part_id ? [f.part_id] : [])),
    );
    const found = [...rules, ...assemblyFindings('piece_1', b.spec, T, contained).drafts];
    // Every error, and every assembly finding. The family's own review warnings (PS-03 shelf span,
    // PS-12 usual range) are on the unbroken piece too, so they are not part of the fault.
    const judged = found.filter((f) => f.severity === 'error' || f.rule_id.startsWith('AS-'));
    expect(short(judged)).toEqual(short(b.expected));
  });

  it('the AS-01 to AS-03 fixtures, built faithfully, give no G-06 to G-08 on top (one fault, one finding)', () => {
    for (const b of assemblyFixtures()) {
      const r = assemblyFindings('piece_1', b.spec, T);
      const g = inspectionFindings('piece_1', b.spec, inspectionFor(b.spec), r.skip);
      expect(
        g.filter((f) => ['G-06', 'G-07', 'G-08'].includes(f.rule_id)),
        b.name,
      ).toEqual([]);
    }
  });

  it('the mirrored desk (RT-2) has a clean spec, so layer 1 says nothing and the preview gives G-03', () => {
    const mirrored = brokenAssemblies().find((b) => b.name.startsWith('mirrored'))!;
    expect(asm(mirrored.spec)).toEqual([]);
    const g = inspectionFindings('piece_1', mirrored.spec, mirrored.inspection);
    expect(new Set(g.map((f) => `${f.rule_id} ${f.severity}`))).toEqual(new Set(['G-03 error']));
  });

  it('AS-08: a wardrobe stand-in 200 mm from a bed warns, with the measured and needed room', () => {
    const { scene, id, swing } = wardrobeAgainstBed(200);
    const f = frontSwingFindings(scene, id);
    expect(f).toMatchObject([
      {
        rule_id: 'AS-08',
        layer: 3,
        severity: 'warning',
        measured: 200,
        allowed: swing,
        unit: 'mm',
        basis: 'assumption',
      },
    ]);
    // Through partChecks: AS-08 in the room, and the two 700 mm doors' AS-07 (PL-FURN warnings may
    // also show; they are the plan's own checks, unchanged).
    const r = partChecks({ scene, objectIds: [id] });
    expect(short(r.findings.filter((x) => x.rule_id.startsWith('AS-')))).toEqual([
      'AS-07 warning door_1',
      'AS-07 warning door_2',
      'AS-08 warning -',
    ]);
    expect(r.findings.filter((x) => x.severity === 'error')).toEqual([]);
    // The spec's front (+y, where the doors are) is the plan piece's front: a bed 200 mm behind
    // the piece is not in the swing.
    const spec = scene.furniture[0]!.part_spec!;
    const doorY = Math.min(
      ...spec.parts.filter((p) => p.role === 'door').map((p) => p.frame.at[1]),
    );
    expect(doorY).toBeGreaterThan(spec.envelope[1] / 2);
    const wardrobe = scene.furniture[0]!;
    const behind = {
      ...scene,
      furniture: [
        { ...wardrobe, y_mm: 2_000 },
        {
          ...scene.furniture[1]!,
          y_mm: 2_000 - wardrobe.size.depth_mm / 2 - 200 - 1_000,
        },
      ],
    };
    expect(frontSwingFindings(behind, id)).toEqual([]);
    // Room enough: nothing.
    const far = wardrobeAgainstBed(swing + 100);
    expect(frontSwingFindings(far.scene, far.id)).toEqual([]);
  });
});

describe('AS-08 goes through clearanceZones without changing any clearance value', () => {
  const piece = (): PlanFurniture => planWithTable().furniture[0]!;

  it('the zones without a swing are exactly the zones before; a swing adds one front zone', () => {
    for (const category of ['wardrobe', 'desk', 'dresser', 'dining_table'] as const) {
      const f = { ...piece(), category, front_access: 'hinged_doors' as const };
      const before = clearanceZones(f);
      expect(clearanceZones(f, DEFAULT_RULES, {})).toEqual(before);
      expect(clearanceZones(f, DEFAULT_RULES, { front_swing_mm: 0 })).toEqual(before);
      const withSwing = clearanceZones(f, DEFAULT_RULES, { front_swing_mm: 550 });
      expect(withSwing.slice(0, -1)).toEqual(before);
      expect(withSwing.at(-1)).toMatchObject({
        side: 'front',
        need_mm: 550,
        rule: { id: FRONT_SWING_RULE.id, value_mm: 550, basis: 'assumption' },
      });
    }
    // The room designer's rule table is untouched.
    expect(Object.values(DEFAULT_RULES).some((r) => r.id === 'AS-08')).toBe(false);
  });

  it('a wall-hung piece has no zones, with or without a swing', () => {
    const f = { ...piece(), elevation_mm: 1_500 };
    expect(clearanceZones(f, DEFAULT_RULES, { front_swing_mm: 550 })).toEqual([]);
  });
});

/** Every value each family refuses outside, as [key, min, max]. */
function familyRanges(family: string): [string, number, number][] {
  const fromDefs = (defs: readonly { key: string; min: number | null; max: number | null }[]) =>
    defs.flatMap((d) =>
      d.min !== null && d.max !== null ? [[d.key, d.min, d.max] as [string, number, number]] : [],
    );
  switch (family) {
    case 'table':
      return Object.entries(TABLE_RANGES).map(([k, [lo, hi]]) => [k, lo, hi]);
    case 'desk':
      return fromDefs(DESK_PARAMS);
    case 'chair':
      return fromDefs(CHAIR_PARAMS);
    case 'shelf_unit':
    case 'storage':
      return Object.entries(SHELF_UNIT_RANGES).map(([k, r]) => [k, r.min, r.max]);
    case 'free_cabinet':
      return Object.entries(FREE_CABINET_RANGES).map(([k, r]) => [k, r.min, r.max]);
    default:
      return [];
  }
}

const BASE: Record<string, Record<string, number | string>> = {
  table: { overall_width: 1_200, overall_depth: 600, table_height: 750 },
};

/** Valid specs: defaults, each range end on its own, the desk options and storage drawers. */
function validSpecs(): { name: string; spec: PartSpec }[] {
  const out: { name: string; spec: PartSpec }[] = [];
  const tryBuild = (name: string, family: string, params: Record<string, number | string>) => {
    try {
      out.push({ name, spec: buildPartSpec(family as never, params).spec });
    } catch {
      // A combination the family refuses is not a valid fixture.
    }
  };
  for (const [family, gen] of PART_FAMILIES) {
    const base = BASE[family] ?? {};
    tryBuild(`${family} defaults`, family, base);
    for (const [k, lo, hi] of familyRanges(family))
      if (gen.keys.includes(k))
        for (const v of [lo, hi]) tryBuild(`${family} ${k}=${v}`, family, { ...base, [k]: v });
  }
  tryBuild('table with a drawer', 'table', {
    ...BASE.table!,
    drawer_width: 500,
    drawer_depth: 400,
    drawer_height: 100,
    drawer_wall: 12,
  });
  for (const pedestal of ['none', 'left', 'right'])
    for (const drawers of [0, 1, 4])
      for (const return_side of ['left', 'right'])
        for (const cable_cutout of ['none', 'grommet_60', 'slot_400x60'])
          tryBuild(`desk ${pedestal} ${drawers} ${return_side} ${cable_cutout}`, 'desk', {
            pedestal,
            drawers,
            return_length: 800,
            return_side,
            cable_cutout,
          });
  for (let drawers = 1; drawers <= 8; drawers++)
    tryBuild(`storage ${drawers} drawers`, 'storage', {
      overall_width: 800,
      overall_depth: 450,
      overall_height: 2_100,
      drawers,
    });
  for (const w of [300, 1_300, 2_400])
    for (const h of [150, 2_400])
      tryBuild(`free_cabinet ${w}x${h}`, 'free_cabinet', { overall_width: w, overall_height: h });
  return out;
}

describe('acceptance 2: valid family fixtures give no assembly error', () => {
  const specs = validSpecs();

  it('covers every registered family and a real number of fixtures', () => {
    const families = new Set(specs.map((s) => s.spec.family));
    expect([...families].sort()).toEqual([...PART_FAMILIES.keys()].sort());
    expect(specs.length).toBeGreaterThan(80);
  });

  it.each(specs.map((s) => [s.name, s.spec] as const))('%s', (_n, spec) => {
    const f = asm(spec);
    // Only the AS-07 wide-door warning may appear on a valid piece; nothing else.
    expect(
      f.filter((x) => x.rule_id !== 'AS-07' || x.severity !== 'warning'),
      JSON.stringify(f),
    ).toEqual([]);
    // And the faithful preview of it adds no G-06 to G-08 either.
    const g = inspectionFindings('piece_1', spec, inspectionFor(spec));
    expect(g).toEqual([]);
  });
});

describe('acceptance 3: a declared joint never gives AS-01', () => {
  it('a leg pushed 5 mm into the top is AS-01 unless the pair is declared a joint', () => {
    const table = PART_FAMILIES.get('table')!;
    const spec = buildPartSpec('table', BASE.table as never).spec;
    const leg = spec.parts.find((p) => p.id === 'leg_fl')!;
    const pushed: PartSpec = {
      ...spec,
      parts: spec.parts.map((p) =>
        p.id === 'leg_fl'
          ? {
              ...p,
              frame: { ...p.frame, at: [leg.frame.at[0], leg.frame.at[1], leg.frame.at[2] + 5] },
            }
          : p,
      ),
    };
    expect(asm(pushed)).toMatchObject([
      { rule_id: 'AS-01', severity: 'error', part_id: 'top', other_part_id: 'leg_fl' },
    ]);
    const jointed: FamilyGenerator = {
      ...table,
      joins: [{ a: '^leg_fl$', b: '^top$', kind: 'joint' }, ...(table.joins ?? [])],
    };
    const families = PART_FAMILIES as Map<string, FamilyGenerator>;
    families.set('table', jointed);
    try {
      expect(asm(pushed)).toEqual([]);
    } finally {
      families.set('table', table);
    }
  });
});

describe('families and records', () => {
  it('free_cabinet front swing is its widest door (an estimate); a family with no generator gets nothing', () => {
    const gen = PART_FAMILIES.get('free_cabinet')!;
    const params = gen.resolve({ overall_width: 1_400 }).params!;
    const swing = gen.frontSwing!(params);
    const doors = buildPartSpec('free_cabinet', { overall_width: 1_400 }).spec.parts.filter(
      (p) => p.role === 'door',
    );
    expect(doors.length).toBeGreaterThan(0);
    expect(swing.mm).toBeGreaterThan(0);
    expect(swing.basis).toMatch(/estimate/);
    const spec = buildPartSpec('free_cabinet', {}).spec;
    expect(assemblyFindings('x', { ...spec, family: 'wardrobe' as never }, T).drafts).toEqual([]);
  });

  it('AS-07 uses hingesFor by height; 650 mm is the proposed threshold', () => {
    expect(ASSEMBLY_FIGURES.wide_door_mm).toBe(650);
    const narrow = buildPartSpec('free_cabinet', { overall_width: 1_200 }).spec;
    expect(asm(narrow).filter((f) => f.rule_id === 'AS-07')).toEqual([]);
  });

  it('partChecks carries the AS findings with ids, under part-checks-2; AS-08 counts as a clearance', () => {
    expect(PART_CHECKS_VERSION).toBe('part-checks-2');
    const { scene, id } = wardrobeAgainstBed(200);
    const r = partChecks({ scene, objectIds: [id] });
    expect(PartCheckReport.parse(r)).toEqual(r);
    const f = r.findings.find((x) => x.rule_id === 'AS-08')!;
    expect(f.id).toBe(`AS-08:${id}:-`);
    expect(CLEARANCE_RULE_RE.test('AS-08')).toBe(true);
    expect(CLEARANCE_RULE_RE.test('AS-07')).toBe(false);
    expect(CLEARANCE_RULE_RE.test('PL-FURN-04')).toBe(true);
  });
});

describe('acceptance 4: no message says safe, strong, stable or certified', () => {
  const BANNED = /safe|strong|stabl|certif|buildable|manufactur/i;

  it('over every fixture finding, engine message and plain sentence', () => {
    const texts: string[] = [];
    const all: PartFinding[] = [];
    for (const b of assemblyFixtures()) {
      const r = partChecks({ scene: sceneWith(b.spec), objectIds: ['table_1'] });
      all.push(...r.findings);
    }
    const bed = wardrobeAgainstBed(200);
    all.push(...partChecks({ scene: bed.scene, objectIds: [bed.id] }).findings);
    const ids = new Set(all.map((f) => f.rule_id));
    for (let i = 1; i <= 8; i++) expect(ids, `AS-0${i}`).toContain(`AS-0${i}`);
    for (const f of all)
      texts.push(f.message, partFindingSentence(f, partPlainName), partRuleLine(f));
    for (const t of texts) {
      expect(t, t).not.toMatch(BANNED);
      expect(t, t).not.toContain('—');
    }
  });
});

describe('speed (proposed budget: layer 1 and room checks under 5 ms median per piece)', () => {
  it('a 4-drawer desk with a return in a room', () => {
    const spec = buildPartSpec('desk', {
      pedestal: 'right',
      drawers: 4,
      return_length: 800,
      return_side: 'left',
      cable_cutout: 'grommet_60',
    }).spec;
    const scene = sceneWith(spec);
    const run = () => {
      assemblyFindings('table_1', spec, T);
      frontSwingFindings(scene, 'table_1');
    };
    for (let i = 0; i < 5; i++) run();
    const times: number[] = [];
    for (let i = 0; i < 41; i++) {
      const t0 = performance.now();
      run();
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    // Seen locally on 12 Dec 2026: a median of 0.373 ms over 41 runs (one Mac, not a benchmark).
    // The 5 ms figure is a proposal; CI machines vary, so the test allows 25 ms.
    expect(times[20]!).toBeLessThan(25);
  });
});

/** The plan's one table piece carrying `spec` (sized to its envelope). */
function sceneWith(spec: PartSpec): PlanScene {
  const p = planWithTable();
  const f = p.furniture[0]!;
  return {
    ...p,
    furniture: [
      {
        ...f,
        size: {
          ...f.size,
          width_mm: spec.envelope[0],
          depth_mm: spec.envelope[1],
          height_mm: spec.envelope[2],
        },
        part_spec: spec,
      },
    ],
  };
}
