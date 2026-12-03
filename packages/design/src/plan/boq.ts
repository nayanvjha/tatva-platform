import { type FurnitureKind, furnitureKind } from './furniture/kinds';
import {
  BOQ_CATEGORY_LABEL,
  BOQ_CAUTION_TEXT,
  BOQ_DISCLAIMER,
  BOQ_SCHEMA,
  type BoqCategory,
  type BoqLine,
  type BoqRoom,
  type BoqSourceCounts,
  type BoqUnitPreference,
  type MeasurementState,
  type PlanBoq,
  type PlanFurniture,
  type PlanOpening,
  type PlanScene,
  type PlanSource,
  PLAN_PRECISION_SENTENCE,
  type QuotationUnit,
  QUOTATION_UNIT_LABEL,
} from '@tatva/contracts';
import { writeXlsx, type XlsxCell } from '../export/xlsx';
import type { Point } from '../geometry';
import { MM_PER_FOOT, MM_PER_INCH } from '../units';
import { weakestState } from '../validate';
import {
  analysePlan,
  type OpeningGeom,
  type PlanAnalysis,
  type PlanFace,
  pointInFace,
  type RoomGeom,
} from './analyse';
import { builtUpArea, RERA_CARPET_FORMULA, reraCarpetArea } from './areas';
import { BUILT_UP_DEFINITION, RERA_CARPET_CITATION, VENTILATOR } from './india';
import { levelsByElevation } from './levels';
import { levelView, levelWallHeight, stateOfSource } from './model';
import { ceilingFeatureGeoms } from './ceiling';
import { MODULE_LIBRARY } from '../modules/library';
import { runParts, sheetCounts } from '../modules/parts';
import { PANEL_FAMILY_LABEL, panelsView } from '../panels';
import type { PanelDesignView } from '@tatva/contracts';
import {
  finishLabel,
  measureRoomSurfaces,
  resolveSurfaceFinish,
  type RoomSurface,
} from './surfaces';

/**
 * DS-056: a room-wise bill of quantities (BOQ) from a plan. Quantities only: no price, rate,
 * amount, currency or wastage anywhere (D-AID-09; SD-12 RECOMMENDED, not decided; D-DS-074: AI
 * never sets a rate). Pure: no clock (`generated_at` is passed in), no I/O. Every area and length
 * comes from DS-014's inside wall faces (`RoomGeom.inner_polygon`, `net_area_mm2`), and the room
 * formulas follow the room designer's `../quantities.ts` wording so a room reads the same in both
 * tools. `planQuantities` (whole-plan lines) is unchanged: the BOQ is a new view beside it.
 *
 * Rules recorded as decisions (REVIEW): door and window ownership (D-DS-190), flat ceiling
 * (D-DS-191), rounding (D-DS-192), CSV byte order mark (D-DS-193), ventilators (D-DS-194).
 */

export interface PlanBoqOptions {
  /** ISO time stamp for the sheet; the server passes the version's save time. */
  generated_at: string;
  plan_id?: string | null;
  version?: number | null;
  /** Default: the plan's `display_units` (`both` reads as metric). */
  units?: BoqUnitPreference;
  /** Analyses per level id (`analyseLevels`), to reuse the editor's; missing ones are built. */
  analyses?: ReadonlyMap<string, PlanAnalysis>;
  /** Called when one room cannot be measured (the room is listed under "Could not measure"). */
  onRoomError?: (roomId: string, error: unknown) => void;
}

export const BOQ_CATEGORY_ORDER: readonly BoqCategory[] = [
  'flooring',
  'skirting',
  'wall_finish',
  'ceiling',
  'doors',
  'windows',
  'ventilators',
  'electrical',
  'furniture',
  'cabinets',
  'panels',
  'area',
  'walls',
  'schedule',
];

export const BOQ_NOTE_EMPTY = 'Draw or generate a plan first.';
export const BOQ_NOTE_NO_ELECTRICAL = 'Electrical points are not modelled in plans yet.';
export const BOQ_NOTE_NO_FURNITURE = 'No furniture placed.';
export const BOQ_NOTE_CEILING =
  'Each ceiling area equals the room floor area. Coves and drops are listed as extra lines: a cove by its running length, a drop by its panel area. Sloped and coffered ceilings are not modelled.';
export const BOQ_NOTE_DOORS =
  'Each door or window is counted once, in the room it opens into (its swing side). A sliding door, window or open passage counts in the room on its marked side, or in the room on the other side when the marked side is outside.';
export const BOQ_NOTE_VENTILATORS = `A window whose sill is ${VENTILATOR.sill_mm.toLocaleString('en-IN')} mm or higher is listed as a ventilator.`;
export const BOQ_NOT_CLOSED_REASON =
  'The walls round this room do not close, so it has no area yet. Close the walls to measure it.';
export const BOQ_FAILED_REASON = 'This room could not be measured. Check its walls and try again.';

const round2 = (x: number) => Math.round(Math.max(0, x) * 100) / 100;
const MM2_PER_SQ_FT = MM_PER_FOOT * MM_PER_FOOT;

type Measure = 'area' | 'length' | 'count';

/** The quantity in the chosen units, converted from millimetres (never from a rounded figure). */
export function boqQuantity(
  measure: Measure,
  raw: number,
  units: BoqUnitPreference,
): { quantity: number; unit: QuotationUnit } {
  if (measure === 'count') return { quantity: Math.max(0, Math.round(raw)), unit: 'nos' };
  if (measure === 'area')
    return units === 'imperial'
      ? { quantity: round2(raw / MM2_PER_SQ_FT), unit: 'sq_ft' }
      : { quantity: round2(raw / 1_000_000), unit: 'sq_m' };
  return units === 'imperial'
    ? { quantity: round2(raw / MM_PER_FOOT), unit: 'running_ft' }
    : { quantity: round2(raw / 1_000), unit: 'running_m' };
}

const mmText = (mm: number) => Math.round(mm).toLocaleString('en-IN');
const ftIn = (mm: number) => {
  const inches = Math.round(mm / MM_PER_INCH);
  return `${Math.floor(inches / 12)} ft ${inches % 12} in`;
};
/** "900 × 2,100 mm", with the feet and inches after it when the BOQ is in feet. */
function sizeText(w: number, h: number, units: BoqUnitPreference): string {
  const metric = `${mmText(w)} × ${mmText(h)} mm`;
  return units === 'imperial' ? `${metric} (${ftIn(w)} × ${ftIn(h)})` : metric;
}

function emptyCounts(): BoqSourceCounts {
  return { user: 0, ai_estimate: 0, extracted: 0, calibrated: 0, sensor: 0, site_verified: 0 };
}

function countSources(sources: PlanSource[]): BoqSourceCounts {
  const c = emptyCounts();
  for (const s of sources) c[s] += 1;
  return c;
}

function stateOf(sources: PlanSource[]): MeasurementState | null {
  return weakestState(sources.map(stateOfSource));
}

function makeLine(
  id: string,
  category: BoqCategory,
  item: string,
  measure: Measure,
  raw: number,
  formula: string,
  sources: PlanSource[],
  units: BoqUnitPreference,
  stateless = false,
): BoqLine {
  const counts = countSources(sources);
  return {
    id,
    category,
    item,
    ...boqQuantity(measure, raw, units),
    formula,
    depends_on_state: stateless ? null : stateOf(sources),
    source_counts: counts,
    caution: counts.ai_estimate + counts.extracted > 0,
  };
}

function ringPerimeter(poly: Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return s;
}

export function isVentilator(o: Pick<PlanOpening, 'kind' | 'sill_mm'>): boolean {
  return o.kind === 'window' && o.sill_mm >= VENTILATOR.sill_mm;
}

/**
 * The room that owns an opening in the BOQ (D-DS-190, proposal): the room on the side the opening
 * is marked to open into (`side`: 1 is left of the wall's a to b direction), found by a probe point
 * just past the wall face; when that side is outside or no room, the room on the other side. Null
 * when neither side is a room.
 */
export function openingOwner(
  o: OpeningGeom,
  faceOfRoom: ReadonlyMap<string, PlanFace>,
): string | null {
  const rooms = [...new Set(o.sides.filter((s): s is string => s !== null))];
  if (rooms.length <= 1) return rooms[0] ?? null;
  if (!o.wall || !o.centre) return rooms[0]!;
  const reach = o.wall.wall.thickness_mm / 2 + 100;
  const side = o.opening.side;
  const probe = {
    x: o.centre.x - o.wall.dir.y * side * reach,
    y: o.centre.y + o.wall.dir.x * side * reach,
  };
  for (const id of rooms) {
    const face = faceOfRoom.get(id);
    if (face && pointInFace(probe, face)) return id;
  }
  return rooms[0]!;
}

function openingKey(o: PlanOpening): { category: BoqCategory; key: string; label: string } | null {
  if (o.kind === 'door') {
    const how =
      o.swing === 'sliding'
        ? 'sliding'
        : o.swing === 'none'
          ? 'no shutter'
          : `hinged ${o.swing === 'left' ? 'left' : 'right'}`;
    return { category: 'doors', key: `door:${o.width_mm}x${o.height_mm}:${o.swing}`, label: how };
  }
  if (o.kind === 'opening')
    return {
      category: 'doors',
      key: `passage:${o.width_mm}x${o.height_mm}`,
      label: 'open passage, no shutter',
    };
  if (isVentilator(o))
    return {
      category: 'ventilators',
      key: `vent:${o.width_mm}x${o.height_mm}:${o.sill_mm}`,
      label: 'ventilator',
    };
  return {
    category: 'windows',
    key: `window:${o.width_mm}x${o.height_mm}:${o.sill_mm}`,
    label: 'window',
  };
}

function openingItem(o: PlanOpening, label: string, units: BoqUnitPreference): string {
  const size = sizeText(o.width_mm, o.height_mm, units);
  if (o.kind === 'door') return `Door ${size}, ${label}`;
  if (o.kind === 'opening') return `Opening ${size}, ${label}`;
  const sill = `sill ${mmText(o.sill_mm)} mm`;
  return o.kind === 'window' && label === 'ventilator'
    ? `Ventilator ${size}, ${sill}`
    : `Window ${size}, ${sill}`;
}

interface LevelCtx {
  scene: PlanScene;
  an: PlanAnalysis;
  units: BoqUnitPreference;
  heightMm: number;
  heightSource: PlanSource;
  faceOfRoom: Map<string, PlanFace>;
  /** Openings by the rooms on their sides, and their owner room. */
  openingsOfRoom: Map<string, OpeningGeom[]>;
  ownerOf: Map<string, string | null>;
  /** Scenario 2 W3.05: the panel designs of this level with their pieces and room. */
  panels: PanelDesignView[];
}

function roomWalls(ctx: LevelCtx, r: RoomGeom): PlanSource[] {
  const face = ctx.an.faces[r.face!]!;
  const ids = [...new Set([...face.ring_walls, ...face.hole_walls.flat()])].sort();
  return ids
    .map((id) => ctx.an.walls.get(id)?.wall.length.source)
    .filter((s): s is PlanSource => s !== undefined);
}

/** The lines of one closed room (throws on a geometry fault; the caller lists the room). */
function roomLines(ctx: LevelCtx, r: RoomGeom, furniture: PlanFurniture[]): BoqLine[] {
  const { units } = ctx;
  const id = r.room.id;
  const walls = roomWalls(ctx, r);
  const holes = r.inner_holes.reduce((s, h) => s + ringPerimeter(h), 0);
  const onRoom = ctx.openingsOfRoom.get(id) ?? [];
  // Scenario 2 W2.08: floor, skirting, wall and ceiling lines read the per-surface areas, so the
  // finish schedule and the material BOQ add up to these lines exactly.
  const rs = measureRoomSurfaces(ctx.scene, ctx.an, r, onRoom);
  const perimeter = rs.perimeter_mm;
  const H = rs.clear_height_mm ?? ctx.heightMm;
  const heightSource = rs.height_source ?? ctx.heightSource;
  const finishOf = (sf: RoomSurface) => resolveSurfaceFinish(ctx.scene, r.room, sf);
  const floor = rs.surfaces.find((sf) => sf.surface === 'floor')!;
  const ceiling = rs.surfaces.find((sf) => sf.surface === 'ceiling')!;
  const passages = onRoom.filter((o) => o.opening.kind !== 'window');
  const passageWidth = rs.passage_width_mm;
  const openArea = onRoom.reduce((s, o) => s + o.opening.width_mm * o.opening.height_mm, 0);
  const approx = r.area_exact ? '' : ' (approximate: the walls are thicker than the room is wide)';
  const floorFormula =
    (r.void_area_mm2 > 0
      ? 'Inside the wall faces, less columns, free wall pieces and floor openings'
      : r.column_area_mm2 > 0 || r.stub_area_mm2 > 0
        ? 'Inside the wall faces, less columns and free wall pieces'
        : 'Inside the wall faces') + approx;
  const holeText = holes > 0 ? ` (including ${mmText(holes)} mm round free-standing walls)` : '';
  const floorFinish = finishOf(floor).finish_id;
  const tag = (l: BoqLine, finish_id: string | null, surface_ref: string): BoqLine => ({
    ...l,
    finish_id,
    surface_ref,
  });
  const lines: BoqLine[] = [
    tag(
      makeLine(
        `${id}:flooring`,
        'flooring',
        'Floor finish area',
        'area',
        floor.net_mm2,
        floorFormula,
        walls,
        units,
      ),
      floorFinish,
      floor.surface_ref,
    ),
    tag(
      makeLine(
        `${id}:skirting`,
        'skirting',
        'Skirting length, less door widths',
        'length',
        floor.skirting_mm ?? perimeter - passageWidth,
        `Inside face perimeter ${Math.round(perimeter)} mm${holeText} − doors and open passages ${passageWidth} mm`,
        [...walls, ...passages.map((o) => o.opening.provenance.source)],
        units,
      ),
      floorFinish,
      `room:${id}:skirting`,
    ),
  ];
  // Wall faces grouped by finish: the room's own (or the plan style's) first, then face finishes
  // and the dado band, each its own line.
  const wallFaces = rs.surfaces.filter((sf) => sf.surface === 'wall');
  const wallGroups = new Map<
    string,
    { finish: string | null; from: string; faces: RoomSurface[] }
  >();
  for (const sf of wallFaces) {
    const f = finishOf(sf);
    const key = f.from === 'face' ? `face:${f.finish_id}` : f.from === 'dado' ? 'dado' : 'room';
    const g = wallGroups.get(key) ?? { finish: f.finish_id, from: f.from, faces: [] };
    g.faces.push(sf);
    wallGroups.set(key, g);
  }
  const net = (fs: RoomSurface[]) => fs.reduce((s, f) => s + f.net_mm2, 0);
  const main = wallGroups.get('room');
  if (wallGroups.size === 0) {
    // No wall faces (walls thicker than the room is wide): the line as before, from the perimeter.
    lines.push(
      tag(
        makeLine(
          `${id}:wall_finish`,
          'wall_finish',
          'Wall paint area, net of openings',
          'area',
          perimeter * H - openArea,
          `Inside face perimeter ${Math.round(perimeter)} mm × height ${H} mm − openings ${openArea} mm²`,
          [...walls, heightSource, ...onRoom.map((o) => o.opening.provenance.source)],
          units,
        ),
        resolveSurfaceFinish(ctx.scene, r.room, { surface: 'wall', band: 'full', face_ref: null })
          .finish_id,
        `room:${id}:walls`,
      ),
    );
  } else if (main && wallGroups.size === 1) {
    lines.push(
      tag(
        makeLine(
          `${id}:wall_finish`,
          'wall_finish',
          'Wall paint area, net of openings',
          'area',
          net(main.faces),
          `Inside face perimeter ${Math.round(perimeter)} mm × height ${H} mm − openings ${openArea} mm²`,
          [...walls, heightSource, ...onRoom.map((o) => o.opening.provenance.source)],
          units,
        ),
        main.finish,
        `room:${id}:walls`,
      ),
    );
  } else {
    for (const [key, g] of [...wallGroups.entries()].sort(([a], [b]) =>
      a === 'room' ? -1 : b === 'room' ? 1 : a < b ? -1 : a > b ? 1 : 0,
    )) {
      const length = g.faces.reduce((s, f) => s + (f.length_mm ?? 0), 0);
      const opening = g.faces.reduce((s, f) => s + f.openings_mm2, 0);
      const heights = [...new Set(g.faces.map((f) => f.height_mm ?? 0))].join(' and ');
      const single = g.faces.length === 1 && g.from === 'face';
      lines.push(
        tag(
          makeLine(
            key === 'room' ? `${id}:wall_finish` : `${id}:wall_finish:${key}`,
            'wall_finish',
            key === 'room'
              ? 'Wall paint area, net of openings'
              : key === 'dado'
                ? 'Dado area, net of openings'
                : 'Feature wall finish area, net of openings',
            'area',
            net(g.faces),
            `${g.faces.length} wall ${g.faces.length === 1 ? 'face' : 'faces'} ${Math.round(length)} mm × height ${heights} mm − openings ${Math.round(opening)} mm²`,
            [...new Set(g.faces.flatMap((f) => f.sources))],
            units,
          ),
          g.finish,
          single
            ? g.faces[0]!.surface_ref
            : key === 'room'
              ? `room:${id}:walls`
              : `room:${id}:walls:${key}`,
        ),
      );
    }
  }
  // Scenario 2 W3.05: wall panels on this room's faces: one line per design (area and pieces);
  // the room's wall paint line drops by the panelled area (the panels replace the paint there).
  const panelled = ctx.panels.filter((v) => v.room_id === r.room.id);
  let panelArea = 0;
  for (const v of panelled) {
    const a = v.pieces.reduce((s2, p) => s2 + p.width_mm * p.height_mm, 0);
    panelArea += a;
    lines.push(
      makeLine(
        `${id}:panels:${v.design.id}`,
        'panels',
        `${PANEL_FAMILY_LABEL[v.design.family]} wall panels, ${v.pieces.length} pieces${v.design.finish ? `, ${v.design.finish}` : ''}`,
        'area',
        a,
        `${v.pieces.length} pieces of ${v.design.module_mm} mm module, ${v.design.depth_mm} mm deep, openings cut out`,
        ['user'],
        units,
      ),
    );
  }
  if (panelArea > 0) {
    const paint = lines.find((l) => l.id === `${id}:wall_finish`);
    if (paint) {
      const less = boqQuantity('area', panelArea, units).quantity;
      paint.quantity = Math.max(0, round2(paint.quantity - less));
      paint.formula = `${paint.formula} − wall panels ${mmText(panelArea)} mm²`;
    }
  }
  lines.push(
    tag(
      makeLine(
        `${id}:ceiling`,
        'ceiling',
        'Ceiling area',
        'area',
        ceiling.net_mm2,
        'Flat ceiling assumed: equal to the floor area',
        walls,
        units,
      ),
      finishOf(ceiling).finish_id,
      ceiling.surface_ref,
    ),
  );
  // Scenario 2 W2.07: each cove adds its running length, each drop its panel area (the flat ceiling
  // line above stays the full ceiling surface, so the finish schedule still adds up to it).
  for (const g of ceilingFeatureGeoms(ctx.scene, r).geoms) {
    const f = g.feature;
    const finish = f.finish ? ` in ${finishLabel(f.finish)}` : '';
    const at = `set in ${mmText(f.offset_mm)} mm, ${mmText(f.depth_mm)} mm deep`;
    lines.push(
      g.cove_length_mm !== null
        ? makeLine(
            `${id}:ceiling:${f.id}`,
            'ceiling',
            `Cove running length${finish}`,
            'length',
            g.cove_length_mm,
            `Inside outline ${at}: perimeter of the set-in outline`,
            walls,
            units,
          )
        : makeLine(
            `${id}:ceiling:${f.id}`,
            'ceiling',
            `Drop ceiling area${finish}`,
            'area',
            g.area_mm2,
            `Inside outline ${at}: area of the set-in panel`,
            walls,
            units,
          ),
    );
  }
  // Doors, windows and ventilators the room owns, one line per type.
  const groups = new Map<string, { o: PlanOpening; label: string; sources: PlanSource[] }>();
  for (const og of onRoom) {
    if (ctx.ownerOf.get(og.opening.id) !== id) continue;
    const k = openingKey(og.opening);
    if (!k) continue;
    const g = groups.get(k.key);
    if (g) g.sources.push(og.opening.provenance.source);
    else
      groups.set(k.key, {
        o: og.opening,
        label: k.label,
        sources: [og.opening.provenance.source],
      });
  }
  for (const key of [...groups.keys()].sort()) {
    const g = groups.get(key)!;
    const k = openingKey(g.o)!;
    lines.push(
      makeLine(
        `${id}:${key}`,
        k.category,
        openingItem(g.o, g.label, units),
        'count',
        g.sources.length,
        `Count of ${k.category === 'doors' ? (g.o.kind === 'opening' ? 'open passages' : 'doors') : k.category} of this size counted in this room`,
        g.sources,
        units,
      ),
    );
  }
  lines.push(...furnitureLines(`${id}:furniture`, furniture, units));
  const rank = (c: BoqCategory) => BOQ_CATEGORY_ORDER.indexOf(c);
  return lines
    .map((l, i) => ({ l, i }))
    .sort((a, b) => rank(a.l.category) - rank(b.l.category) || a.i - b.i)
    .map((x) => x.l);
}

function furnitureLines(
  prefix: string,
  furniture: PlanFurniture[],
  units: BoqUnitPreference,
): BoqLine[] {
  const by = new Map<
    string,
    { label: string; kind: string; badge: FurnitureKind; ref: string; n: number }
  >();
  for (const f of furniture) {
    const badge = furnitureKind(f);
    const key = `${f.item.kind}:${f.item.ref}:${f.item.variant_ref ?? ''}${badge === 'own' && f.item.kind !== 'own' ? ':own' : ''}`;
    const g = by.get(key);
    if (g) g.n += 1;
    else by.set(key, { label: f.item.label, kind: f.item.kind, badge, ref: f.item.ref, n: 1 });
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, g]) =>
      makeLine(
        `${prefix}:${key}`,
        'furniture',
        // BF-090: a generic piece is listed by its label with the word "Generic"; BF-092 names the
        // other kinds the same way (D-BF-0922). No price on any line (D-BF-0920).
        g.kind === 'generic'
          ? `${g.label} (Generic)`
          : g.badge === 'verified'
            ? `${g.label} (Verified product)`
            : g.badge === 'own'
              ? `${g.label} (Your own item)`
              : g.label,
        'count',
        g.n,
        `Count of placed items (${g.kind === 'catalogue' ? 'catalogue' : g.kind === 'generic' ? 'generic, not a real product' : g.badge === 'own' ? 'your own item' : 'demo template'} ${g.ref})`,
        [],
        units,
        true,
      ),
    );
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The BOQ of a plan: rooms by floor (lowest first), then name, then id; home lines after. */
/**
 * Scenario 2 W3.03: cabinet modules counted by kind and width, and carcass and shutter board sheets
 * (an estimate, D-RM-07). Stable ids `home:cabinets:<kind>:<width>` and `home:cabinets:sheet:<n>`.
 * W3.06 prices them through the `cabinets` rate card category. Open spaces are not counted.
 */
function cabinetLines(scene: PlanScene, units: BoqUnitPreference): BoqLine[] {
  const runs = scene.cabinet_runs ?? [];
  if (runs.length === 0) return [];
  const counts = new Map<string, { kind: keyof typeof MODULE_LIBRARY; width: number; n: number }>();
  for (const r of runs)
    for (const m of r.modules) {
      if (m.kind === 'open') continue;
      const key = `${m.kind}:${m.width_mm}`;
      const row = counts.get(key) ?? { kind: m.kind, width: m.width_mm, n: 0 };
      row.n += 1;
      counts.set(key, row);
    }
  const out: BoqLine[] = [];
  for (const key of [...counts.keys()].sort()) {
    const c = counts.get(key)!;
    out.push(
      makeLine(
        `home:cabinets:${key}`,
        'cabinets',
        `${MODULE_LIBRARY[c.kind].label}, ${c.width} mm wide`,
        'count',
        c.n,
        'Count of cabinet modules of this kind and width on the plan',
        Array.from({ length: c.n }, () => 'user' as const),
        units,
      ),
    );
  }
  sheetCounts(runs.flatMap(runParts)).forEach((s, i) =>
    out.push(
      makeLine(
        `home:cabinets:sheet:${i + 1}`,
        'cabinets',
        `${s.material} sheets (estimate)`,
        'count',
        s.sheets,
        s.basis,
        ['user'],
        units,
      ),
    ),
  );
  return out;
}

export function planBoq(scene: PlanScene, opts: PlanBoqOptions): PlanBoq {
  const units = opts.units ?? (scene.display_units === 'imperial' ? 'imperial' : 'metric');
  const levels = levelsByElevation(scene);
  const multi = levels.length > 1;
  const notes: string[] = [];
  const base = {
    schema: BOQ_SCHEMA,
    plan_id: opts.plan_id ?? null,
    version: opts.version ?? null,
    title: scene.name,
    generated_at: opts.generated_at,
    unit_preference: units,
    disclaimer: BOQ_DISCLAIMER,
  } as const;
  if (scene.walls.length === 0)
    return { ...base, rooms: [], home_lines: [], notes: [BOQ_NOTE_EMPTY, BOQ_NOTE_NO_ELECTRICAL] };

  const rooms: { order: number; room: BoqRoom }[] = [];
  const looseFurniture: PlanFurniture[] = [];
  // Whole-home sums (millimetres) and the sources behind them.
  let carpet = 0;
  let carpetFloors = 0;
  let built = 0;
  let builtFloors = 0;
  let intLen = 0;
  let extArea = 0;
  let masonryArea = 0;
  const missingCarpet: string[] = [];
  const extSources: PlanSource[] = [];
  const intSources: PlanSource[] = [];
  const allWallSources: PlanSource[] = [];
  const heightSources: PlanSource[] = [];
  const extOpeningSources: PlanSource[] = [];
  const masonryOpeningSources: PlanSource[] = [];
  const schedule = new Map<'doors' | 'windows' | 'ventilators' | 'passages', PlanSource[]>([
    ['doors', []],
    ['windows', []],
    ['ventilators', []],
    ['passages', []],
  ]);

  const allPanels = scene.panel_designs?.length ? panelsView('', 1, scene).designs : [];
  levels.forEach((level, order) => {
    const plan = levelView(scene, level.id);
    const an = opts.analyses?.get(level.id) ?? analysePlan(scene, level.id);
    const height = levelWallHeight(scene, level.id);
    const faceOfRoom = new Map<string, PlanFace>();
    for (const r of an.rooms) if (r.face !== null) faceOfRoom.set(r.room.id, an.faces[r.face]!);
    const openingsOfRoom = new Map<string, OpeningGeom[]>();
    const ownerOf = new Map<string, string | null>();
    for (const o of an.openings) {
      for (const rid of new Set(o.sides.filter((s): s is string => s !== null))) {
        const list = openingsOfRoom.get(rid) ?? [];
        list.push(o);
        openingsOfRoom.set(rid, list);
      }
      ownerOf.set(o.opening.id, openingOwner(o, faceOfRoom));
    }
    const ctx: LevelCtx = {
      scene,
      an,
      units,
      heightMm: height.value_mm,
      heightSource: height.provenance.source,
      faceOfRoom,
      openingsOfRoom,
      ownerOf,
      panels: allPanels.filter((v) => v.design.level_id === level.id && !v.orphan),
    };
    const levelFurniture = scene.furniture.filter((f) => f.level_id === level.id);
    const placed = new Set<string>();
    for (const r of an.rooms) {
      const head = {
        room_id: r.room.id,
        room_name: r.room.name,
        level_id: level.id,
        level_name: multi ? level.name : null,
      };
      if (r.face === null || !r.polygon) {
        rooms.push({
          order,
          room: { ...head, status: 'not_closed', reason: BOQ_NOT_CLOSED_REASON, lines: [] },
        });
        continue;
      }
      const face = an.faces[r.face]!;
      const inRoom = levelFurniture.filter((f) => pointInFace({ x: f.x_mm, y: f.y_mm }, face));
      for (const f of inRoom) placed.add(f.id);
      try {
        rooms.push({
          order,
          room: { ...head, status: 'measured', reason: null, lines: roomLines(ctx, r, inRoom) },
        });
      } catch (err) {
        opts.onRoomError?.(r.room.id, err);
        rooms.push({
          order,
          room: { ...head, status: 'failed', reason: BOQ_FAILED_REASON, lines: [] },
        });
      }
    }
    looseFurniture.push(...levelFurniture.filter((f) => !placed.has(f.id)));

    // Whole-home figures for this floor (DS-014 areas; centre-line wall lengths as `planQuantities`).
    const c = reraCarpetArea(scene, an, level.id);
    if (c.value_mm2 === null) missingCarpet.push(level.name);
    else {
      carpet += c.value_mm2;
      carpetFloors += 1;
    }
    const b = builtUpArea(scene, an, level.id);
    if (b.value_mm2 !== null) {
      built += b.value_mm2;
      builtFloors += 1;
    }
    const H = height.value_mm;
    heightSources.push(height.provenance.source);
    for (const w of plan.walls) {
      const len = an.walls.get(w.id)?.length_mm ?? 0;
      allWallSources.push(w.length.source);
      if (w.kind === 'exterior') {
        extArea += len * H;
        masonryArea += len * H;
        extSources.push(w.length.source);
      } else if (w.kind === 'interior') {
        intLen += len;
        masonryArea += len * H;
        intSources.push(w.length.source);
      }
    }
    const kindOf = new Map(plan.walls.map((w) => [w.id, w.kind]));
    for (const o of plan.openings) {
      const kind = kindOf.get(o.wall_id);
      const area = o.width_mm * o.height_mm;
      if (kind === 'exterior') {
        extArea -= area;
        extOpeningSources.push(o.provenance.source);
      }
      if (kind === 'exterior' || kind === 'interior') {
        masonryArea -= area;
        masonryOpeningSources.push(o.provenance.source);
      }
      const bucket =
        o.kind === 'door'
          ? 'doors'
          : o.kind === 'opening'
            ? 'passages'
            : isVentilator(o)
              ? 'ventilators'
              : 'windows';
      schedule.get(bucket)!.push(o.provenance.source);
    }
  });

  const floors = levels.length;
  const sumNote = (f: string) => (multi ? `Sum over ${floors} floors: ${f}` : f);
  const home: BoqLine[] = [];
  if (carpetFloors > 0)
    home.push(
      makeLine(
        'home:carpet',
        'area',
        'Carpet area (RERA Act 2016, section 2(k) method)',
        'area',
        carpet,
        sumNote(RERA_CARPET_FORMULA),
        allWallSources,
        units,
      ),
    );
  if (missingCarpet.length)
    notes.push(
      `Carpet and built-up areas need a closed outer wall${multi ? `; missing on: ${missingCarpet.join(', ')}` : ''}.`,
    );
  if (builtFloors > 0)
    home.push(
      makeLine(
        'home:built_up',
        'area',
        'Built-up area (Tatva definition)',
        'area',
        built,
        sumNote(BUILT_UP_DEFINITION),
        allWallSources,
        units,
      ),
    );
  home.push(
    makeLine(
      'home:ext_wall_area',
      'walls',
      'External wall face area, net of openings (one face, centre line)',
      'area',
      extArea,
      sumNote('External wall length × floor height − openings in external walls'),
      [...extSources, ...heightSources, ...extOpeningSources],
      units,
    ),
    makeLine(
      'home:int_wall',
      'walls',
      'Internal wall length (centre line)',
      'length',
      intLen,
      sumNote(`${intSources.length} internal walls`),
      intSources,
      units,
    ),
    makeLine(
      'home:masonry',
      'walls',
      'Wall face area for masonry, net of openings (one face)',
      'area',
      masonryArea,
      sumNote('(external + internal length) × floor height − openings'),
      [...extSources, ...intSources, ...heightSources, ...masonryOpeningSources],
      units,
    ),
  );
  const scheduleLine = (
    key: 'doors' | 'windows' | 'ventilators' | 'passages',
    item: string,
  ): BoqLine | null => {
    const s = schedule.get(key)!;
    return s.length
      ? makeLine(`home:schedule:${key}`, 'schedule', item, 'count', s.length, 'Count', s, units)
      : null;
  };
  for (const l of [
    scheduleLine('doors', 'Doors, all types'),
    scheduleLine('passages', 'Open passages'),
    scheduleLine('windows', 'Windows'),
    scheduleLine('ventilators', 'Ventilators'),
  ])
    if (l) home.push(l);
  if (looseFurniture.length)
    home.push(...furnitureLines('home:furniture', looseFurniture, units).map(notInRoom));
  home.push(...cabinetLines(scene, units));

  if (carpetFloors > 0) notes.push(`Carpet area method: ${RERA_CARPET_CITATION}.`);
  notes.push(BOQ_NOTE_CEILING, BOQ_NOTE_DOORS, BOQ_NOTE_VENTILATORS, BOQ_NOTE_NO_ELECTRICAL);
  if (scene.furniture.length === 0) notes.push(BOQ_NOTE_NO_FURNITURE);

  rooms.sort(
    (a, b) =>
      a.order - b.order ||
      cmp(a.room.room_name, b.room.room_name) ||
      cmp(a.room.room_id, b.room.room_id),
  );
  return { ...base, rooms: rooms.map((r) => r.room), home_lines: home, notes };
}

function notInRoom(l: BoqLine): BoqLine {
  return { ...l, item: `${l.item} (not in a room)` };
}

// ---------------------------------------------------------------------------------------------
// CSV (D-DS-193): UTF-8, comma separated, RFC 4180 quoting, CRLF line ends, no byte order mark.
// ---------------------------------------------------------------------------------------------

export const BOQ_CSV_HEADER = [
  'Level',
  'Room',
  'Category',
  'Item',
  'Quantity',
  'Unit',
  'Formula',
  'Measurement state',
  'Caution',
] as const;

const STATE_TEXT: Record<MeasurementState, string> = {
  estimated: 'Estimated',
  calibrated: 'Calibrated',
  site_verified: 'Site verified',
};

/**
 * One CSV cell: a cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a single
 * quote in front so spreadsheet apps read it as text, not a formula; then RFC 4180 quoting.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function boqQuantityText(l: Pick<BoqLine, 'quantity' | 'unit'>): string {
  return l.unit === 'nos' || l.unit === 'point' ? String(l.quantity) : l.quantity.toFixed(2);
}

/** The BOQ as CSV text. The same BOQ gives the same bytes. An empty plan gives the header only. */
export function boqCsv(boq: PlanBoq): string {
  const rows: string[][] = [[...BOQ_CSV_HEADER]];
  const lineRow = (level: string, room: string, l: BoqLine) => [
    level,
    room,
    BOQ_CATEGORY_LABEL[l.category],
    l.item,
    boqQuantityText(l),
    QUOTATION_UNIT_LABEL[l.unit],
    l.formula,
    l.depends_on_state ? STATE_TEXT[l.depends_on_state] : 'Count',
    l.caution ? BOQ_CAUTION_TEXT : '',
  ];
  for (const r of boq.rooms) {
    const level = r.level_name ?? '';
    if (r.status !== 'measured') {
      rows.push([
        level,
        r.room_name,
        r.status === 'not_closed' ? 'Room not closed' : 'Could not measure',
        r.reason ?? '',
        '',
        '',
        '',
        '',
        '',
      ]);
      continue;
    }
    for (const l of r.lines) rows.push(lineRow(level, r.room_name, l));
  }
  for (const l of boq.home_lines) rows.push(lineRow('', 'Whole home', l));
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/**
 * G-23: the BOQ as an XLSX workbook. A summary sheet (the precision sentence in row 1, the plan,
 * the time, every item added up across the home) then one sheet per floor with a line per item and
 * room. Columns: item code, description, unit, quantity (a number), room, source (how the length was
 * got, and the caution when a length was estimated or read from an image), formula. No price, rate or
 * amount (D-EC-0601). A floor with no rooms says "No rooms".
 */
export function boqXlsx(boq: PlanBoq): Uint8Array<ArrayBuffer> {
  const head = ['Item code', 'Description', 'Unit', 'Quantity', 'Room', 'Source', 'Formula'];
  const source = (l: BoqLine) => {
    const s = l.depends_on_state ? STATE_TEXT[l.depends_on_state] : 'Count';
    return l.caution ? `${s}. ${BOQ_CAUTION_TEXT}` : s;
  };
  const row = (room: string, l: BoqLine): XlsxCell[] => [
    l.id,
    `${BOQ_CATEGORY_LABEL[l.category]}: ${l.item}`,
    QUOTATION_UNIT_LABEL[l.unit],
    l.quantity,
    room,
    source(l),
    l.formula,
  ];
  const floors = new Map<string, XlsxCell[][]>();
  for (const r of boq.rooms) {
    const key = r.level_name ?? 'Plan';
    const rows = floors.get(key) ?? [];
    if (r.status !== 'measured')
      rows.push([
        '',
        r.status === 'not_closed' ? 'Room not closed' : 'Could not measure',
        '',
        null,
        r.room_name,
        r.reason ?? '',
        '',
      ]);
    else for (const l of r.lines) rows.push(row(r.room_name, l));
    floors.set(key, rows);
  }
  if (!floors.size) floors.set('Plan', []);
  const totals = new Map<string, { item: string; unit: string; quantity: number }>();
  for (const l of [
    ...boq.rooms.flatMap((r) => (r.status === 'measured' ? r.lines : [])),
    ...boq.home_lines,
  ]) {
    const key = `${l.category}|${l.item}|${l.unit}`;
    const t = totals.get(key) ?? {
      item: `${BOQ_CATEGORY_LABEL[l.category]}: ${l.item}`,
      unit: QUOTATION_UNIT_LABEL[l.unit],
      quantity: 0,
    };
    t.quantity = Math.round((t.quantity + l.quantity) * 100) / 100;
    totals.set(key, t);
  }
  const summary: XlsxCell[][] = [
    [PLAN_PRECISION_SENTENCE],
    [boq.title],
    [`Worked out ${boq.generated_at}`],
    [BOQ_DISCLAIMER],
    ...boq.notes.map((n) => [n]),
    [],
    ['Description', 'Unit', 'Quantity, whole home'],
    ...[...totals.values()].map((t) => [t.item, t.unit, t.quantity]),
    ...(boq.home_lines.length
      ? [[], ['Whole-home items'], head, ...boq.home_lines.map((l) => row('Whole home', l))]
      : []),
  ];
  const widths = [28, 46, 10, 12, 22, 40, 60];
  return writeXlsx([
    { name: 'Summary', rows: summary, widths: [60, 12, 20] },
    ...[...floors.entries()].map(([name, rows]) => ({
      name,
      rows: [[PLAN_PRECISION_SENTENCE], head, ...(rows.length ? rows : [['', 'No rooms']])],
      widths,
    })),
  ]);
}
