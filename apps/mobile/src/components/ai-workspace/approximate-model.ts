/*
 * ARD 11 (prompt 11 E "Frontend app", G): the pure part of "Make an approximate room" on the
 * phone. Sizes come only from what the member types (converted with `toMillimetres`, rounded mm
 * shown); the reading gives which windows, doors and furniture to list and a default wall for each
 * opening (`planWallFor`: back, left, right and front of the photo onto the plan walls for the
 * camera wall; a wall the reading could not tell is "not in this room"). No number is ever read
 * from the reading.
 */

import {
  APPROXIMATE_ROOM_BOUNDS,
  applyReadingEdits,
  readingRefs,
  readingWord,
  toMillimetres,
  workspaceReadingState,
  type AnalysisRef,
  type ApproximateSceneRequest,
  type EnteredUnit,
  type OpeningV3,
  type RoomReadingV3,
  type RoomType,
  type WorkspaceProject,
} from '@tatva/contracts';
import { planWallFor } from '@tatva/design';
import type { WsFailure } from '@/lib/workspace';
import { t, type WsKey } from './workspace-copy';

export type PlanWall = ApproximateSceneRequest['camera_wall'];
export type OpeningWall = ApproximateSceneRequest['openings'][number]['wall'];
/** The units the phone offers (m, cm, feet plus inches); `mm` stays a contracts value only. */
export type SceneUnit = Extract<EnteredUnit, 'm' | 'cm' | 'ft_in'>;
export type SizeKey = 'width' | 'depth' | 'height';

export const SCENE_UNITS: readonly SceneUnit[] = ['m', 'cm', 'ft_in'];
export const PLAN_WALLS: readonly PlanWall[] = ['north', 'east', 'south', 'west'];
export const OPENING_WALLS: readonly OpeningWall[] = [...PLAN_WALLS, 'not_in_room'];
export const SIZE_KEYS: readonly SizeKey[] = ['width', 'depth', 'height'];

/** The rooms the room designer lays out (its own new-room list), the reading's guess added. */
export const SCENE_ROOMS: readonly RoomType[] = [
  'bedroom',
  'master_bedroom',
  'kids_bedroom',
  'living',
  'study',
  'dining',
];

/** What the member typed for one size: the number, and inches when the unit is feet and inches. */
export interface TypedSize {
  main: string;
  inches: string;
}
export const EMPTY_SIZE: TypedSize = { main: '', inches: '' };

const BOUND: Record<SizeKey, { min: number; max: number }> = {
  width: APPROXIMATE_ROOM_BOUNDS.width_mm,
  depth: APPROXIMATE_ROOM_BOUNDS.depth_mm,
  height: APPROXIMATE_ROOM_BOUNDS.ceiling_height_mm,
};

/** A typed number (a comma reads as a decimal point, as some keypads type it); null if not one. */
function num(text: string): number | null {
  const v = text.trim().replace(',', '.');
  if (v === '') return null;
  if (!/^\d*\.?\d*$/.test(v) || v === '.') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** The typed size in whole millimetres, or null when nothing (or not a number) is typed. */
export function typedMm(unit: SceneUnit, size: TypedSize): number | null {
  const main = num(size.main);
  if (unit !== 'ft_in') return main === null ? null : toMillimetres(unit, main);
  const inches = size.inches.trim() === '' ? 0 : num(size.inches);
  if (inches === null) return null;
  if (main === null && size.inches.trim() === '') return null;
  return toMillimetres('ft_in', main ?? 0, inches);
}

const trim = (n: number, places: number) => String(Number(n.toFixed(places)));

/** A size in millimetres written in another unit (so a unit switch keeps what was typed). */
export function sizeIn(unit: SceneUnit, mm: number | null): TypedSize {
  if (mm === null) return EMPTY_SIZE;
  if (unit === 'm') return { main: trim(mm / 1000, 3), inches: '' };
  if (unit === 'cm') return { main: trim(mm / 10, 1), inches: '' };
  const totalIn = mm / 25.4;
  let feet = Math.floor(totalIn / 12);
  let inches = Number((totalIn - feet * 12).toFixed(1));
  if (inches >= 12) {
    feet += 1;
    inches = 0;
  }
  return { main: String(feet), inches: trim(inches, 1) };
}

export type SizeIssue = 'missing' | 'range' | null;

/** Why Create is off because of the sizes: one missing, or one outside the sanity bounds. */
export function sizeIssue(mm: Record<SizeKey, number | null>): SizeIssue {
  if (SIZE_KEYS.some((k) => mm[k] === null)) return 'missing';
  if (SIZE_KEYS.some((k) => mm[k]! < BOUND[k].min || mm[k]! > BOUND[k].max)) return 'range';
  return null;
}

export const SIZE_ISSUE_KEY: Record<Exclude<SizeIssue, null>, WsKey> = {
  missing: 'ws.scene.sizes_needed',
  range: 'ws.scene.sizes_check',
};

/** The reading as the member sees it (their corrections applied), when it is a done v3 reading. */
export function sceneReading(p: WorkspaceProject): RoomReadingV3 | null {
  const r = p.reading;
  if (!r?.v3) return null;
  const state = workspaceReadingState(r);
  if (state !== 'done' && state !== 'partly_read') return null;
  return applyReadingEdits(r.v3, r.edits);
}

/** The version the reading was made on: the current one, else the original photo. */
export function sceneVersionId(p: WorkspaceProject): string | null {
  return (
    p.current_version_id ??
    p.versions.find((v) => v.kind === 'original')?.id ??
    p.versions[0]?.id ??
    null
  );
}

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

export interface OpeningRow {
  ref: AnalysisRef;
  label: string;
  seen: OpeningV3['wall'];
}

/** Windows then doors, in the reading's order, named "Window 1", "Door 1" (refs by index). */
export function openingRows(v3: RoomReadingV3): OpeningRow[] {
  const refs = readingRefs(v3);
  const row = (op: OpeningV3, ref: AnalysisRef, n: number): OpeningRow => ({
    ref,
    label: t('ws.scene.item_n', { item: capital(readingWord(op.kind)), n }),
    seen: op.wall,
  });
  return [
    ...refs.windows.map((ref, i) => row(v3.windows[i]!, ref, i + 1)),
    ...refs.doors.map((ref, i) => row(v3.doors[i]!, ref, i + 1)),
  ];
}

export interface FurnitureRow {
  ref: AnalysisRef;
  /** The reading's word ("bed", "TV unit"). */
  word: string;
}

export function furnitureRows(v3: RoomReadingV3): FurnitureRow[] {
  return readingRefs(v3).furniture.map((ref, i) => ({
    ref,
    word: readingWord(v3.furniture[i]!.category),
  }));
}

/** The default plan wall of an opening for a camera wall; unclear means not in this room. */
export function defaultWall(seen: OpeningV3['wall'], camera: PlanWall): OpeningWall {
  return planWallFor(seen, camera) ?? 'not_in_room';
}

export interface OpeningChoice {
  wall?: OpeningWall;
  include?: boolean;
}

/** An opening's wall and include toggle: what the member picked, else the default. */
export function openingValue(
  row: OpeningRow,
  camera: PlanWall,
  choice: OpeningChoice | undefined,
): { wall: OpeningWall; include: boolean } {
  const wall = choice?.wall ?? defaultWall(row.seen, camera);
  return { wall, include: choice?.include ?? wall !== 'not_in_room' };
}

export interface SceneForm {
  versionId: string | null;
  roomType: RoomType;
  name: string;
  unit: SceneUnit;
  mm: Record<SizeKey, number>;
  camera: PlanWall;
  openings: readonly OpeningRow[];
  openingChoices: Readonly<Record<string, OpeningChoice>>;
  furniture: readonly FurnitureRow[];
  furnitureOff: ReadonlySet<string>;
  onSite: boolean;
}

/** The `POST /workspace/projects/:id/scene` body. */
export function sceneRequest(f: SceneForm): ApproximateSceneRequest {
  return {
    source_version_id: f.versionId,
    room_type: f.roomType,
    name: f.name.trim(),
    dimensions: {
      width_mm: f.mm.width,
      depth_mm: f.mm.depth,
      ceiling_height_mm: f.mm.height,
    },
    entered_unit: f.unit,
    camera_wall: f.camera,
    openings: f.openings.map((o) => ({
      analysis_ref: o.ref,
      ...openingValue(o, f.camera, f.openingChoices[o.ref]),
    })),
    furniture: f.furniture.map((x) => ({
      analysis_ref: x.ref,
      include: !f.furnitureOff.has(x.ref),
    })),
    on_site_confirmed: f.onSite,
  };
}

const REASON_KEY: Record<string, WsKey> = {
  analysis_required: 'ws.scene.read_first',
  dimensions_required: 'ws.scene.sizes_needed',
  dimensions_out_of_range: 'ws.scene.sizes_check',
  wall_assignment_invalid: 'ws.scene.openings_overlap',
  could_not_build: 'ws.scene.could_not_build',
};

/** The words for a failed create (422 reasons, 404, 429, no connection). */
export function sceneFailureText(r: WsFailure): string {
  if (r.status === 0) return t('ws.err.network');
  if (r.status === 404) return t('ws.err.not_found');
  if (r.status === 429) return t('ws.err.rate_limited');
  if (r.status === 422) {
    const reason = r.details.reason;
    return typeof reason === 'string' && reason in REASON_KEY
      ? t(REASON_KEY[reason]!)
      : t('ws.scene.could_not_build');
  }
  return t('ws.err.unknown');
}

/** The furniture word of a ref from the result (`furniture-2`), else "item". */
export function furnitureWord(rows: readonly FurnitureRow[], ref: string): string {
  return rows.find((r) => r.ref === ref)?.word ?? 'item';
}
