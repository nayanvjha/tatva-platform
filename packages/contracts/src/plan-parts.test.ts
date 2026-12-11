import { describe, expect, it } from 'vitest';
import {
  AiLimitsSetting,
  PART_CHECK_METHOD_IDS,
  PART_CHECK_METHODS,
  PartCheckReport,
  PartChecksRequest,
  PART_PREVIEW_LABEL,
  PartFinding,
  PartInspectionView,
  PartProposalResult,
  PartsView,
  PART_SPEC_MAX_DEPTH,
  PART_SPEC_SCHEMA,
  PartSpec,
  type PartSpecPart,
  PartSpecProposalInput,
  partBoxMm,
  PlanFurniture,
} from './index';

// AHS-P02.2: the part spec on PlanFurniture, layer-1 rules PS-01, PS-02, PS-04, PS-05.

const leg = (id: string, x: number, y: number): PartSpecPart => ({
  id,
  role: 'leg',
  frame: { at: [x, y, 0], rot_z_deg: 0 },
  ops: [{ op: 'box', size: [50, 50, 708] }],
  finish_id: null,
  board_mm: null,
  grain: 'length',
});

/** A 1200 x 600 x 750 table: a 42 mm top on four 50 mm legs. */
const table = () => ({
  schema: PART_SPEC_SCHEMA,
  family: 'table' as const,
  family_version: 'table@1',
  params: { overall_width: 1200, overall_depth: 600, table_height: 750, top_thickness: 42 },
  parts: [
    {
      id: 'top',
      role: 'top' as const,
      frame: { at: [0, 0, 708] as [number, number, number], rot_z_deg: 0 as const },
      ops: [
        { op: 'box' as const, size: [1200, 600, 42] as [number, number, number] },
        { op: 'bevel' as const, edges: 'top_rim' as const, r: 3 },
      ],
      finish_id: 'oak-natural',
      board_mm: 42,
      grain: 'length' as const,
    },
    leg('leg_fl', 0, 0),
    leg('leg_fr', 1150, 0),
    leg('leg_bl', 0, 550),
    leg('leg_br', 1150, 550),
  ],
  envelope: [1200, 600, 750] as [number, number, number],
});

const messages = (v: unknown) => {
  const r = PartSpec.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};
const rule = (v: unknown, id: string) =>
  expect(messages(v).some((m) => m.startsWith(id))).toBe(true);

describe('PartSpec', () => {
  it('a valid spec parses and its envelope is the union of the parts', () => {
    expect(messages(table())).toEqual([]);
    expect(partBoxMm(table().parts[0]!)).toEqual({ min: [0, 0, 708], max: [1200, 600, 750] });
  });

  it('PS-02: a repeated part id is refused', () => {
    const s = table();
    s.parts[2] = { ...s.parts[2]!, id: 'leg_fl' };
    rule(s, 'PS-02');
  });

  it('PS-01: a size that is not whole millimetres is refused', () => {
    const s = table();
    s.parts[0]!.ops[0] = { op: 'box', size: [1200.5, 600, 42] };
    rule(s, 'PS-01');
  });

  it('PS-05: a part outside the envelope is refused', () => {
    const s = table();
    s.parts[1] = leg('leg_fl', 1200, 0);
    rule(s, 'PS-05');
  });

  it('PS-04: a wrong envelope is refused', () => {
    rule({ ...table(), envelope: [1200, 600, 760] }, 'PS-04');
    rule({ ...table(), envelope: [1300, 600, 750] }, 'PS-04');
  });

  it('PS-01: an unknown key is refused, at every level', () => {
    rule({ ...table(), colour: 'red' }, 'PS-01');
    const s = table();
    (s.parts[0] as Record<string, unknown>).sculta = 'box(1,1,1)';
    rule(s, 'PS-01');
  });

  it('PS-01: more than 120 parts is refused; 120 parse', () => {
    const many = (n: number) => ({
      ...table(),
      parts: Array.from({ length: n }, (_, i) =>
        leg(`p${i}`, (i % 20) * 50, Math.floor(i / 20) * 50),
      ),
      envelope: [1000, Math.ceil(n / 20) * 50, 708] as [number, number, number],
    });
    expect(messages(many(120))).toEqual([]);
    rule(many(121), 'PS-01');
    // Size of a 120-part spec in a stored plan (target under 64 KB per piece, estimate).
    expect(JSON.stringify(many(120)).length).toBeLessThan(64 * 1024);
  });

  it('PS-01: family_version must name the same family', () => {
    rule({ ...table(), family_version: 'chair@1' }, 'PS-01');
  });

  it('turned parts swap width and depth; arrays and cylinders grow the box; cuts do not', () => {
    const p = (ops: PartSpecPart['ops'], rot: 0 | 90 = 0): PartSpecPart => ({
      ...leg('x', 10, 20),
      frame: { at: [10, 20, 0], rot_z_deg: rot },
      ops,
    });
    expect(partBoxMm(p([{ op: 'box', size: [300, 40, 18] }], 90))!.max).toEqual([50, 320, 18]);
    expect(
      partBoxMm(
        p([
          { op: 'box', size: [40, 40, 18] },
          { op: 'array', n: 3, step: [100, 0, 0] },
        ]),
      )!.max,
    ).toEqual([250, 60, 18]);
    expect(partBoxMm(p([{ op: 'cyl', r: 20, h: 700, axis: 'z', segments: 24 }]))!.max).toEqual([
      50, 60, 700,
    ]);
    expect(
      partBoxMm(
        p([
          { op: 'box', size: [100, 100, 18] },
          { op: 'cut_box', at: [-5, 40, -5], size: [110, 20, 28] },
        ]),
      )!.max,
    ).toEqual([110, 120, 18]);
  });

  it('sits on PlanFurniture as an optional field', () => {
    const f = {
      id: 'f1',
      level_id: 'l1',
      item: { kind: 'generic', ref: 'table', variant_ref: null, label: 'Table' },
      category: 'dining_table',
      x_mm: 2000,
      y_mm: 1500,
      rotation_deg: 0,
      size: {
        width_mm: 1200,
        depth_mm: 600,
        height_mm: 750,
        source: 'generic_standard',
        note: null,
      },
      elevation_mm: 0,
      front_access: 'none',
      floor_layer: false,
      layer_id: null,
      locked: false,
    };
    expect(PlanFurniture.safeParse(f).success).toBe(true);
    expect(PlanFurniture.safeParse({ ...f, part_spec: table() }).success).toBe(true);
    expect(
      PlanFurniture.safeParse({ ...f, part_spec: { ...table(), envelope: [1, 1, 1] } }).success,
    ).toBe(false);
  });
});

describe('PartSpecProposalInput', () => {
  it('carries a family and params only; parts are refused', () => {
    const { family, params } = table();
    expect(PartSpecProposalInput.safeParse({ family, params }).success).toBe(true);
    expect(PartSpecProposalInput.safeParse({ family, params, parts: table().parts }).success).toBe(
      false,
    );
  });
});

// AHS-P03.1: the part hierarchy (PS-13). `parent` is optional and read as null when absent.
describe('PartSpec part hierarchy (PS-13)', () => {
  const withParents = (parents: Record<string, string | null>) => {
    const t = table();
    return { ...t, parts: t.parts.map((p) => ({ ...p, parent: parents[p.id] ?? null })) };
  };

  it('a spec without parent parses unchanged: no key is added', () => {
    const r = PartSpec.parse(table());
    expect(r.parts.every((p) => !('parent' in p))).toBe(true);
    expect(r).toEqual(table());
  });

  it('legs under the top parse; several roots are allowed', () => {
    expect(messages(withParents({ leg_fl: 'top', leg_fr: 'top' }))).toEqual([]);
  });

  it('refuses a missing parent, a forward reference and a self parent', () => {
    rule(withParents({ leg_fl: 'shelf' }), 'PS-13');
    rule(withParents({ top: 'leg_fl' }), 'PS-13');
    rule(withParents({ leg_fl: 'leg_fl' }), 'PS-13');
  });

  it('refuses a cycle (it is always a forward reference somewhere)', () => {
    rule(withParents({ top: 'leg_br', leg_br: 'top' }), 'PS-13');
  });

  it('allows depth 4 and refuses depth 5', () => {
    rule(
      withParents({ leg_fl: 'top', leg_fr: 'leg_fl', leg_bl: 'leg_fr', leg_br: 'leg_bl' }),
      'PS-13',
    );
    expect(messages(withParents({ leg_fl: 'top', leg_fr: 'leg_fl', leg_bl: 'leg_fr' }))).toEqual(
      [],
    );
    expect(PART_SPEC_MAX_DEPTH).toBe(4);
  });
});

describe('AHS-P02.8 part check shapes', () => {
  const finding = {
    id: 'G-06:table_1:leg_fl:leg_fr',
    rule_id: 'G-06',
    layer: 2,
    severity: 'error',
    object_id: 'table_1',
    part_id: 'leg_fl',
    other_part_id: 'leg_fr',
    measured: 12.5,
    allowed: 1,
    unit: 'mm3',
    basis: 'geometric',
    source: null,
    message: 'leg_fl and leg_fr overlap by 12.5 mm³',
  };

  it('PartFinding takes plan rule ids and the compiler ids; refuses a layer 4 and a free field', () => {
    expect(PartFinding.parse(finding)).toEqual(finding);
    expect(PartFinding.safeParse({ ...finding, rule_id: 'PL-FURN-01' }).success).toBe(true);
    expect(PartFinding.safeParse({ ...finding, layer: 4 }).success).toBe(false);
    expect(PartFinding.safeParse({ ...finding, measured: Infinity }).success).toBe(false);
    expect(PartFinding.safeParse({ ...finding, mesh: [] }).success).toBe(false);
  });

  it('AHS-P03.3: PartInspectionView carries the fixed label and plain words; PartsView needs checks', () => {
    const view = {
      object_id: 'table_1',
      summary: 'needs_attention',
      summary_text: '1 thing to look at.',
      label: PART_PREVIEW_LABEL,
      checks_version: 'part-checks-1',
      measured_from: 'preview',
      layers: [1, 2, 3],
      parts: [
        {
          part_id: 'leg_fl',
          name: 'Leg front left',
          role: 'leg',
          size_mm: [50, 50, 720],
          volume_mm3: 1_800_000,
          watertight: true,
          contacts: ['top'],
          intersections: [{ part_id: 'leg_fr', volume_mm3: 850_000, joint: false }],
        },
      ],
      findings: [
        {
          ...finding,
          status: 'important_issue',
          sentence: 'Leg front left and Leg front right overlap by 850 cm³.',
          rule_line: 'Rule G-06. Measured from the 3D preview, against a proposed limit of 1 mm³.',
        },
      ].map(({ object_id: _o, source: _s, message: _m, ...f }) => f),
    };
    expect(PartInspectionView.parse(view)).toEqual(view);
    expect(PartInspectionView.safeParse({ ...view, label: 'Ready to build' }).success).toBe(false);
    expect(PartInspectionView.safeParse({ ...view, summary: 'safe' }).success).toBe(false);
    expect(
      PartInspectionView.safeParse({
        ...view,
        parts: [{ ...view.parts[0]!, size_mm: [50.5, 50, 720] }],
      }).success,
    ).toBe(false);
    const parts = {
      plan_id: '0b7c8f0e-6a55-4d39-9d4b-0f3a8d2a0c11',
      version: 1,
      pieces: [] as unknown[],
    };
    expect(PartsView.parse(parts)).toEqual(parts);
  });

  it('PartCheckReport, PartChecksRequest and the old stored proposal answers', () => {
    const report = {
      status: 'fail',
      checks_version: 'part-checks-1',
      pieces: [{ object_id: 'table_1', status: 'fail', layers: [1, 2, 3] }],
      findings: [finding],
    };
    expect(PartCheckReport.parse(report)).toEqual(report);
    expect(PartChecksRequest.safeParse({ version: 2, object_ids: [] }).success).toBe(false);
    expect(PartChecksRequest.safeParse({ version: 2, object_ids: ['table_1'] }).success).toBe(true);
    // A question written before AHS-P02.8 (no findings, no repairs) still parses.
    const old = {
      kind: 'question',
      run_id: '3f8e8a4e-2b1c-4d8e-9a57-0f6c2d1b7e10',
      reason: 'validation_failed',
      question: 'That would not work.',
      rule: 'PS-03',
    };
    expect(PartProposalResult.parse(old)).toEqual(old);
    expect(
      PartProposalResult.safeParse({
        ...old,
        reason: 'checks_failed',
        findings: [finding],
        repairs: 3,
      }).success,
    ).toBe(false);
    expect(
      PartProposalResult.safeParse({
        ...old,
        reason: 'checks_failed',
        findings: [finding],
        repairs: 2,
      }).success,
    ).toBe(true);
  });

  it('PART_CHECK_METHODS: four draft methods on 42/05 layers 2 and 3', () => {
    expect(PART_CHECK_METHOD_IDS).toEqual([
      'part.spec_rules',
      'part.inspection',
      'part.room_clearance',
      'plan.validate',
    ]);
    expect(Object.values(PART_CHECK_METHODS).map((m) => m.layer)).toEqual([3, 2, 3, 3]);
  });

  it('ai.limits gains an optional repairs count of 0 to 2', () => {
    const base = { count: 60, period_days: 7, warn_at: 50 };
    expect(AiLimitsSetting.parse({ part_model: base }).part_model).not.toHaveProperty('repairs');
    expect(AiLimitsSetting.parse({ part_model: { ...base, repairs: 0 } }).part_model?.repairs).toBe(
      0,
    );
    expect(AiLimitsSetting.safeParse({ part_model: { ...base, repairs: 3 } }).success).toBe(false);
  });
});
