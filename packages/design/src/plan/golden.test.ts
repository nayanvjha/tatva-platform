import type { PlanBrief, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  analysePlan,
  applyPlanCommand,
  applyPlanCommands,
  createBlankPlan,
  DEFAULT_BRIEF,
  downgradePlan,
  generatePlans,
  normalisePlanProvenance,
  outerExtents,
  planDxf,
  planQuantities,
  planSvg,
  statusLadder,
  storedDimensionLines,
  tracedSource,
  validatePlan,
  wallBoxes,
} from './index';

/**
 * Golden outputs (DS-006 sub-task 1). Written with the `plan-1` engine before the model changed,
 * and kept as the proof that later model versions change nothing for single-level plans: every
 * derived output (room areas, findings, ladder, quantities, SVG, DXF, 3D boxes) must stay
 * byte-for-byte equal. The scene itself is compared in its `plan-1` form.
 */

/** JSON with sorted keys, so the snapshot does not depend on property order. */
function stable(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .map((k) => [k, sort((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return `${JSON.stringify(sort(value), null, 1)}\n`;
}

/** The scene as stored in the snapshot (plan-1 form): since DS-006 the engine makes plan-2, and
 * `downgradePlan` must give back exactly the plan-1 the old engine made. */
function asPlan1(scene: PlanScene): unknown {
  const v1 = downgradePlan(scene);
  if (!v1) throw new Error('A single-level fixture must downgrade to plan-1');
  return v1;
}

function outputs(scene: PlanScene, version: number | null) {
  const an = analysePlan(scene);
  const findings = validatePlan(scene, an);
  return {
    scene: asPlan1(scene),
    areas: an.rooms.map((r) => ({
      id: r.room.id,
      face: r.face,
      area_mm2: r.area_mm2,
      net_area_mm2: r.net_area_mm2,
      perimeter_mm: r.perimeter_mm,
      least_width_mm: r.least_width_mm,
      rectangle: r.rectangle,
    })),
    findings,
    ladder: statusLadder(scene, findings, version),
    quantities: planQuantities(scene, an),
    wall_boxes: wallBoxes(scene, an),
    svg: planSvg(scene, { title: true, status: 'Rule checked' }),
    dxf: planDxf(scene),
  };
}

const box = () =>
  applyPlanCommand(createBlankPlan('Test'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });

const BRIEFS: PlanBrief[] = [
  { ...DEFAULT_BRIEF, bedrooms: 1, bathrooms: 1, plot_width_mm: 7_500, plot_depth_mm: 10_000 },
  {
    ...DEFAULT_BRIEF,
    bedrooms: 2,
    bathrooms: 2,
    plot_width_mm: 9_000,
    plot_depth_mm: 12_000,
    extras: ['pooja'],
  },
  {
    ...DEFAULT_BRIEF,
    bedrooms: 3,
    bathrooms: 3,
    plot_width_mm: 9_150,
    plot_depth_mm: 12_200,
    extras: ['pooja', 'utility', 'balcony'],
    kitchen: 'open',
  },
  {
    ...DEFAULT_BRIEF,
    bedrooms: 4,
    bathrooms: 4,
    plot_width_mm: 12_000,
    plot_depth_mm: 15_000,
    extras: ['study', 'store'],
  },
];

function underlayPlan(): PlanScene {
  let p = applyPlanCommand(createBlankPlan('Traced'), {
    type: 'set_underlay',
    underlay: {
      file_name: 'plan.png',
      width_px: 1_000,
      height_px: 800,
      mm_per_px: 10,
      calibrated: false,
      opacity: 0.5,
    },
  });
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
    source: tracedSource(p),
  });
  p = applyPlanCommand(p, {
    type: 'add_wall',
    a: { x: 0, y: 5_000 },
    b: { x: 4_000, y: 5_000 },
    source: 'extracted',
    confidence: 0.7,
  });
  return applyPlanCommand(p, { type: 'calibrate_underlay', factor: 2 });
}

function siteVerifiedPlan(): PlanScene {
  const p = box();
  const claimed: PlanScene = {
    ...p,
    walls: p.walls.map((w) => ({ ...w, length: { ...w.length, source: 'site_verified' } })),
    reviews: [
      {
        step: 'professionally_reviewed',
        by_user_id: null,
        by_name: 'A. Architect',
        at: '2026-11-07T10:00:00.000Z',
        version: 1,
        note: null,
      },
      {
        step: 'site_verified',
        by_user_id: null,
        by_name: 'S. Surveyor',
        at: '2026-11-07T11:00:00.000Z',
        version: 1,
        note: 'Measured with a laser',
      },
    ],
  };
  return normalisePlanProvenance(claimed, 1);
}

function fixtures(): { name: string; scene: PlanScene; version: number | null }[] {
  const out: { name: string; scene: PlanScene; version: number | null }[] = [
    { name: 'blank', scene: createBlankPlan('Blank'), version: null },
    { name: 'one-room', scene: box(), version: null },
    {
      name: 't-split',
      scene: applyPlanCommand(box(), {
        type: 'add_wall',
        a: { x: 2_000, y: 0 },
        b: { x: 2_000, y: 3_000 },
      }),
      version: null,
    },
    {
      name: 'open-room',
      scene: (() => {
        const p = box();
        return applyPlanCommand(p, { type: 'remove_wall', id: p.walls[0]!.id });
      })(),
      version: null,
    },
  ];
  for (const brief of BRIEFS) {
    const res = generatePlans(brief);
    if (!res.ok) throw new Error(`no plan for ${brief.bedrooms}BHK`);
    for (const v of res.variants)
      out.push({ name: `gen-${brief.bedrooms}bhk-${v.key}`, scene: v.scene, version: null });
  }
  out.push({ name: 'underlay-calibrated', scene: underlayPlan(), version: null });
  const vastu = generatePlans({ ...DEFAULT_BRIEF, vastu: true, facing: 'east', extras: ['pooja'] });
  if (!vastu.ok) throw new Error('no Vastu plan');
  out.push({
    name: 'plot-east-vastu',
    scene: applyPlanCommands(vastu.variants[0]!.scene, [{ type: 'set_name', name: 'East plot' }]),
    version: null,
  });
  out.push({ name: 'site-verified-v1', scene: siteVerifiedPlan(), version: 1 });
  return out;
}

describe('golden plan outputs (DS-006)', () => {
  for (const f of fixtures()) {
    it(`${f.name} is unchanged`, async () => {
      await expect(stable(outputs(f.scene, f.version))).toMatchFileSnapshot(
        `./__golden__/${f.name}.json`,
      );
    });
  }
});

/** W1.04: on the shared fixtures the SVG overall equals the outer faces, and stored dimension
 * lines appear on the SVG with the same numbers the DXF prints. */
describe('W1.04 dimensions on the golden fixtures', () => {
  const pick = fixtures().filter((f) => ['one-room', 'open-room', 'gen-2bhk-A'].includes(f.name));
  for (const f of pick) {
    it(`${f.name}: outer-face overall and both stored dimensions on SVG and DXF (AC-01, AC-02)`, () => {
      const level = f.scene.levels[0]!.id;
      const ext = outerExtents(f.scene, level)!;
      const ns = [...f.scene.nodes]
        .filter((n) => n.level_id === level)
        .sort((a, b) => a.x_mm - b.x_mm || a.y_mm - b.y_mm);
      const [first, last] = [ns[0]!, ns[ns.length - 1]!];
      const mid = ns[Math.floor(ns.length / 2)]!;
      const scene = applyPlanCommands(f.scene, [
        {
          type: 'add_dimension',
          a: { type: 'node', node_id: first.id },
          b: { type: 'node', node_id: last.id },
          offset_mm: 900,
          kind: 'horizontal',
        },
        {
          type: 'add_dimension',
          a: { type: 'node', node_id: first.id },
          b: { type: 'point', x_mm: mid.x_mm, y_mm: mid.y_mm + 2_450 },
          offset_mm: -600,
        },
      ]);
      const an = analysePlan(scene);
      const lines = storedDimensionLines(scene, scene, an, level);
      expect(lines).toHaveLength(2);
      const svg = planSvg(scene, { title: true });
      const dxf = planDxf(scene);
      const svgOverall = [...svg.matchAll(/class="dim-overall"[^>]*>([\d,]+) mm/g)].map((m) =>
        Number(m[1]!.replace(/,/g, '')),
      );
      expect(svgOverall).toEqual([ext.width_mm, ext.depth_mm]);
      const svgStored = [...svg.matchAll(/class="dim-stored"[^>]*>([\d,]+) mm( est\.)?</g)].map(
        (m) => `${m[1]!.replace(/,/g, '')}${m[2] ?? ''}`,
      );
      const want = lines.map((l) => `${l.shown_mm}${l.estimated ? ' est.' : ''}`);
      expect(svgStored).toEqual(want);
      for (const t of want) expect(dxf).toContain(`\n${t}\n`);
    });
  }
});
