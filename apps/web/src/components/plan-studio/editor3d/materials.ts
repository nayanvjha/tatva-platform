import type { PlanScene } from '@tatva/contracts';
import {
  CODE_FINISHES,
  finishById,
  finishSchedule,
  type FinishInfo,
  type FinishSurfaceKey,
  furnitureFinishRows,
  type FurnitureFinishRow,
  partDisplayName,
  type PlanCommand,
  type SelectionItem,
  simpleFinishes,
  surfaceAreas,
} from '@tatva/design';
import type { FinishSchedule } from '@tatva/contracts';
import type { Units } from '../format';

/**
 * AHS-P05.7 (doc 23 section 5.8): what the 3D editor's materials panel can assign to, and the
 * commands each assignment is. No new material system: every id is from the finish table
 * (`CODE_FINISHES`, the list the plan engine checks), shown with the catalogue's label and swatch
 * where it has one. Rooms and faces change through `update_room`, parts through `set_part_finish`.
 */

export const MATERIALS_COPY = {
  title: 'Material',
  applyTo: 'Apply to',
  finishes: 'Finishes',
  hint: 'Choose where, then a swatch (Enter applies it). You can also drag a swatch onto a place in the list.',
  colourSample: 'Colour sample',
  sampleNote:
    'Swatches are colour samples, not products or prices. A licensed texture is not attached yet.',
  floor: 'Floor',
  walls: 'Walls',
  ceiling: 'Ceiling',
  wholePiece: 'Whole piece',
  mixed: 'Mixed',
  planDefault: 'Plan default',
  noneChosen: 'No finish chosen',
  noParts:
    'This piece has no parts to finish. Finishes are set on the parts of a modelled piece, such as a table made from its family.',
  readOnly: 'Finishes are shown for reading only.',
  schedule: 'In the finish schedule',
  applied: (place: string, finish: string) => `${place}: ${finish}. Undo puts it back.`,
} as const;

export interface MaterialTarget {
  /** Stable within one selection (`floor`, `wall`, `ceiling`, `face:<ref>`, `piece`, `part:<id>`). */
  key: string;
  label: string;
  surface: FinishSurfaceKey;
  /** The finish shown now (own or inherited), or null. */
  current: string | null;
  /** True when `current` comes from the room or the plan, not this place's own choice. */
  inherited: boolean;
  /** The commands that give this place a finish: one array, so one undo step. */
  commands: (finishId: string) => PlanCommand[];
}

/** The room or piece a selection item names for materials, or null for anything else. */
export function materialSubject(
  plan: PlanScene,
  item: SelectionItem | undefined,
): { kind: 'room'; id: string } | { kind: 'piece'; id: string; partId: string | null } | null {
  if (!item) return null;
  if (item.kind === 'room')
    return plan.rooms.some((r) => r.id === item.id) ? { kind: 'room', id: item.id } : null;
  if (item.kind === 'furniture' || item.kind === 'part')
    return plan.furniture.some((f) => f.id === item.id)
      ? { kind: 'piece', id: item.id, partId: item.kind === 'part' ? (item.part_id ?? null) : null }
      : null;
  return null;
}

/**
 * The places one selection can take a finish. A room: floor and walls (Professional adds the
 * ceiling and each wall face). A modelled piece: the whole piece (Professional adds every part;
 * Simple the selected part only). A piece without parts has none.
 */
export function materialTargets(
  plan: PlanScene,
  item: SelectionItem | undefined,
  pro: boolean,
): MaterialTarget[] {
  const subject = materialSubject(plan, item);
  if (!subject) return [];
  if (subject.kind === 'room') {
    const room = plan.rooms.find((r) => r.id === subject.id)!;
    const own = room.finishes ?? null;
    const roomTarget = (
      surface: 'floor' | 'wall' | 'ceiling',
      label: string,
      fallback: string | null,
    ): MaterialTarget => ({
      key: surface,
      label,
      surface,
      current: own?.[surface] ?? fallback,
      inherited: !own?.[surface],
      commands: (id) => [{ type: 'update_room', id: room.id, finishes: { [surface]: id } }],
    });
    const out = [
      roomTarget('floor', MATERIALS_COPY.floor, plan.style.floor),
      roomTarget('wall', MATERIALS_COPY.walls, plan.style.wall),
    ];
    if (!pro) return out;
    out.push(roomTarget('ceiling', MATERIALS_COPY.ceiling, null));
    const rs = surfaceAreas(plan).find((r) => r.room.id === room.id && r.status === 'measured');
    const seen = new Set<string>();
    for (const s of rs?.surfaces ?? []) {
      if (s.surface !== 'wall' || s.band === 'dado' || !s.face_ref || seen.has(s.face_ref))
        continue;
      seen.add(s.face_ref);
      const face = s.face_ref;
      const faceOwn = room.face_finishes?.[face] ?? null;
      out.push({
        key: `face:${face}`,
        label: `Wall ${s.wall_id ?? face}`,
        surface: 'wall',
        current: faceOwn ?? own?.wall ?? plan.style.wall,
        inherited: !faceOwn,
        commands: (id) => [{ type: 'update_room', id: room.id, face_finishes: { [face]: id } }],
      });
    }
    return out;
  }
  const f = plan.furniture.find((x) => x.id === subject.id)!;
  const parts = f.part_spec?.parts ?? [];
  if (!parts.length) return [];
  const ids = new Set(parts.map((p) => p.finish_id ?? null));
  const whole: MaterialTarget = {
    key: 'piece',
    label: MATERIALS_COPY.wholePiece,
    surface: 'furniture',
    current: ids.size === 1 ? [...ids][0]! : null,
    inherited: false,
    commands: (id) =>
      parts.map((p) => ({
        type: 'set_part_finish' as const,
        furniture_id: f.id,
        part_id: p.id,
        finish_id: id,
      })),
  };
  const partTarget = (partId: string): MaterialTarget => ({
    key: `part:${partId}`,
    label: partDisplayName(partId),
    surface: 'furniture',
    current: parts.find((p) => p.id === partId)?.finish_id ?? null,
    inherited: false,
    commands: (id) => [
      { type: 'set_part_finish', furniture_id: f.id, part_id: partId, finish_id: id },
    ],
  });
  if (pro) return [whole, ...parts.map((p) => partTarget(p.id))];
  return subject.partId && parts.some((p) => p.id === subject.partId)
    ? [whole, partTarget(subject.partId)]
    : [whole];
}

/** The target to start on: the selected part, else the first place. */
export function defaultTargetKey(
  targets: readonly MaterialTarget[],
  item: SelectionItem | undefined,
): string | null {
  if (item?.kind === 'part' && item.part_id) {
    const k = `part:${item.part_id}`;
    if (targets.some((t) => t.key === k)) return k;
  }
  return targets[0]?.key ?? null;
}

/**
 * The swatches for a surface. Only ids the plan engine accepts there (the code finish table);
 * label and colour from `list` (the catalogue finishes, code fallback). Simple floors and walls
 * keep Simple mode's eight named finishes (`simpleFinishes`, D-BF-0923).
 */
export function swatchesFor(
  surface: FinishSurfaceKey,
  list: readonly FinishInfo[],
  simple: boolean,
): FinishInfo[] {
  if (simple && (surface === 'floor' || surface === 'wall')) return simpleFinishes(surface, list);
  return CODE_FINISHES.filter((f) => f.surfaces.includes(surface)).map(
    (f) => finishById(f.id, list) ?? f,
  );
}

/**
 * The words under a swatch. Every finish in the table today is colour only (`finishes.ts`: demo
 * finishes until a licensed texture is attached), and the web has no rights read for a texture
 * (`asset_rights_v`, AHS-P09.1, gate D-AHS-12), so every swatch says "Colour sample".
 */
export function swatchNote(_f: FinishInfo): string {
  return MATERIALS_COPY.colourSample;
}

/** A finish id's shown name, from the catalogue list, then the code list. */
export function finishName(id: string | null, list: readonly FinishInfo[]): string | null {
  if (!id) return null;
  return finishById(id, list)?.label ?? finishById(id)?.label ?? id;
}

const SCHEDULE_AT = new Date(0).toISOString();

/** The finish schedule rows for one room, from the same `finishSchedule` the schedule view uses. */
export function roomScheduleOf(
  plan: PlanScene,
  roomId: string,
  units: Units,
  list: readonly FinishInfo[],
): FinishSchedule {
  const all = finishSchedule(plan, { generated_at: SCHEDULE_AT, units, finishes: list });
  return { ...all, rooms: all.rooms.filter((r) => r.room_id === roomId) };
}

/** The furniture schedule rows for one piece, from `furnitureFinishRows`. */
export function pieceScheduleOf(
  plan: PlanScene,
  furnitureId: string,
  list: readonly FinishInfo[],
): FurnitureFinishRow[] {
  return furnitureFinishRows(plan, { finishes: list }).filter(
    (r) => r.furniture_id === furnitureId,
  );
}
