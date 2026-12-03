import type {
  PanelDesignView,
  PanelPiece,
  PanelScheduleRow,
  PanelsView,
  PlanFinding,
  PlanPanelDesign,
  PlanScene,
} from '@tatva/contracts';
import { dxfDocument } from '../dxf/writer';
import type { Point } from '../geometry';
import { analysePlan, type PlanAnalysis } from '../plan/analyse';
import { roomAt } from '../plan/furniture/clearance';
import { levelWallHeight } from '../plan/model';
import { roomClearHeight } from '../plan/surfaces';

/**
 * Scenario 2 W3.05: wall panel designs (fluted, slatted, shaker, wainscot, stone-look, PU or WPC,
 * acoustic, metal or glass) on one face of one wall. Pure: the browser and the server compute the
 * same pieces from the scene. A region is cut into columns of `module_mm` at `module + spacing`
 * pitch; a narrower strip left at the region end is reported. Openings on the wall are cut out with
 * `margin_mm` round them (a column across an opening keeps only its parts below and above it).
 * The DXF profile is geometry only (layout outline and section), in mm: no toolpaths (D-RM-06).
 */

export const PANEL_FAMILY_LABEL: Record<PlanPanelDesign['family'], string> = {
  fluted: 'Fluted',
  slatted: 'Slatted',
  shaker: 'Shaker',
  wainscot: 'Wainscot',
  stone_look: 'Stone-look',
  pu_wpc: 'PU or WPC',
  acoustic: 'Acoustic',
  metal_glass: 'Metal or glass',
};

const FIXING_NOTE: Record<PlanPanelDesign['fixing'], string> = {
  adhesive: 'Fixed with adhesive to a flat, dry wall',
  batten: 'Fixed to timber or aluminium battens',
  clip: 'Fixed with concealed clips on a frame',
  screw: 'Screwed to battens, heads covered',
};

/** The openings of the design's wall as spans along the region and heights (mm). */
function openingsOn(d: PlanPanelDesign, an: PlanAnalysis) {
  return an.openings
    .filter((o) => o.opening.wall_id === d.wall_id)
    .map((o) => {
      const op = o.opening;
      const sill = op.kind === 'window' ? op.sill_mm : 0;
      return {
        id: op.id,
        x0: op.offset_mm - op.width_mm / 2 - d.start_mm - d.margin_mm,
        x1: op.offset_mm + op.width_mm / 2 - d.start_mm + d.margin_mm,
        z0: Math.max(0, sill - d.margin_mm),
        z1: sill + op.height_mm + d.margin_mm,
      };
    });
}

/** The pieces of one design (integer mm), with the area cut out for openings. */
export function panelPieces(
  d: PlanPanelDesign,
  an: PlanAnalysis | null,
): { pieces: PanelPiece[]; cut_out_mm2: number } {
  const holes = an ? openingsOn(d, an) : [];
  const pieces: PanelPiece[] = [];
  let cut = 0;
  const pitch = d.module_mm + d.spacing_mm;
  for (let x = 0; x < d.length_mm; x += pitch) {
    const w = Math.min(d.module_mm, d.length_mm - x);
    if (w <= 0) break;
    const leftover = w < d.module_mm;
    let spans: [number, number][] = [[d.bottom_mm, d.bottom_mm + d.height_mm]];
    for (const h of holes) {
      if (Math.min(x + w, h.x1) - Math.max(x, h.x0) <= 0) continue;
      spans = spans.flatMap(([a, b]) => {
        if (h.z1 <= a || h.z0 >= b) return [[a, b] as [number, number]];
        cut += w * (Math.min(b, h.z1) - Math.max(a, h.z0));
        const out: [number, number][] = [];
        if (h.z0 > a) out.push([a, h.z0]);
        if (h.z1 < b) out.push([h.z1, b]);
        return out;
      });
    }
    for (const [a, b] of spans)
      if (b - a > 0)
        pieces.push({
          x_mm: Math.round(x),
          z_mm: Math.round(a),
          width_mm: Math.round(w),
          height_mm: Math.round(b - a),
          leftover,
        });
  }
  return { pieces, cut_out_mm2: cut };
}

const mm = (n: number) => `${Math.round(n).toLocaleString('en-IN')} mm`;

/** Save-time problems (PANELS_INVALID): a region past its wall, above the floor height, or overlapping. */
export function panelProblems(scene: PlanScene, designs: readonly PlanPanelDesign[]): string[] {
  const out: string[] = [];
  const analyses = new Map<string, PlanAnalysis>();
  const levels = new Set(scene.levels.map((l) => l.id));
  for (const d of designs) {
    if (!levels.has(d.level_id)) {
      out.push(`Panel design ${d.id} is on a missing floor.`);
      continue;
    }
    let an = analyses.get(d.level_id);
    if (!an) {
      an = analysePlan(scene, d.level_id);
      analyses.set(d.level_id, an);
    }
    const wall = an.walls.get(d.wall_id);
    if (wall && d.start_mm + d.length_mm > wall.length_mm + 1)
      out.push(
        `Panel design ${d.id} goes ${mm(d.start_mm + d.length_mm - wall.length_mm)} past the end of its wall.`,
      );
    const top = levelWallHeight(scene, d.level_id).value_mm;
    if (d.bottom_mm + d.height_mm > top)
      out.push(
        `Panel design ${d.id} goes ${mm(d.bottom_mm + d.height_mm - top)} above the floor height.`,
      );
  }
  for (let i = 0; i < designs.length; i++)
    for (let j = i + 1; j < designs.length; j++) {
      const a = designs[i]!;
      const b = designs[j]!;
      if (a.wall_id !== b.wall_id || a.side !== b.side) continue;
      const along =
        Math.min(a.start_mm + a.length_mm, b.start_mm + b.length_mm) -
        Math.max(a.start_mm, b.start_mm);
      const up =
        Math.min(a.bottom_mm + a.height_mm, b.bottom_mm + b.height_mm) -
        Math.max(a.bottom_mm, b.bottom_mm);
      if (along > 0 && up > 0)
        out.push(`Panel designs ${a.id} and ${b.id} overlap on the same wall.`);
    }
  return out;
}

/** The room the panelled face looks into (a point just in front of the region's middle). */
function roomOf(d: PlanPanelDesign, an: PlanAnalysis) {
  const wall = an.walls.get(d.wall_id);
  if (!wall) return null;
  const n =
    d.side === 'left' ? { x: -wall.dir.y, y: wall.dir.x } : { x: wall.dir.y, y: -wall.dir.x };
  const t = d.start_mm + d.length_mm / 2;
  const off = wall.wall.thickness_mm / 2 + 100;
  const p: Point = {
    x: wall.a.x + wall.dir.x * t + n.x * off,
    y: wall.a.y + wall.dir.y * t + n.y * off,
  };
  return roomAt(an, p)?.room ?? null;
}

/** Everything a panels read shows. */
export function panelsView(planId: string, version: number, scene: PlanScene): PanelsView {
  const designs = scene.panel_designs ?? [];
  const findings: PlanFinding[] = [];
  const levelIds = new Set(scene.levels.map((l) => l.id));
  const analyses = new Map<string, PlanAnalysis>();
  const views: PanelDesignView[] = designs.map((d) => {
    let an: PlanAnalysis | null = null;
    if (levelIds.has(d.level_id)) {
      an = analyses.get(d.level_id) ?? analysePlan(scene, d.level_id);
      analyses.set(d.level_id, an);
    }
    const orphan = !an || !an.walls.has(d.wall_id);
    if (orphan)
      findings.push({
        rule_id: 'PNL-01',
        severity: 'error',
        basis: 'geometric',
        message: `The ${PANEL_FAMILY_LABEL[d.family].toLowerCase()} panel design has lost its wall. Attach it to a wall again or remove it.`,
        element_ids: [d.id],
        source: null,
      });
    const { pieces, cut_out_mm2 } = panelPieces(d, orphan ? null : an);
    const strip = pieces.find((p) => p.leftover);
    if (strip)
      findings.push({
        rule_id: 'PNL-04',
        severity: 'info',
        basis: 'geometric',
        message: `A ${mm(strip.width_mm)} strip is left at the end of the region; widen the region, change the module or trim it on site.`,
        element_ids: [d.id],
        source: null,
      });
    const room = an && !orphan ? roomOf(d, an) : null;
    if (room) {
      const clear = roomClearHeight(scene, room).value_mm;
      if (d.bottom_mm + d.height_mm > clear)
        findings.push({
          rule_id: 'PNL-05',
          severity: 'error',
          basis: 'geometric',
          message: `The panels reach ${mm(d.bottom_mm + d.height_mm)}, above the ${mm(clear)} ceiling of the room.`,
          element_ids: [d.id],
          source: null,
        });
    }
    for (const p of panelProblems(scene, designs).filter((x) => x.includes(` ${d.id} `)))
      findings.push({
        rule_id: p.includes('overlap') ? 'PNL-03' : 'PNL-02',
        severity: 'error',
        basis: 'geometric',
        message: p,
        element_ids: [d.id],
        source: null,
      });
    const area = pieces.reduce((s, p) => s + p.width_mm * p.height_mm, 0);
    return {
      design: d,
      state: 'checked',
      orphan,
      room_id: room?.id ?? null,
      pieces,
      area_m2: Math.round(area / 1e3) / 1e3,
      cut_out_m2: Math.round(cut_out_mm2 / 1e3) / 1e3,
    };
  });
  const blocked = new Set(
    findings.filter((f) => f.severity === 'error').flatMap((f) => f.element_ids),
  );
  for (const v of views) if (blocked.has(v.design.id)) v.state = 'draft';
  return {
    plan_id: planId,
    version,
    designs: views,
    findings,
    schedule: views.flatMap((v) => panelSchedule(v)),
  };
}

/** The schedule rows of one design: pieces grouped by size. */
export function panelSchedule(v: PanelDesignView): PanelScheduleRow[] {
  const by = new Map<string, PanelScheduleRow>();
  for (const p of v.pieces) {
    const key = `${p.width_mm}x${p.height_mm}`;
    const row = by.get(key) ?? {
      design_id: v.design.id,
      family: v.design.family,
      width_mm: p.width_mm,
      height_mm: p.height_mm,
      depth_mm: v.design.depth_mm,
      count: 0,
      area_m2: 0,
      finish: v.design.finish,
      fixing: FIXING_NOTE[v.design.fixing],
    };
    row.count += 1;
    row.area_m2 = Math.round((row.count * p.width_mm * p.height_mm) / 1e3) / 1e3;
    by.set(key, row);
  }
  return [...by.values()].sort((a, b) => b.height_mm - a.height_mm || b.width_mm - a.width_mm);
}

/**
 * The DXF profile of one design (R2000, mm): the layout outline in elevation (x along the wall
 * from the region start, y up from the floor) on PANEL-LAYOUT, and the section of three modules
 * with their joints under it on PANEL-SECTION. Lines and closed polylines only.
 */
export function panelDxf(v: PanelDesignView): string {
  const d = v.design;
  const pitch = d.module_mm + d.spacing_mm;
  const sectionY = d.bottom_mm - 300 - d.depth_mm;
  const rect = (x: number, y: number, w: number, h: number): Point[] => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  return dxfDocument({
    extents: {
      min: { x: 0, y: Math.min(0, sectionY) },
      max: { x: d.length_mm, y: d.bottom_mm + d.height_mm },
    },
    layers: [
      { name: 'PANEL-LAYOUT', color: 7 },
      { name: 'PANEL-SECTION', color: 3 },
    ],
    entities: (w) => {
      for (const p of v.pieces)
        w.polygon('PANEL-LAYOUT', rect(p.x_mm, p.z_mm, p.width_mm, p.height_mm));
      for (let i = 0; i < 3; i++)
        w.polygon('PANEL-SECTION', rect(i * pitch, sectionY, d.module_mm, d.depth_mm));
    },
  });
}
