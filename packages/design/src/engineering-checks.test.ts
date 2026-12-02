import {
  ENGINEERING_INDICATOR_NOTE,
  ENGINEERING_NEEDS_ENGINEER,
  ENGINEERING_STATUS_LABELS,
  certificationClaims,
  deriveDesignStatus,
  type DesignScene,
  type MemberCheckItem,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { beamSsUdlDeflection } from './beam';
import {
  chairBaseIndicator,
  runEngineeringChecks,
  shelfSagIndicator,
  storageTipIndicator,
  summariseEngineeringChecks,
} from './engineering-checks';
import { createBlankScene, measurement } from './scene';
import { seatSpan } from './sizing';

const subject = {
  subject_kind: 'member_item' as const,
  subject_id: null,
  subject_ref: 'item-1',
  subject_label: 'Shelf',
  subject_version: null,
};

const T7: MemberCheckItem = {
  kind: 'shelf',
  label: 'Floating shelf',
  span_mm: 1_800,
  thickness_mm: 12,
  material: 'plywood_mr',
  load: 'books',
  mounting: 'floating',
};

describe('beam.ss.udl@1', () => {
  it('is the formula seatSpan used, so the bench figures do not move', () => {
    // 914 mm solid wood bench, two people: the sizing test's own 2.7 mm.
    expect(seatSpan(914, 400, 'solid_wood', 2).deflection_mm).toBeCloseTo(2.7, 1);
    const w = (2 * 1_000) / 914;
    const i = (400 * 25 ** 3) / 12;
    expect(
      beamSsUdlDeflection({ w_n_per_mm: w, span_mm: 814, e_mpa: 9_000, i_mm4: i }),
    ).toBeCloseTo(2.7, 1);
  });

  it('matches the doc 07 section 4.3 shelf table (900 mm, 18 mm MR plywood: 6.4 then 9.6 mm)', () => {
    const out = shelfSagIndicator(subject, {
      span: { value: 900, source: 'member' },
      thickness: { value: 18, source: 'member' },
      material: 'plywood_mr',
      mounting: 'both_ends',
    });
    expect(out.result.value).toBeCloseTo(9.6, 0);
    expect(out.result.limit).toBe(3);
    expect(out.status).toBe('fail');
    expect(out.needs_engineer).toBe(false);
  });
});

describe('T7 golden case: floating shelf, 1,800 mm span, 12 mm ply, books', () => {
  const [rec] = runEngineeringChecks({ room: null, specs: [], items: [T7] });

  it('the indicator fails and says it needs an engineer', () => {
    expect(rec!.method_id).toBe('beam.ss.udl');
    expect(rec!.method_version).toBe('1');
    expect(rec!.status).toBe('fail');
    expect(rec!.needs_engineer).toBe(true);
    expect(rec!.result.value!).toBeGreaterThan(rec!.result.limit! * 10);
    expect(rec!.result.limit).toBe(6);
    expect(rec!.result.note).toMatch(/engineer/);
  });

  it('every input carries a source and a method value names its document', () => {
    for (const i of rec!.inputs) {
      expect(i.source).not.toBeNull();
      if (i.source === 'method') expect(i.ref).toMatch(/TATVA-DOCS\/27 doc 07/);
    }
  });

  it('no word of it claims safety or certification', () => {
    const words = [
      rec!.result.note,
      ENGINEERING_STATUS_LABELS[rec!.status],
      ENGINEERING_NEEDS_ENGINEER,
      ENGINEERING_INDICATOR_NOTE,
    ].join(' ');
    expect(certificationClaims(words)).toEqual([]);
    expect(words).not.toMatch(/\bsafe\b|\bcertif(y|ied)\b(?! a design)|\bpasses\b/i);
  });
});

describe('incomplete inputs', () => {
  it('a missing input stops the figure and is listed', () => {
    const out = storageTipIndicator(subject, {
      height: { value: 2_100, source: 'member' },
      depth: { value: null, source: null },
    });
    expect(out.status).toBe('incomplete');
    expect(out.missing).toEqual(['Depth']);
    expect(out.result.value).toBeNull();
  });

  it('an estimate can show a problem but never a pass', () => {
    const tall = storageTipIndicator(subject, {
      height: { value: 2_100, source: 'estimate' },
      depth: { value: 600, source: 'estimate' },
    });
    expect(tall.status).toBe('fail');
    expect(tall.result.note).toMatch(/Anchor it to the wall/);
    const low = storageTipIndicator(subject, {
      height: { value: 900, source: 'estimate' },
      depth: { value: 600, source: 'proposal' },
    });
    expect(low.status).toBe('incomplete');
    expect(low.missing).toEqual(['Height', 'Depth']);
    const given = storageTipIndicator(subject, {
      height: { value: 900, source: 'member' },
      depth: { value: 600, source: 'member' },
    });
    expect(given.status).toBe('pass');
  });

  it('a chair overhanging its feet needs its mass; inside its feet it does not', () => {
    const seat = { value: 450, source: 'member' as const };
    const inside = chairBaseIndicator(subject, {
      seatWidth: seat,
      seatDepth: seat,
      baseWidth: { value: 480, source: 'member' },
      baseDepth: { value: 460, source: 'member' },
      massKg: { value: null, source: null },
    });
    expect(inside.status).toBe('pass');
    const over = chairBaseIndicator(subject, {
      seatWidth: seat,
      seatDepth: seat,
      baseWidth: { value: 300, source: 'member' },
      baseDepth: { value: 300, source: 'member' },
      massKg: { value: null, source: null },
    });
    expect(over.status).toBe('incomplete');
    expect(over.missing).toEqual(['Chair mass']);
    const light = chairBaseIndicator(subject, {
      seatWidth: seat,
      seatDepth: seat,
      baseWidth: { value: 300, source: 'member' },
      baseDepth: { value: 300, source: 'member' },
      massKg: { value: 4, source: 'member' },
    });
    // 1112 N x 75 mm against 4 kg x 9.81 x 150 mm: tips.
    expect(light.status).toBe('fail');
  });

  it('a furniture spec chair has no foot positions, so its base check is incomplete', () => {
    const out = runEngineeringChecks({
      room: null,
      specs: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          version: 1,
          title: 'Oak chair',
          category: 'chair',
          values: [
            { parameter: 'seat_height', value: 450, origin: 'specified' },
            { parameter: 'seat_depth', value: 430, origin: 'specified' },
            { parameter: 'seat_width', value: 450, origin: 'specified' },
          ],
        },
      ],
      items: [],
    });
    expect(out.map((o) => o.method_id)).toEqual(['rules.furniture', 'chair.base.overhang']);
    expect(out[0]!.status).toBe('incomplete');
    expect(out[0]!.missing.length).toBeGreaterThan(0);
    expect(out[1]!.status).toBe('incomplete');
    expect(out[1]!.missing).toContain('Base width (outside of the feet)');
  });
});

describe('room checks', () => {
  const scene: DesignScene = {
    ...createBlankScene({
      name: 'Living',
      roomType: 'living',
      width: measurement(4_000, 'typed_by_user'),
      depth: measurement(3_600, 'typed_by_user'),
      ceilingHeight: measurement(2_800, 'typed_by_user'),
    }),
  };
  scene.objects = [
    {
      id: 'concept-1',
      catalog_id: 'wardrobe',
      category: 'wardrobe',
      label: 'Wardrobe',
      x_mm: 1_000,
      y_mm: 300,
      rotation_deg: 0,
      width_mm: 1_200,
      depth_mm: 600,
      height_mm: 2_100,
      elevation_mm: 0,
      material_id: null,
      front_access: 'hinged_doors',
      floor_layer: false,
      locked: false,
      group_id: null,
    },
  ];

  it('records the rules and the tall storage; estimates never pass', () => {
    const out = runEngineeringChecks({
      room: {
        designProjectId: '00000000-0000-4000-8000-0000000000aa',
        version: 3,
        title: 'Living',
        scene,
      },
      specs: [],
      items: [],
    });
    expect(out[0]!.method_id).toBe('rules.scene');
    expect(out[0]!.layer).toBe(3);
    expect(out[0]!.subject_version).toBe(3);
    expect(out[0]!.status).not.toBe('pass');
    const tip = out.find((o) => o.method_id === 'storage.tip.ratio')!;
    expect(tip.subject_ref).toBe('concept-1');
    expect(tip.status).toBe('fail');
    expect(tip.inputs.find((i) => i.key === 'height_mm')!.source).toBe('estimate');
  });
});

describe('status cannot reach approved without a record', () => {
  it('indicators alone never lift a design, and a production status needs a scoped approval', () => {
    const out = runEngineeringChecks({ room: null, specs: [], items: [T7] });
    const summary = summariseEngineeringChecks(out);
    expect(summary).toEqual({ pass: 0, fail: 1, incomplete: 0, needs_engineer: 1 });
    const sizes = ['site_verified' as const];
    expect(deriveDesignStatus({ hasDesign: true, sizes, approvals: [] })).toBe(
      'dimensioned_design',
    );
    expect(
      deriveDesignStatus({
        hasDesign: true,
        sizes,
        approvals: [{ scope: 'aesthetic', decision: 'approved', approver_role: 'architect' }],
      }),
    ).toBe('professionally_reviewed');
    expect(
      deriveDesignStatus({
        hasDesign: true,
        sizes,
        approvals: [{ scope: 'structural', decision: 'approved', approver_role: 'engineer' }],
      }),
    ).toBe('approved_for_production');
  });
});
