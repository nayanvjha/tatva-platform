import { describe, expect, it } from 'vitest';
import {
  type InspectionReport,
  PART_PREVIEW_LABEL,
  type PartCheckReport,
  PartInspectionView,
  type PartSpec,
  type PartSpecPart,
} from '@tatva/contracts';
import { PART_SPEC_RULE_WORDS, PART_SPEC_WARNING_WORDS } from '../checks-view';
import { pieceVolume } from '../display-units';
import { brokenAssemblies, inspectionFor, storageSpec } from './__fixtures__/broken-assemblies';
import { planWithTable } from './__fixtures__/plan-with-table';
import { expectedBoxes, inspectionFindings, PART_CHECKS_VERSION, specRuleFindings } from './checks';
import { applyPartCommand, buildPartSpec } from './commands';
import {
  inspectionView,
  partPlainName,
  partSummaryText,
  pieceInspectionViews,
} from './inspection-view';

/**
 * AHS-P03.3 acceptance 1 and the benchmark tests: AHS-P02.8's broken assemblies show their
 * findings in plain words (a snapshot of the view, not the DOM), the three-drawer storage shows no
 * false "does not touch" finding, the words never claim strength or safety, and a 120-part view is
 * fast.
 */

/**
 * A layer 1 and 2 report built from the AHS-P02.8 functions alone (the spec rules and the full
 * preview rules), so the G-06 to G-08 words stay covered. Since AHS-P04.6, `partChecks` also adds
 * AS-01 to AS-08 and leaves out a G-06 to G-08 that AS already reported; that path and its words
 * are tested in `assembly-checks.test.ts`.
 */
function reportFor(spec: PartSpec, inspection: InspectionReport | null): PartCheckReport {
  const findings = [
    ...specRuleFindings('piece_1', spec),
    ...(inspection ? inspectionFindings('piece_1', spec, inspection) : []),
  ];
  const status = findings.some((f) => f.severity === 'error')
    ? 'fail'
    : inspection
      ? 'pass'
      : 'incomplete';
  return {
    status,
    checks_version: PART_CHECKS_VERSION,
    pieces: [{ object_id: 'piece_1', status, layers: inspection ? [1, 2] : [1] }],
    findings,
  };
}

const viewOf = (spec: PartSpec, inspection: InspectionReport | null) =>
  inspectionView(reportFor(spec, inspection), inspection, spec, 'piece_1');

/** What a person reads, for the snapshot. */
const words = (v: PartInspectionView) => ({
  summary: v.summary,
  summary_text: v.summary_text,
  findings: v.findings.map((f) => `${f.status} | ${f.sentence} | ${f.rule_line}`),
});

describe('inspectionView on the AHS-P02.8 broken assemblies', () => {
  for (const b of brokenAssemblies())
    it(`${b.name}: shows its ${b.rule} finding in plain words`, () => {
      const v = viewOf(b.spec, b.inspection);
      expect(PartInspectionView.parse(v)).toEqual(v);
      expect(v.summary).toBe('needs_attention');
      expect(v.label).toBe(PART_PREVIEW_LABEL);
      expect(v.measured_from).toBe('preview');
      const f = v.findings.find(
        (x) => x.rule_id === b.rule && (x.part_id === b.part || x.other_part_id === b.part),
      );
      expect(f).toBeDefined();
      expect(f!.sentence).toContain(partPlainName(b.part));
      expect(words(v)).toMatchSnapshot();
    });

  it('lists the overlapping legs in both rows, not as a declared joint', () => {
    const legs = brokenAssemblies()[0]!;
    const v = viewOf(legs.spec, legs.inspection);
    const fl = v.parts.find((p) => p.part_id === 'leg_fl')!;
    expect(fl.intersections).toContainEqual(
      expect.objectContaining({ part_id: 'leg_fr', joint: false }),
    );
    expect(v.parts.find((p) => p.part_id === 'leg_fr')!.intersections).toContainEqual(
      expect.objectContaining({ part_id: 'leg_fl' }),
    );
    const g06 = v.findings.find((x) => x.rule_id === 'G-06')!;
    expect(g06.sentence).toBe(
      `Leg front left and Leg front right overlap by ${pieceVolume(g06.measured!)}.`,
    );
    expect(g06.status).toBe('important_issue');
  });
});

describe('a clean piece', () => {
  it('a shelf span review warning needs attention and says so without a strength claim', () => {
    const v = viewOf(storageSpec(), null);
    expect(v.summary).toBe('needs_attention');
    expect(v.findings[0]).toMatchObject({
      rule_id: 'PS-03',
      status: 'needs_attention',
      sentence: 'A size of this piece is past a figure Tatva asks a professional to review.',
    });
  });

  it('fixture d (three drawers) passes with no false "does not touch" finding', () => {
    const spec = buildPartSpec('storage', {
      overall_width: 600,
      overall_depth: 450,
      overall_height: 1200,
      drawers: 3,
    }).spec;
    expect(spec.parts.filter((p) => p.role === 'drawer_box')).toHaveLength(3);
    const v = viewOf(spec, inspectionFor(spec));
    expect(v.findings.filter((f) => f.rule_id === 'G-08')).toEqual([]);
    expect(v.findings.filter((f) => f.severity !== 'info')).toEqual([]);
    expect(v.summary).toBe('pass');
    expect(v.summary_text).toBe('No problems found in the shape checks of this piece.');
    // Every part is measured from the preview and closed.
    expect(v.parts).toHaveLength(spec.parts.length);
    for (const p of v.parts) {
      expect(p.watertight).toBe(true);
      expect(p.volume_mm3).toBeGreaterThan(0);
    }
    // Only parts that hang on fittings the spec does not model (fronts, handles) may touch nothing.
    const hung = new Set(['front', 'door', 'drawer_box', 'handle', 'hinge', 'slide', 'dowel']);
    expect(v.parts.filter((p) => p.contacts.length === 0 && !hung.has(p.role))).toEqual([]);
  });

  it('without a preview it reads the spec boxes and says the parts were not measured', () => {
    const spec = buildPartSpec('table', {
      overall_width: 1200,
      overall_depth: 600,
      table_height: 750,
    }).spec;
    const v = viewOf(spec, null);
    expect(v.summary).toBe('could_not_check');
    expect(v.measured_from).toBe('spec');
    expect(v.summary_text).toContain('has not been built yet');
    expect(v.parts.every((p) => p.watertight === null)).toBe(true);
    // Sizes are the spec boxes the compiler promises, in whole millimetres.
    const boxes = expectedBoxes(spec);
    for (const p of v.parts) {
      const [lo, hi] = boxes.get(p.part_id)!;
      expect(p.size_mm).toEqual([0, 1, 2].map((i) => Math.round(hi[i]! - lo[i]!)));
    }
    expect(v.parts.find((p) => p.role === 'top')!.size_mm).toEqual([1200, 600, expect.any(Number)]);
  });
});

describe('pieceInspectionViews on a plan', () => {
  const scene = applyPartCommand(planWithTable(), {
    type: 'set_part_spec',
    furniture_id: 'table_1',
    family: 'table',
    params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
  });
  const spec = scene.furniture[0]!.part_spec!;

  it('could not check without a preview, pass with a clean one, attention with a broken one', () => {
    const none = pieceInspectionViews(scene, ['table_1']).get('table_1')!;
    expect(none.summary).toBe('could_not_check');
    expect(none.layers).toEqual([1, 3]);
    const ok = pieceInspectionViews(scene, ['table_1'], { table_1: inspectionFor(spec) }).get(
      'table_1',
    )!;
    expect(ok.summary).toBe('pass');
    expect(ok.layers).toEqual([1, 2, 3]);
    const broken = inspectionFor(spec);
    broken.parts = broken.parts.map((p) => (p.part_id === 'top' ? { ...p, faces: 50_000 } : p));
    const bad = pieceInspectionViews(scene, ['table_1'], { table_1: broken }).get('table_1')!;
    expect(bad.summary).toBe('needs_attention');
    expect(bad.findings[0]).toMatchObject({
      rule_id: 'G-09',
      status: 'important_issue',
      sentence: 'Top has 50,000 faces in the 3D preview, more than the limit.',
      rule_line: 'Rule G-09. Measured from the 3D preview, against a proposed limit of 20,000.',
    });
  });

  it('skips a piece with no spec and an unknown id, and never copies a plan label', () => {
    const plain = planWithTable();
    expect(pieceInspectionViews(plain, ['table_1', 'nope']).size).toBe(0);
    const labelled = {
      ...scene,
      furniture: scene.furniture.map((f) => ({
        ...f,
        item: { ...f.item, label: 'Grandma secret table' },
        size: { ...f.size, width_mm: 1_100 },
      })),
    };
    const v = pieceInspectionViews(labelled, ['table_1']).get('table_1')!;
    expect(v.findings.some((f) => f.rule_id === 'PART-PLAN-01')).toBe(true);
    expect(JSON.stringify(v)).not.toContain('Grandma');
  });
});

describe('words', () => {
  const sentences = () => {
    const out = [
      PART_PREVIEW_LABEL,
      ...Object.values(PART_SPEC_RULE_WORDS),
      ...Object.values(PART_SPEC_WARNING_WORDS),
      partSummaryText('pass', 0),
      partSummaryText('could_not_check', 0),
      partSummaryText('needs_attention', 1),
      partSummaryText('needs_attention', 3),
    ];
    for (const b of brokenAssemblies()) {
      const v = viewOf(b.spec, b.inspection);
      out.push(v.summary_text, ...v.findings.flatMap((f) => [f.sentence, f.rule_line]));
    }
    return out;
  };

  it('never says safe, strong, stable or buildable, never a bare AI, never an em dash', () => {
    for (const s of sentences()) {
      expect(s).not.toMatch(/\b(?:safe|safely|strong|strength|stable|stability|buildable)\b/i);
      expect(s).not.toMatch(/(?<!Tatva )\bAI\b/);
      expect(s).not.toContain('—');
      expect(s).not.toMatch(/non-manifold|analytic|bbox|executor|spec\b/i);
    }
  });

  it('names parts in plain words from the id only', () => {
    expect(partPlainName('leg_fl')).toBe('Leg front left');
    expect(partPlainName('drawer_1_box')).toBe('Drawer 1 box');
    expect(partPlainName('shelf_1')).toBe('Shelf 1');
  });

  it('shows volumes in litres or cubic centimetres', () => {
    expect(pieceVolume(12_400_000)).toBe('12.4 litres');
    expect(pieceVolume(250_000)).toBe('250 cm³');
    expect(pieceVolume(1)).toBe('under 1 cm³');
    expect(pieceVolume(0)).toBe('0 cm³');
  });
});

describe('performance', () => {
  it('builds the view of a 120-part piece in a few milliseconds (5 ms estimate)', () => {
    const base = storageSpec();
    const board = base.parts.find(
      (p) => p.ops.length === 1 && p.ops[0]!.op === 'box' && !p.parent,
    )!;
    const parts: PartSpecPart[] = Array.from({ length: 120 }, (_, i) => ({
      ...board,
      id: `board_${i}`,
      role: 'shelf',
      parent: undefined,
      frame: { ...board.frame, rot_z_deg: 0, at: [(i % 12) * 100, Math.floor(i / 12) * 100, 0] },
      ops: [{ op: 'box', size: [100, 100, 18] }],
    }));
    const spec: PartSpec = { ...base, family: 'storage', parts, envelope: [1200, 1000, 18] };
    const inspection = inspectionFor(spec);
    const report = reportFor(spec, inspection);
    inspectionView(report, inspection, spec, 'piece_1');
    const runs = Array.from({ length: 5 }, () => {
      const t0 = performance.now();
      const v = inspectionView(report, inspection, spec, 'piece_1');
      const ms = performance.now() - t0;
      expect(v.parts).toHaveLength(120);
      return ms;
    }).sort((a, b) => a - b);
    // The median; the limit is loose for shared CI machines, the estimate is 5 ms.
    expect(runs[2]!).toBeLessThan(25);
  });
});
