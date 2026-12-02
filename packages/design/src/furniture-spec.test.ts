import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FURNITURE_PARAMETER_INFO,
  FURNITURE_REQUIRED_PARAMETERS,
  FURNITURE_SPEC_CATEGORIES,
  type FurnitureSpecModelOutput,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  applyFurnitureValues,
  finishFurnitureSpec,
  FURNITURE_MATERIAL_PARTS,
  FURNITURE_RANGE_RULES,
  FURNITURE_RULEBOOK_SEED,
  furnitureParameterCheck,
  furnitureNumbersIn,
  type FurnitureAllowedMaterial,
} from './furniture-spec';

const OAK = '00000000-0000-4000-8000-0000000000a1';
const TEAK = '00000000-0000-4000-8000-0000000000a2';
const ALLOWED: FurnitureAllowedMaterial[] = [
  { source: 'knowledge', ref_id: OAK, key: 'oak' },
  { source: 'catalogue', ref_id: TEAK, key: 'teak-honey' },
];

const v = (
  parameter: FurnitureSpecModelOutput['values'][number]['parameter'],
  number: number | null,
  from_member: boolean,
  text: string | null = null,
) => ({ parameter, number, text, from_member });

/**
 * The golden case (AI3-09 "Test 3"; 42/08 T1): "Dining chair, seat 450 mm high, 430 deep, 450
 * wide, oak". The model answers with other numbers for the member's sizes, invents a load and a
 * joint, proposes a back angle (no rule) and names a material that is not allowed.
 */
const GOLDEN_TEXT = 'Dining chair, seat 450 mm high, 430 deep, 450 wide, oak';
const GOLDEN_OUTPUT: FurnitureSpecModelOutput = {
  title: 'Oak dining chair',
  values: [
    v('seat_height', 470, true),
    v('seat_depth', 440, false),
    v('seat_width', 450, true),
    v('back_angle', 100, false),
    v('leg_section', 40, false),
    v('intended_load', null, false, 'one adult up to a heavy load'),
    v('joint_types', null, true, 'mortise and tenon'),
    v('material_grade', null, true, 'oak'),
  ],
  materials: [
    { part: 'frame', key: 'oak' },
    { part: 'seat', key: 'rosewood' },
  ],
  flags: { injection_suspected: false },
};

describe('AI3-09 furniture spec: golden dining chair', () => {
  const finished = finishFurnitureSpec({
    category: 'chair',
    memberText: GOLDEN_TEXT,
    given: [
      { parameter: 'seat_height', value: 450 },
      { parameter: 'seat_depth', value: 430 },
      { parameter: 'seat_width', value: 450 },
    ],
    output: GOLDEN_OUTPUT,
    allowedMaterials: ALLOWED,
  });
  const check = furnitureParameterCheck({
    category: 'chair',
    values: [...finished.dims, ...finished.construction],
  });

  it('keeps the member sizes exactly, whatever the model said', () => {
    expect(finished.dims).toEqual([
      { parameter: 'seat_height', value: 450, origin: 'specified' },
      { parameter: 'seat_depth', value: 430, origin: 'specified' },
      { parameter: 'seat_width', value: 450, origin: 'specified' },
    ]);
  });

  it('never keeps an invented load, joint or a size with no rule', () => {
    const params = [...finished.dims, ...finished.construction].map((x) => x.parameter);
    expect(params).not.toContain('intended_load');
    expect(params).not.toContain('joint_types');
    expect(params).not.toContain('back_angle');
    expect(params).not.toContain('leg_section');
  });

  it('keeps the grade the member wrote ("oak")', () => {
    expect(finished.construction).toEqual([
      { parameter: 'material_grade', value: 'oak', origin: 'specified' },
    ]);
  });

  it('lists what is missing before it can be made', () => {
    expect(check.missing.map((m) => m.parameter)).toEqual([
      'back_angle',
      'leg_section',
      'joint_types',
      'intended_load',
    ]);
  });

  it('checks each size against its rule and flags the assumptions', () => {
    const height = check.values.find((x) => x.parameter === 'seat_height')!;
    expect(height.rule).toMatchObject({
      rule_id: 'FUR-CHR-01',
      min: 430,
      max: 485,
      assumption: true,
    });
    expect(height.range).toBe('within');
    expect(check.values.find((x) => x.parameter === 'seat_depth')!.rule?.rule_id).toBe(
      'FUR-CHR-02',
    );
    expect(check.values.find((x) => x.parameter === 'material_grade')!.rule).toBeNull();
    expect(check.outside).toBe(0);
  });

  it('keeps only allowed materials, by id', () => {
    expect(finished.materials).toEqual([{ part: 'frame', source: 'knowledge', ref_id: OAK }]);
    expect(finished.dropped.materials).toBe(1);
  });

  it('stays an early design: no record can lift it here', () => {
    expect(check.design_status).toBe('preliminary_design');
  });
});

describe('finishFurnitureSpec', () => {
  it('treats a "from the member" number that is not in their words as a proposal', () => {
    const out = finishFurnitureSpec({
      category: 'chair',
      memberText: 'a chair with a seat around 450',
      given: [],
      output: {
        ...GOLDEN_OUTPUT,
        values: [
          v('seat_height', 450, true),
          v('seat_depth', 999, true),
          v('seat_width', 470, true),
        ],
      },
      allowedMaterials: [],
    });
    expect(out.dims).toEqual([
      { parameter: 'seat_height', value: 450, origin: 'specified' },
      // 999 is neither said nor inside FUR-CHR-02: dropped. 470 is inside FUR-CHR-03: proposed.
      { parameter: 'seat_width', value: 470, origin: 'proposed' },
    ]);
  });

  it('drops a proposal outside its rule and keeps one inside', () => {
    const out = finishFurnitureSpec({
      category: 'sofa',
      memberText: 'a three seater sofa',
      given: [],
      output: {
        ...GOLDEN_OUTPUT,
        values: [
          v('seat_height', 520, false),
          v('seat_depth', 560, false),
          v('overall_width', 2100, false),
        ],
      },
      allowedMaterials: [],
    });
    expect(out.dims).toEqual([{ parameter: 'seat_depth', value: 560, origin: 'proposed' }]);
  });

  it('drops parameters outside the category and repeated ones', () => {
    const out = finishFurnitureSpec({
      category: 'bed',
      memberText: 'a bed',
      given: [],
      output: {
        ...GOLDEN_OUTPUT,
        values: [
          v('seat_height', 450, false),
          v('mattress_top_height', 500, false),
          v('mattress_top_height', 480, false),
        ],
      },
      allowedMaterials: [],
    });
    expect(out.dims).toEqual([
      { parameter: 'mattress_top_height', value: 500, origin: 'proposed' },
    ]);
    expect(out.dropped.values).toBe(2);
  });

  it('keeps a member value outside the range and shows it, never fixes it', () => {
    const out = finishFurnitureSpec({
      category: 'wardrobe',
      memberText: 'wardrobe 300 deep with hanging rail',
      given: [],
      output: { ...GOLDEN_OUTPUT, values: [v('overall_depth', 300, true)] },
      allowedMaterials: [],
    });
    const check = furnitureParameterCheck({ category: 'wardrobe', values: out.dims });
    expect(out.dims).toEqual([{ parameter: 'overall_depth', value: 300, origin: 'specified' }]);
    expect(check.values[0]).toMatchObject({ range: 'below', rule: { rule_id: 'FUR-WRD-01' } });
    expect(check.outside).toBe(1);
  });

  it('refuses a material part the category does not have', () => {
    const out = finishFurnitureSpec({
      category: 'wardrobe',
      memberText: 'teak wardrobe',
      given: [],
      output: {
        ...GOLDEN_OUTPUT,
        materials: [
          { part: 'seat', key: 'teak-honey' },
          { part: 'shutters', key: 'Teak-Honey' },
        ],
      },
      allowedMaterials: ALLOWED,
    });
    expect(out.materials).toEqual([{ part: 'shutters', source: 'catalogue', ref_id: TEAK }]);
  });

  it('answers with the category name and no values when no call was made', () => {
    const out = finishFurnitureSpec({
      category: 'dining_table',
      memberText: '',
      given: [{ parameter: 'table_height', value: 760 }],
      output: null,
      allowedMaterials: [],
    });
    expect(out.title).toBe('Dining table');
    expect(out.dims).toEqual([{ parameter: 'table_height', value: 760, origin: 'specified' }]);
  });

  it('reads numbers with commas and decimals', () => {
    expect(furnitureNumbersIn('1,800 span, 12.5 board, 450')).toEqual([1800, 12.5, 450]);
  });
});

describe('applyFurnitureValues', () => {
  it('sets member values as specified, clears with null and keeps the category order', () => {
    const out = applyFurnitureValues(
      'chair',
      [
        { parameter: 'seat_width', value: 470, origin: 'proposed' },
        { parameter: 'seat_height', value: 450, origin: 'specified' },
      ],
      [
        { parameter: 'seat_width', value: 480 },
        { parameter: 'seat_height', value: null },
        { parameter: 'joint_types', value: 'dowel' },
        { parameter: 'table_height', value: 760 },
      ],
    );
    expect(out.dims).toEqual([{ parameter: 'seat_width', value: 480, origin: 'specified' }]);
    expect(out.construction).toEqual([
      { parameter: 'joint_types', value: 'dowel', origin: 'specified' },
    ]);
  });
});

describe('the range rules', () => {
  it('give every rule a cited source, a known parameter in its category and a sound range', () => {
    const ids = new Set<string>();
    for (const r of FURNITURE_RANGE_RULES) {
      expect(ids.has(r.id)).toBe(false);
      ids.add(r.id);
      expect(r.id).toMatch(/^FUR-[A-Z]{3}-\d{2}$/);
      expect(FURNITURE_REQUIRED_PARAMETERS[r.category]).toContain(r.parameter);
      expect(FURNITURE_PARAMETER_INFO[r.parameter].unit).toBe('mm');
      expect(r.source).toContain('TATVA-DOCS/27 doc 06');
      expect(r.min !== null || r.max !== null).toBe(true);
      if (r.min !== null && r.max !== null) expect(r.max).toBeGreaterThan(r.min);
    }
  });

  it('seeds one draft-ready rulebook row per rule, low confidence for assumptions', () => {
    expect(FURNITURE_RULEBOOK_SEED).toHaveLength(FURNITURE_RANGE_RULES.length);
    for (const row of FURNITURE_RULEBOOK_SEED) {
      expect(row.kind).toBe('check');
      expect(row.domain).toBe('furniture');
      expect(row.confidence).toBe(row.basis === 'assumption' ? 'low' : 'medium');
    }
  });

  it('gives every category material parts', () => {
    for (const c of FURNITURE_SPEC_CATEGORIES)
      expect(FURNITURE_MATERIAL_PARTS[c].length).toBeGreaterThan(0);
  });
});

describe('seed 106 equals the compiled furniture rules', () => {
  const SEED = readFileSync(
    join(__dirname, '..', '..', 'db', 'seeds', '106_ai3_furniture_spec.sql'),
    'utf8',
  );
  const re =
    /^ {2}\('(FUR-[A-Z]{3}-\d{2})', 1, 'furniture', 'check', '((?:[^']|'')*)', '((?:[^']|'')*)'::jsonb, '((?:[^']|'')*)'::jsonb, '((?:[^']|'')*)', '([a-z]+)', '([a-z]+)', 'draft', 'seed'\),?$/gm;
  const un = (x: string) => x.replace(/''/g, "'");
  const rows = [...SEED.matchAll(re)].map((m) => ({
    id: m[1]!,
    domain: 'furniture' as const,
    kind: 'check' as const,
    title: un(m[2]!),
    value: JSON.parse(un(m[3]!)) as unknown,
    source: un(m[5]!),
    basis: m[6]!,
    confidence: m[7]!,
  }));

  it('holds every FUR rule once, as a draft, with its values and source', () => {
    expect(rows).toEqual(FURNITURE_RULEBOOK_SEED);
  });

  it('has no em dash', () => {
    expect(SEED).not.toContain('\u2014');
  });
});
