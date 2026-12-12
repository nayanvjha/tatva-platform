import {
  BOQ_DISCLAIMER,
  FINISH_NONE_LABEL,
  type BoqUnitPreference,
  type FinishCategory,
  type FinishSchedule,
  type FinishScheduleRoom,
  type MaterialBoqLine,
  type PlanMaterialBoq,
  type PlanRoom,
  type PlanScene,
  type PlanSource,
  QUOTATION_UNIT_LABEL,
} from '@tatva/contracts';
import { boqQuantity, BOQ_FAILED_REASON, BOQ_NOT_CLOSED_REASON, csvCell } from './boq';
import { CODE_FINISHES, finishById, type FinishInfo, type FinishSurfaceKey } from './finishes';
import { partDisplayName } from './parts/name-map';
import {
  finishLabel,
  resolveSurfaceFinish,
  roomClearHeight,
  surfaceAreas,
  type RoomSurface,
  type SurfaceOptions,
} from './surfaces';

/**
 * Scenario 2 W2.08: the finish schedule (every surface of every room with its finish and area) and
 * the material-wise BOQ (each finish's total over the rooms that use it), both from
 * `surfaceAreas`. Quantities only: no price, rate, amount, currency or wastage.
 */

export interface FinishScheduleOptions extends SurfaceOptions {
  generated_at: string;
  plan_id?: string | null;
  version?: number | null;
  units?: BoqUnitPreference;
  /** The finish source (the W0.06 catalogue list); the code list when absent. */
  finishes?: readonly FinishInfo[];
}

const unitsOf = (scene: PlanScene, o: FinishScheduleOptions): BoqUnitPreference =>
  o.units ?? (scene.display_units === 'imperial' ? 'imperial' : 'metric');
const int = (x: number) => Math.max(0, Math.round(x));
const mm = (x: number) => Math.round(x).toLocaleString('en-IN');

function cautionOf(sources: readonly PlanSource[]): boolean {
  return sources.some((s) => s === 'ai_estimate' || s === 'extracted');
}

function surfaceFormula(s: RoomSurface): string {
  if (s.surface === 'floor') return 'Inside the wall faces (the room floor area)';
  if (s.surface === 'ceiling') return 'Flat ceiling assumed: equal to the floor area';
  const band =
    s.band === 'dado'
      ? 'dado height'
      : s.band === 'above_dado'
        ? 'height above the dado'
        : 'height';
  return `Face ${mm(s.length_mm ?? 0)} mm × ${band} ${mm(s.height_mm ?? 0)} mm − openings ${mm(s.openings_mm2)} mm²`;
}

/** The finish schedule of a plan: rooms by floor, each surface with its finish and area. */
export function finishSchedule(scene: PlanScene, opts: FinishScheduleOptions): FinishSchedule {
  const units = unitsOf(scene, opts);
  const list = opts.finishes ?? CODE_FINISHES;
  const rooms: FinishScheduleRoom[] = surfaceAreas(scene, opts).map((rs) => {
    const head = {
      room_id: rs.room.id,
      room_name: rs.room.name,
      level_id: rs.level_id,
      level_name: rs.level_name,
      clear_height_mm: rs.clear_height_mm === null ? null : int(rs.clear_height_mm),
      dado: rs.room.dado
        ? { height_mm: rs.room.dado.height_mm, finish_id: rs.room.dado.finish }
        : null,
    };
    if (rs.status !== 'measured')
      return {
        ...head,
        status: rs.status,
        reason: rs.status === 'not_closed' ? BOQ_NOT_CLOSED_REASON : BOQ_FAILED_REASON,
        surfaces: [],
        notes: [],
      };
    return {
      ...head,
      status: 'measured',
      reason: null,
      surfaces: rs.surfaces.map((s) => {
        const f = resolveSurfaceFinish(scene, rs.room, s);
        const area = boqQuantity('area', s.net_mm2, units);
        const skirt = s.skirting_mm === null ? null : boqQuantity('length', s.skirting_mm, units);
        return {
          surface_ref: s.surface_ref,
          surface: s.surface,
          band: s.band,
          wall_id: s.wall_id,
          finish_id: f.finish_id,
          finish_label: finishLabel(f.finish_id, list) ?? FINISH_NONE_LABEL,
          finish_from: f.from,
          length_mm: s.length_mm === null ? null : int(s.length_mm),
          height_mm: s.height_mm === null ? null : int(s.height_mm),
          gross_mm2: int(s.gross_mm2),
          openings_mm2: int(s.openings_mm2),
          net_mm2: int(s.net_mm2),
          area: area.quantity,
          unit: area.unit,
          skirting_mm: s.skirting_mm === null ? null : int(s.skirting_mm),
          skirting: skirt?.quantity ?? null,
          skirting_unit: skirt?.unit ?? null,
          formula: surfaceFormula(s),
        };
      }),
      notes: rs.stale_face_refs.length
        ? [
            `A wall finish was set for ${rs.stale_face_refs.length === 1 ? 'a wall face' : 'wall faces'} that no longer ${rs.stale_face_refs.length === 1 ? 'bounds' : 'bound'} this room; it is ignored.`,
          ]
        : [],
    };
  });
  return {
    schema: 'finish-schedule-1',
    plan_id: opts.plan_id ?? null,
    version: opts.version ?? null,
    title: scene.name,
    generated_at: opts.generated_at,
    unit_preference: units,
    rooms,
    disclaimer: BOQ_DISCLAIMER,
  };
}

/** AHS-P05.7: one part of a modelled piece and its finish, for the schedule's furniture section. */
export interface FurnitureFinishRow {
  /** `<furnitureId>:<partId>`, the subject id doc 22 section 4 proposes for spec lines. */
  ref: string;
  furniture_id: string;
  piece_label: string;
  level_name: string | null;
  part_id: string;
  part_label: string;
  finish_id: string | null;
  finish_label: string;
}

/**
 * AHS-P05.7 (doc 22 section 5): the furniture section of the finish schedule, read from the same
 * plan and finish list as `finishSchedule`: every part of every modelled piece (one with a part
 * spec) with its finish, labelled through `finishLabel`. Pieces without parts have no finish of
 * their own and are not listed. Kept beside the room schedule rather than inside the
 * `FinishSchedule` contract, so the API, the PDF and OpenAPI are unchanged; the contract's own
 * furniture section belongs to AHS-P09.1 (doc 22, gate D-AHS-12).
 */
export function furnitureFinishRows(
  scene: Pick<PlanScene, 'furniture' | 'levels'>,
  opts: { finishes?: readonly FinishInfo[] } = {},
): FurnitureFinishRow[] {
  const list = opts.finishes ?? CODE_FINISHES;
  const multi = scene.levels.length > 1;
  return scene.furniture.flatMap((f) =>
    (f.part_spec?.parts ?? []).map((p) => ({
      ref: `${f.id}:${p.id}`,
      furniture_id: f.id,
      piece_label: f.item.label || 'Piece',
      level_name: multi ? (scene.levels.find((l) => l.id === f.level_id)?.name ?? null) : null,
      part_id: p.id,
      part_label: partDisplayName(p.id),
      finish_id: p.finish_id ?? null,
      finish_label: finishLabel(p.finish_id ?? null, list) ?? FINISH_NONE_LABEL,
    })),
  );
}

const CATEGORY_OF: Record<'floor' | 'wall' | 'ceiling', FinishCategory> = {
  floor: 'flooring',
  wall: 'wall_finish',
  ceiling: 'ceiling',
};
const CATEGORY_ORDER: readonly FinishCategory[] = [
  'flooring',
  'skirting',
  'wall_finish',
  'ceiling',
];

/**
 * The BOQ by material: one line per finish and category, the total being the sum of the rooms'
 * whole square millimetres (or millimetres for skirting), so it equals the room-wise lines.
 */
export function materialBoq(scene: PlanScene, opts: FinishScheduleOptions): PlanMaterialBoq {
  const units = unitsOf(scene, opts);
  const list = opts.finishes ?? CODE_FINISHES;
  const all = surfaceAreas(scene, opts);
  type Acc = {
    category: FinishCategory;
    finish: string | null;
    caution: boolean;
    rooms: Map<string, { name: string; level: string | null; raw: number; refs: string[] }>;
  };
  const acc = new Map<string, Acc>();
  const add = (
    category: FinishCategory,
    finish: string | null,
    rs: (typeof all)[number],
    raw: number,
    ref: string,
    caution: boolean,
  ) => {
    const key = `${category}:${finish ?? ''}`;
    const a: Acc = acc.get(key) ?? { category, finish, caution: false, rooms: new Map() };
    a.caution ||= caution;
    const r = a.rooms.get(rs.room.id) ?? {
      name: rs.room.name,
      level: rs.level_name,
      raw: 0,
      refs: [],
    };
    r.raw += raw;
    r.refs.push(ref);
    a.rooms.set(rs.room.id, r);
    acc.set(key, a);
  };
  for (const rs of all) {
    if (rs.status !== 'measured') continue;
    for (const s of rs.surfaces) {
      const f = resolveSurfaceFinish(scene, rs.room, s).finish_id;
      const caution = cautionOf(s.sources);
      add(CATEGORY_OF[s.surface], f, rs, s.net_mm2, s.surface_ref, caution);
      if (s.surface === 'floor' && s.skirting_mm !== null)
        add('skirting', f, rs, s.skirting_mm, `room:${rs.room.id}:skirting`, caution);
    }
  }
  const lines: MaterialBoqLine[] = [...acc.values()]
    .map((a) => {
      const measure = a.category === 'skirting' ? 'length' : 'area';
      const rooms = [...a.rooms.entries()].map(([room_id, r]) => ({
        room_id,
        room_name: r.name,
        level_name: r.level,
        raw_mm: int(r.raw),
        quantity: boqQuantity(measure, int(r.raw), units).quantity,
        surface_refs: r.refs,
      }));
      const raw = rooms.reduce((s, r) => s + r.raw_mm, 0);
      const q = boqQuantity(measure, raw, units);
      return {
        id: `${a.category}:${a.finish ?? 'none'}`,
        category: a.category,
        finish_id: a.finish,
        finish_label: finishLabel(a.finish, list) ?? FINISH_NONE_LABEL,
        quantity: q.quantity,
        unit: q.unit,
        raw_mm: raw,
        caution: a.caution,
        rooms,
      };
    })
    .sort(
      (x, y) =>
        CATEGORY_ORDER.indexOf(x.category) - CATEGORY_ORDER.indexOf(y.category) ||
        (x.finish_label < y.finish_label ? -1 : x.finish_label > y.finish_label ? 1 : 0),
    );
  return {
    schema: 'boq-material-1',
    plan_id: opts.plan_id ?? null,
    version: opts.version ?? null,
    title: scene.name,
    generated_at: opts.generated_at,
    unit_preference: units,
    lines,
    not_measured: all
      .filter((rs) => rs.status !== 'measured')
      .map((rs) => ({
        room_id: rs.room.id,
        room_name: rs.room.name,
        reason: rs.status === 'not_closed' ? BOQ_NOT_CLOSED_REASON : BOQ_FAILED_REASON,
      })),
    notes: [],
    disclaimer: BOQ_DISCLAIMER,
  };
}

const MATERIAL_CSV_HEADER = ['Category', 'Finish', 'Room', 'Quantity', 'Unit', 'Surfaces'] as const;
const CATEGORY_LABEL: Record<FinishCategory, string> = {
  flooring: 'Flooring',
  skirting: 'Skirting',
  wall_finish: 'Wall finish',
  ceiling: 'Ceiling',
};

/** The material BOQ as CSV (UTF-8, RFC 4180, formula cells as text): a total row, then its rooms. */
export function materialBoqCsv(m: PlanMaterialBoq): string {
  const rows: string[][] = [[...MATERIAL_CSV_HEADER]];
  for (const l of m.lines) {
    rows.push([
      CATEGORY_LABEL[l.category],
      l.finish_label,
      'All rooms',
      l.quantity.toFixed(2),
      QUOTATION_UNIT_LABEL[l.unit],
      '',
    ]);
    for (const r of l.rooms)
      rows.push([
        CATEGORY_LABEL[l.category],
        l.finish_label,
        r.level_name ? `${r.level_name}, ${r.room_name}` : r.room_name,
        r.quantity.toFixed(2),
        QUOTATION_UNIT_LABEL[l.unit],
        r.surface_refs.join(' '),
      ]);
  }
  for (const r of m.not_measured)
    rows.push(['Could not measure', '', r.room_name, '', '', r.reason]);
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const SURFACE_OF: Record<'floor' | 'wall' | 'ceiling', FinishSurfaceKey> = {
  floor: 'floor',
  wall: 'wall',
  ceiling: 'ceiling',
};

/**
 * The problems with a room's finishes (W2.08 validation): a finish id the finish source does not
 * allow on that surface, a face finish or dado finish not allowed on walls, or a dado not above 0
 * and below the room's clear height. Empty when everything is allowed.
 */
export function roomFinishProblems(
  scene: PlanScene,
  room: PlanRoom,
  list: readonly FinishInfo[] = CODE_FINISHES,
): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  const allowed = (id: string, surface: 'floor' | 'wall' | 'ceiling') =>
    finishById(id, list)?.surfaces.includes(SURFACE_OF[surface]) === true;
  for (const surface of ['floor', 'wall', 'ceiling'] as const) {
    const id = room.finishes?.[surface];
    if (id && !allowed(id, surface))
      out.push({
        field: `finishes.${surface}`,
        message: `That finish cannot be used on a ${surface}.`,
      });
  }
  for (const [face, id] of Object.entries(room.face_finishes ?? {}))
    if (!allowed(id, 'wall'))
      out.push({
        field: `face_finishes.${face}`,
        message: 'That finish cannot be used on a wall.',
      });
  if (room.dado) {
    const H = roomClearHeight(scene, room).value_mm;
    if (!(room.dado.height_mm > 0 && room.dado.height_mm < H))
      out.push({
        field: 'dado.height_mm',
        message: `A dado must be above 0 and below the room's clear height of ${mm(H)} mm.`,
      });
    if (!allowed(room.dado.finish, 'wall'))
      out.push({ field: 'dado.finish', message: 'That finish cannot be used on a wall.' });
  }
  // Scenario 2 W2.07: a cove or drop finish must be one allowed on a ceiling.
  (room.ceiling_features ?? []).forEach((f, i) => {
    if (f.finish && !allowed(f.finish, 'ceiling'))
      out.push({
        field: `ceiling_features.${i}.finish`,
        message: 'That finish cannot be used on a ceiling.',
      });
  });
  return out;
}
