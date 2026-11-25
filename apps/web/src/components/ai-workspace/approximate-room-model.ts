/**
 * ARD 11: "Make an approximate room" on the web, the pure part. The sizes are only what the member
 * types (converted to whole millimetres with `toMillimetres`, the rounded value shown); the reading
 * gives opening kinds, the wall the photo shows them on and furniture categories, never a number.
 * Default walls come from `planWallFor` (the same mapping the server uses). Nothing here is a claim
 * about the room: every position is a guess from the photo, every opening a typical size.
 */

import {
  APPROXIMATE_ROOM_BOUNDS,
  READING_ROOM_LABELS,
  RoomType,
  applyReadingEdits,
  readingRefs,
  readingWord,
  toMillimetres,
  workspaceReadingState,
  type ApproximateSceneRequest,
  type EnteredUnit,
  type OpeningV3,
  type RoomReadingV3,
  type WorkspaceProject,
} from '@tatva/contracts';
import { planWallFor } from '@tatva/design';
import { z } from 'zod';
import { t, type WsKey } from './workspace-copy';

export type PlanWall = 'north' | 'east' | 'south' | 'west';
export const PLAN_WALLS: readonly PlanWall[] = ['north', 'east', 'south', 'west'];
export type OpeningWall = PlanWall | 'not_in_room';

/** The units the sheet offers (`mm` is accepted by the route but not offered here). */
export type SizeUnit = Exclude<EnteredUnit, 'mm'>;
export const SIZE_UNITS: readonly SizeUnit[] = ['m', 'cm', 'ft_in'];

export type SizeKey = 'width' | 'depth' | 'height';
export const SIZE_KEYS: readonly SizeKey[] = ['width', 'depth', 'height'];

/** One typed size: `main` is metres, centimetres or feet; `inches` only for feet and inches. */
export interface SizeText {
  main: string;
  inches: string;
}
export type Sizes = Record<SizeKey, SizeText>;
export const emptySizes = (): Sizes => ({
  width: { main: '', inches: '' },
  depth: { main: '', inches: '' },
  height: { main: '', inches: '' },
});

const BOUND_OF: Record<SizeKey, { min: number; max: number }> = {
  width: APPROXIMATE_ROOM_BOUNDS.width_mm,
  depth: APPROXIMATE_ROOM_BOUNDS.depth_mm,
  height: APPROXIMATE_ROOM_BOUNDS.ceiling_height_mm,
};

/** A typed non-negative number (a comma reads as a decimal point), else null. */
export function parseTyped(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** The typed size in whole millimetres (rounded by `toMillimetres`), or null when not a number. */
export function sizeMm(unit: SizeUnit, size: SizeText): number | null {
  const main = parseTyped(size.main);
  if (unit !== 'ft_in') return main === null ? null : toMillimetres(unit, main);
  const inchesTyped = size.inches.trim() !== '';
  const inches = inchesTyped ? parseTyped(size.inches) : 0;
  if (inches === null || inches >= 12) return null;
  if (main === null && !inchesTyped) return null;
  if (main === null && size.main.trim() !== '') return null;
  return toMillimetres('ft_in', main ?? 0, inches);
}

export type SizesIssue = 'sizes_needed' | 'sizes_check' | null;

/** Why Create waits: a size missing or not a number, or a size outside the input sanity bounds. */
export function sizesIssue(unit: SizeUnit, sizes: Sizes): SizesIssue {
  const mm = SIZE_KEYS.map((k) => sizeMm(unit, sizes[k]));
  if (mm.some((v) => v === null)) return 'sizes_needed';
  const out = SIZE_KEYS.some((k, i) => mm[i]! < BOUND_OF[k].min || mm[i]! > BOUND_OF[k].max);
  return out ? 'sizes_check' : null;
}

/** A size as the member typed it, with the unit ("3.6 m", "11 ft 10 in"). */
export function typedSize(unit: SizeUnit, size: SizeText): string {
  if (unit !== 'ft_in') return `${size.main.trim()} ${unit}`;
  const ft = size.main.trim() || '0';
  const inch = size.inches.trim();
  return inch ? `${ft} ft ${inch} in` : `${ft} ft`;
}

// ---- the reading ------------------------------------------------------------------------------

export type SceneEntry = 'hidden' | 'read_first' | 'ready';

/** Hidden while the feature is off; "Read the room first" until a done reading with v3 exists. */
export function sceneEntry(p: Pick<WorkspaceProject, 'scene_state' | 'reading'>): SceneEntry {
  if (p.scene_state !== 'on') return 'hidden';
  const state = workspaceReadingState(p.reading);
  const done = state === 'done' || state === 'partly_read';
  return done && p.reading?.v3 ? 'ready' : 'read_first';
}

/** The reading as the member sees it (their corrections applied), or null. */
export function editedReading(p: Pick<WorkspaceProject, 'reading'>): RoomReadingV3 | null {
  const r = p.reading;
  if (!r?.v3) return null;
  return applyReadingEdits(r.v3, r.edits);
}

export const roomLabel = (r: RoomType) => {
  const w = READING_ROOM_LABELS[r];
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** The reading's room type, else the project's when it is a room designer type, else `other`. */
export function defaultRoomType(v3: RoomReadingV3 | null, projectRoomType: string): RoomType {
  if (v3?.room_type_guess) return v3.room_type_guess;
  const parsed = RoomType.safeParse(projectRoomType);
  return parsed.success ? parsed.data : 'other';
}

export const defaultName = (r: RoomType) => t('ws.scene.default_name', { room: roomLabel(r) });

export interface OpeningRow {
  ref: string;
  kind: OpeningV3['kind'];
  /** Where the photo shows it (`back`, `left`, ...): words only. */
  seen: OpeningV3['wall'];
  /** 1-based within windows or within doors, for the label. */
  n: number;
  wall: OpeningWall;
  include: boolean;
  /** The member picked the wall themselves: a new camera wall keeps it. */
  touched: boolean;
}

const defaultWall = (seen: OpeningV3['wall'], camera: PlanWall): OpeningWall =>
  planWallFor(seen, camera) ?? 'not_in_room';

/** Windows, then doors (the order of `readingRefs`), with walls from the camera wall. */
export function openingRows(v3: RoomReadingV3, camera: PlanWall): OpeningRow[] {
  const refs = readingRefs(v3);
  const rows: OpeningRow[] = [];
  const add = (list: readonly OpeningV3[], ids: string[]) =>
    ids.forEach((ref, i) => {
      const op = list[i]!;
      const wall = defaultWall(op.wall, camera);
      rows.push({
        ref,
        kind: op.kind,
        seen: op.wall,
        n: i + 1,
        wall,
        include: wall !== 'not_in_room',
        touched: false,
      });
    });
  add(v3.windows, refs.windows);
  add(v3.doors, refs.doors);
  return rows;
}

/** A new camera wall moves every opening the member has not placed by hand. */
export function withCamera(rows: readonly OpeningRow[], camera: PlanWall): OpeningRow[] {
  return rows.map((r) => {
    if (r.touched) return r;
    const wall = defaultWall(r.seen, camera);
    return { ...r, wall, include: wall !== 'not_in_room' };
  });
}

export const openingLabel = (r: Pick<OpeningRow, 'kind' | 'n'>) =>
  t('ws.scene.item_n', { item: t(`ws.scene.kind.${r.kind}` as WsKey), n: r.n });

export interface FurnitureRow {
  ref: string;
  /** The item in words ("wardrobe", "TV unit"). */
  item: string;
  include: boolean;
}

export function furnitureRows(v3: RoomReadingV3): FurnitureRow[] {
  return readingRefs(v3).furniture.map((ref, i) => ({
    ref,
    item: readingWord(v3.furniture[i]!.category),
    include: true,
  }));
}

/** Every reading ref in words, for the placed and not placed lists. */
export function refWords(v3: RoomReadingV3, camera: PlanWall): Map<string, string> {
  const words = new Map<string, string>();
  for (const r of openingRows(v3, camera)) words.set(r.ref, openingLabel(r));
  for (const f of furnitureRows(v3)) words.set(f.ref, f.item);
  return words;
}

// ---- the request ------------------------------------------------------------------------------

export interface SheetForm {
  roomType: RoomType;
  name: string;
  unit: SizeUnit;
  sizes: Sizes;
  camera: PlanWall;
  openings: readonly OpeningRow[];
  furniture: readonly FurnitureRow[];
  onSite: boolean;
}

/** The version the reading is of: the original photo, else the current version; null before any
 * version exists (the reading is then of the project photo itself). */
export function sourceVersionId(
  p: Pick<WorkspaceProject, 'versions' | 'current_version_id'>,
): string | null {
  return p.versions.find((v) => v.kind === 'original')?.id ?? p.current_version_id ?? null;
}

export const nameOk = (name: string) => {
  const n = name.trim().length;
  return n >= 1 && n <= 80;
};

/** The route body, or null while a size is missing or out of range or the name is empty. */
export function buildRequest(
  form: SheetForm,
  sourceVersion: string | null,
): ApproximateSceneRequest | null {
  if (sizesIssue(form.unit, form.sizes) || !nameOk(form.name)) return null;
  return {
    source_version_id: sourceVersion,
    room_type: form.roomType,
    name: form.name.trim(),
    dimensions: {
      width_mm: sizeMm(form.unit, form.sizes.width)!,
      depth_mm: sizeMm(form.unit, form.sizes.depth)!,
      ceiling_height_mm: sizeMm(form.unit, form.sizes.height)!,
    },
    entered_unit: form.unit,
    camera_wall: form.camera,
    openings: form.openings.map((o) => ({ analysis_ref: o.ref, wall: o.wall, include: o.include })),
    furniture: form.furniture.map((f) => ({ analysis_ref: f.ref, include: f.include })),
    on_site_confirmed: form.onSite,
  };
}

// ---- answers ----------------------------------------------------------------------------------

/** A failed create in plain words (and the opening the server named, for the overlap case). */
export function sceneFailure(r: {
  status: number;
  code: string;
  details: Record<string, unknown>;
}): { key: WsKey; ref: string | null } {
  if (r.status === 0 || r.code === 'NETWORK') return { key: 'ws.err.network', ref: null };
  if (r.status === 404) return { key: 'ws.err.not_found', ref: null };
  if (r.status === 429 || r.code === 'RATE_LIMITED')
    return { key: 'ws.err.rate_limited', ref: null };
  if (r.status === 422 || r.code === 'WORKSPACE_SCENE_INVALID') {
    const ref = typeof r.details.analysis_ref === 'string' ? r.details.analysis_ref : null;
    switch (r.details.reason) {
      case 'analysis_required':
        return { key: 'ws.scene.read_first', ref: null };
      case 'dimensions_required':
        return { key: 'ws.scene.sizes_needed', ref: null };
      case 'dimensions_out_of_range':
        return { key: 'ws.scene.sizes_check', ref: null };
      case 'wall_assignment_invalid':
        return { key: 'ws.scene.openings_overlap', ref };
      default:
        return { key: 'ws.scene.could_not_build', ref: null };
    }
  }
  return { key: 'ws.err.unknown', ref: null };
}

/** The app opens the room designer at this link; the web has no room editor. */
export const appLink = (designProjectId: string) =>
  `tatva://design/${encodeURIComponent(designProjectId)}`;

// ---- the plan preview -------------------------------------------------------------------------

/**
 * Only what the preview draws, read leniently from `GET /design/projects/:id` (v2 scenes) so a
 * field the room designer adds later never breaks the card.
 */
const mmValue = z.object({ value_mm: z.number() });
export const PreviewProject = z.object({
  scene: z
    .object({
      room: z.object({
        width: mmValue,
        depth: mmValue,
        openings: z
          .array(
            z.object({
              kind: z.enum(['door', 'window']),
              wall: z.enum(['north', 'east', 'south', 'west']),
              offset_mm: z.number(),
              width: mmValue,
            }),
          )
          .default([]),
      }),
      objects: z
        .array(
          z.object({
            label: z.string(),
            x_mm: z.number(),
            y_mm: z.number(),
            width_mm: z.number(),
            depth_mm: z.number(),
            rotation_deg: z.number(),
          }),
        )
        .default([]),
    })
    .nullable(),
});
export type PreviewProject = z.infer<typeof PreviewProject>;

export interface PlanPreview {
  width: number;
  depth: number;
  openings: { kind: 'door' | 'window'; wall: PlanWall; offset: number; width: number }[];
  objects: { label: string; x: number; y: number; w: number; d: number; rotation: number }[];
}

export function previewFromProject(p: PreviewProject): PlanPreview | null {
  if (!p.scene) return null;
  const { room, objects } = p.scene;
  return {
    width: room.width.value_mm,
    depth: room.depth.value_mm,
    openings: room.openings.map((o) => ({
      kind: o.kind,
      wall: o.wall,
      offset: o.offset_mm,
      width: o.width.value_mm,
    })),
    objects: objects.map((o) => ({
      label: o.label,
      x: o.x_mm,
      y: o.y_mm,
      w: o.width_mm,
      d: o.depth_mm,
      rotation: o.rotation_deg,
    })),
  };
}

/** Without the stored scene: the room outline from the typed sizes only. */
export const previewFromRequest = (req: ApproximateSceneRequest): PlanPreview => ({
  width: req.dimensions.width_mm,
  depth: req.dimensions.depth_mm,
  openings: [],
  objects: [],
});

/** The wall segment an opening covers, in plan millimetres (origin north-west, y south). */
export function openingSegment(
  o: PlanPreview['openings'][number],
  width: number,
  depth: number,
): [number, number, number, number] {
  const a = o.offset;
  const b = o.offset + o.width;
  switch (o.wall) {
    case 'north':
      return [a, 0, b, 0];
    case 'south':
      return [a, depth, b, depth];
    case 'west':
      return [0, a, 0, b];
    case 'east':
      return [width, a, width, b];
  }
}
