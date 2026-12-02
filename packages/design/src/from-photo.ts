import type {
  ApproximateSceneRequest,
  DesignSceneV2,
  FurnitureCategory,
  LibraryItem,
  Opening,
  OpeningV3,
  RoomOpeningKind,
  RoomReadingV3,
  SceneObject,
  ValidationReport,
  WallSide,
} from '@tatva/contracts';
import { APPROXIMATE_ROOM_BOUNDS } from '@tatva/contracts';
import { footprint, overlaps, polygonInsideRect } from './geometry';
import { conceptLabel, type ConceptPiece } from './from-concept';
import { DEMO_LIBRARY } from './library';
import { objectFromLibrary } from './commands';
import { upgradeScene } from './outline';
import { createBlankScene, defaultUncertainty, measurement } from './scene';
import { validateTool } from './tools';

/**
 * ARD 11: "Make an approximate room" (TATVA-DOCS/AI-ROOM-DESIGN-ENGINE prompt 11). A pure function
 * over the stored room reading (v3, with the member's corrections) and the member's own input. It
 * never reads a number from the reading: sizes come only from what the member typed (or `tape` when
 * they say they measured on site), typical opening sizes (`assumed`) and demo library templates.
 * The reading gives opening kinds, which wall the photo shows them on and a rough left to right
 * position; furniture categories decide which demo pieces to try. A piece that does not fit is
 * listed as not placed, never forced. No image reference is copied into the scene.
 */

export const FROM_PHOTO_STRATEGY = 'approximate_from_photo' as const;

export type FromPhotoErrorCode =
  'dimensions_required' | 'dimensions_out_of_range' | 'wall_assignment_invalid' | 'could_not_build';

export class FromPhotoError extends Error {
  constructor(
    readonly code: FromPhotoErrorCode,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'FromPhotoError';
  }
}

/**
 * Typical opening sizes, ASSUMED (not read from the photo, not product figures): widths are
 * Measurements with source `assumed` (state `estimated`, plus or minus 10 percent), shown as
 * "typical size, please check". Heights and sills are plain plan numbers in the same spirit.
 */
export const TYPICAL_OPENINGS: Record<
  RoomOpeningKind,
  {
    kind: 'door' | 'window';
    width_mm: number;
    height_mm: number;
    sill_mm: number;
    swing: Opening['swing'];
  }
> = {
  door: { kind: 'door', width_mm: 900, height_mm: 2_100, sill_mm: 0, swing: 'in_left' },
  balcony_door: { kind: 'door', width_mm: 1_500, height_mm: 2_100, sill_mm: 0, swing: 'sliding' },
  archway: { kind: 'door', width_mm: 1_200, height_mm: 2_100, sill_mm: 0, swing: null },
  window: { kind: 'window', width_mm: 1_200, height_mm: 1_200, sill_mm: 900, swing: null },
  ventilator: { kind: 'window', width_mm: 600, height_mm: 450, sill_mm: 2_100, swing: null },
};

export const TYPICAL_SIZE_NOTE = 'Typical size, please check. Position guessed from the photo.';
export const TYPED_SIZE_NOTE = 'Typed by you, not measured from the photo.';

/** Reading furniture slugs to room designer categories (only categories the demo library has). */
const CATEGORY_ALIASES: Record<string, FurnitureCategory> = {
  bed: 'bed',
  wardrobe: 'wardrobe',
  almirah: 'wardrobe',
  cupboard: 'wardrobe',
  side_table: 'side_table',
  bedside_table: 'side_table',
  nightstand: 'side_table',
  desk: 'desk',
  study_table: 'desk',
  study_desk: 'desk',
  chair: 'chair',
  dresser: 'dresser',
  dressing_table: 'dresser',
  bench: 'bench',
  sofa: 'sofa',
  couch: 'sofa',
  coffee_table: 'coffee_table',
  centre_table: 'coffee_table',
  center_table: 'coffee_table',
  tv_unit: 'tv_unit',
  tv_cabinet: 'tv_unit',
  rug: 'rug',
  carpet: 'rug',
};

export function furnitureCategoryFor(slug: string): FurnitureCategory | null {
  return CATEGORY_ALIASES[slug.toLowerCase().replace(/-/g, '_')] ?? null;
}

// ---- walls relative to the camera -----------------------------------------------------------------

type Relation = 'back' | 'left' | 'right' | 'front';

const LEFT_OF: Record<WallSide, WallSide> = {
  north: 'west',
  east: 'north',
  south: 'east',
  west: 'south',
};
const RIGHT_OF: Record<WallSide, WallSide> = {
  north: 'east',
  east: 'south',
  south: 'west',
  west: 'north',
};
const OPPOSITE: Record<WallSide, WallSide> = {
  north: 'south',
  south: 'north',
  east: 'west',
  west: 'east',
};

/** Where a plan wall sits as seen from the camera that faces `cameraWall`. */
export function relationOf(wall: WallSide, cameraWall: WallSide): Relation {
  if (wall === cameraWall) return 'back';
  if (wall === LEFT_OF[cameraWall]) return 'left';
  if (wall === RIGHT_OF[cameraWall]) return 'right';
  return 'front';
}

/** The plan wall for a reading wall word, given the wall the camera faces (`unclear` is null). */
export function planWallFor(readingWall: OpeningV3['wall'], cameraWall: WallSide): WallSide | null {
  switch (readingWall) {
    case 'back':
      return cameraWall;
    case 'left':
      return LEFT_OF[cameraWall];
    case 'right':
      return RIGHT_OF[cameraWall];
    case 'front':
      return OPPOSITE[cameraWall];
    default:
      return null;
  }
}

/** Horizontal position words as image fractions (a convention, used only when there is no box). */
const HORIZONTAL_FRACTION = { left: 0.2, centre: 0.5, right: 0.8 } as const;

/** The opening's centre as a 0 to 1 fraction of the image width: the box centre, else the word. */
export function imageFraction(op: Pick<OpeningV3, 'box' | 'horizontal'>): number {
  if (op.box) return (op.box[0]! + op.box[2]!) / 2;
  return HORIZONTAL_FRACTION[op.horizontal];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * The opening centre as a fraction along the plan wall from its start (north and south walls start
 * at the west end, east and west walls at the north end). A rough guess by design:
 * - back wall: image left to right runs along the wall as the camera sees it;
 * - left wall: image x from 0 (near the camera) to 0.5 (the far corner with the back wall);
 * - right wall: image x from 1 (near) to 0.5 (far);
 * - front wall (behind the camera, not in the photo): the middle.
 */
export function fractionAlongWall(x: number, wall: WallSide, cameraWall: WallSide): number {
  const rel = relationOf(wall, cameraWall);
  if (rel === 'front') return 0.5;
  if (rel === 'back') {
    // Facing north or east the wall's start is on the image left; facing south or west, on the right.
    return cameraWall === 'north' || cameraWall === 'east' ? clamp01(x) : clamp01(1 - x);
  }
  const fromBack = rel === 'left' ? 1 - clamp01(x / 0.5) : 1 - clamp01((1 - x) / 0.5);
  // The side wall's start touches the back wall when the camera faces north or west.
  return cameraWall === 'north' || cameraWall === 'west' ? fromBack : 1 - fromBack;
}

// ---- result ---------------------------------------------------------------------------------------

export interface ApproximateSceneOutput {
  /** Stored as v2 (as every saved scene, D-TB-58). */
  scene: DesignSceneV2;
  validation: ValidationReport;
  placed: string[];
  not_placed: string[];
  /** T2-7b: concept pieces (`concept-0`) placed and not placed; empty without a concept. */
  concept_placed: string[];
  concept_not_placed: string[];
  /** T2-7b: reading furniture refs left out because a concept piece of that category took its place. */
  replaced: string[];
}

/**
 * T2-7b: the chosen concept's pieces. `replace` (any preservation but strict) lets a concept piece
 * take the place of the reading's piece of the same category, so the room gets one bed, the
 * concept's. With `replace` false (strict: the furniture stays) a concept piece is only added for a
 * category the member's included reading furniture does not already hold.
 */
export interface ConceptFurniture {
  pieces: readonly ConceptPiece[];
  replace: boolean;
}

type Dimensions = ApproximateSceneRequest['dimensions'];

function checkDimensions(d: Dimensions | undefined | null): asserts d is Dimensions {
  if (!d || d.width_mm == null || d.depth_mm == null || d.ceiling_height_mm == null) {
    throw new FromPhotoError('dimensions_required');
  }
  for (const key of ['width_mm', 'depth_mm', 'ceiling_height_mm'] as const) {
    const v = d[key];
    const b = APPROXIMATE_ROOM_BOUNDS[key];
    if (!Number.isInteger(v) || v < b.min || v > b.max) {
      throw new FromPhotoError('dimensions_out_of_range', { field: key });
    }
  }
}

const wallLength = (wall: WallSide, W: number, D: number) =>
  wall === 'north' || wall === 'south' ? W : D;

/** Openings on one wall keep their guessed order; overlaps are slid apart with a 100 mm gap. */
const OPENING_GAP_MM = 100;

function layoutWall(
  items: { ref: string; centre: number; width: number }[],
  length: number,
): Map<string, number> {
  const sorted = [...items].sort((a, b) => a.centre - b.centre);
  const total = sorted.reduce((a, o) => a + o.width, 0) + OPENING_GAP_MM * (sorted.length - 1);
  if (total > length) {
    throw new FromPhotoError('wall_assignment_invalid', { analysis_ref: sorted.at(-1)!.ref });
  }
  const offsets = sorted.map((o) =>
    Math.min(length - o.width, Math.max(0, Math.round(o.centre - o.width / 2))),
  );
  // Forward pass: keep the gap after each opening; backward pass: keep everything inside the wall.
  for (let i = 1; i < offsets.length; i++) {
    const min = offsets[i - 1]! + sorted[i - 1]!.width + OPENING_GAP_MM;
    if (offsets[i]! < min) offsets[i] = min;
  }
  for (let i = offsets.length - 1; i >= 0; i--) {
    const max =
      i === offsets.length - 1
        ? length - sorted[i]!.width
        : offsets[i + 1]! - OPENING_GAP_MM - sorted[i]!.width;
    if (offsets[i]! > max) offsets[i] = max;
  }
  if (offsets.some((o) => o < 0)) {
    throw new FromPhotoError('wall_assignment_invalid', { analysis_ref: sorted[0]!.ref });
  }
  return new Map(sorted.map((o, i) => [o.ref, offsets[i]!]));
}

// ---- furniture ------------------------------------------------------------------------------------

const ROTATION: Record<WallSide, number> = { north: 0, east: 90, south: 180, west: 270 };
const STEP_MM = 150;

/** Candidate poses, best first: against each wall (centred, then stepping out), then the middle. */
function candidatePoses(obj: SceneObject, W: number, D: number, wallOrder: WallSide[]) {
  const poses: { x: number; y: number; rotation: number }[] = [];
  const centreFirst = (len: number, span: number) => {
    const lo = span / 2;
    const hi = len - span / 2;
    if (hi < lo) return [];
    const mid = len / 2;
    const out = [mid];
    for (let d = STEP_MM; mid - d >= lo || mid + d <= hi; d += STEP_MM) {
      if (mid - d >= lo) out.push(mid - d);
      if (mid + d <= hi) out.push(mid + d);
    }
    return out;
  };
  const middleFirst = obj.category === 'rug' || obj.category === 'coffee_table';
  if (middleFirst) poses.push({ x: W / 2, y: D / 2, rotation: 0 });
  for (const wall of wallOrder) {
    const len = wallLength(wall, W, D);
    for (const t of centreFirst(len, obj.width_mm)) {
      const inset = obj.depth_mm / 2;
      const p =
        wall === 'north'
          ? { x: t, y: inset }
          : wall === 'south'
            ? { x: t, y: D - inset }
            : wall === 'west'
              ? { x: inset, y: t }
              : { x: W - inset, y: t };
      poses.push({ ...p, rotation: ROTATION[wall] });
    }
  }
  if (!middleFirst) poses.push({ x: W / 2, y: D / 2, rotation: 0 });
  return poses;
}

function tryPlace(
  scene: DesignSceneV2,
  item: LibraryItem,
  id: string,
  baselineErrors: number,
  label?: string,
): DesignSceneV2 | null {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const fromLibrary = objectFromLibrary(item.id, id, 0, 0);
  const base = label ? { ...fromLibrary, label } : fromLibrary;
  // Walls without a door first, longest first (the same idea as the layout tool).
  const doorWalls = new Set(
    scene.room.openings.filter((o) => o.kind === 'door').map((o) => o.wall),
  );
  const wallOrder = (['north', 'east', 'south', 'west'] as WallSide[]).sort((a, b) => {
    const da = doorWalls.has(a) ? 1 : 0;
    const db = doorWalls.has(b) ? 1 : 0;
    return da - db || wallLength(b, W, D) - wallLength(a, W, D);
  });
  const others = scene.objects.filter((o) => !o.floor_layer).map(footprint);
  for (const pose of candidatePoses(base, W, D, wallOrder)) {
    const obj: SceneObject = {
      ...base,
      x_mm: Math.round(pose.x),
      y_mm: Math.round(pose.y),
      rotation_deg: pose.rotation,
    };
    const poly = footprint(obj);
    if (!polygonInsideRect(poly, W, D)) continue;
    if (!obj.floor_layer && others.some((o) => overlaps(poly, o))) continue;
    const trial: DesignSceneV2 = { ...scene, objects: [...scene.objects, obj] };
    // The validator decides: a pose is accepted only if it adds no error (collisions, door swing,
    // access rules). Warnings are kept and shown in the room designer.
    const out = validateTool({ scene: trial, brief: EMPTY_BRIEF, memberText: '' });
    if (out.status === 'ok' && out.result.errors <= baselineErrors) return trial;
  }
  return null;
}

const EMPTY_BRIEF = {} as Parameters<typeof validateTool>[0]['brief'];

// ---- the builder ----------------------------------------------------------------------------------

/**
 * Builds the approximate room. Throws `FromPhotoError` for missing or out-of-range sizes, an opening
 * that cannot fit its wall, or a scene that fails validation. Readiness is `concept_only` whenever any
 * size is unconfirmed (always, unless the member confirmed on site and no opening was included).
 */
export function approximateSceneFromPhoto(
  // AI3-11: only the windows, doors and furniture are read, so the typed-room flow passes those alone.
  reading: Pick<RoomReadingV3, 'windows' | 'doors' | 'furniture'>,
  request: Pick<
    ApproximateSceneRequest,
    'name' | 'room_type' | 'camera_wall' | 'openings' | 'furniture' | 'on_site_confirmed'
  > & { dimensions?: Dimensions | null },
  library: readonly LibraryItem[] = DEMO_LIBRARY,
  concept?: ConceptFurniture,
): ApproximateSceneOutput {
  checkDimensions(request.dimensions);
  const d = request.dimensions;
  const onSite = request.on_site_confirmed === true;
  // Sizes: what the member typed. On-site confirmation turns the source into a tape reading.
  const sized = (v: number) =>
    onSite
      ? measurement(v, 'tape', { onSite: true, note: 'Measured on site by you.' })
      : measurement(v, 'typed_by_user', { note: TYPED_SIZE_NOTE });
  const v1 = createBlankScene({
    name: request.name,
    roomType: request.room_type,
    width: sized(d.width_mm),
    depth: sized(d.depth_mm),
    ceilingHeight: sized(d.ceiling_height_mm),
    origin: { kind: 'from_photo', idea_id: null, strategy: FROM_PHOTO_STRATEGY },
  });
  // No image or file reference: the blank scene has a default wall finish only.
  let scene: DesignSceneV2 = upgradeScene(v1);
  const W = d.width_mm;
  const D = d.depth_mm;

  // Openings.
  const byRef = new Map<string, OpeningV3>();
  reading.windows.slice(0, 8).forEach((o, i) => byRef.set(`window-${i}`, o));
  reading.doors.slice(0, 6).forEach((o, i) => byRef.set(`door-${i}`, o));
  const chosen: { ref: string; op: OpeningV3; wall: WallSide }[] = [];
  const seenRefs = new Set<string>();
  for (const pick of request.openings) {
    if (seenRefs.has(pick.analysis_ref)) {
      throw new FromPhotoError('wall_assignment_invalid', { analysis_ref: pick.analysis_ref });
    }
    seenRefs.add(pick.analysis_ref);
    if (!pick.include || pick.wall === 'not_in_room') continue;
    const op = byRef.get(pick.analysis_ref);
    if (!op)
      throw new FromPhotoError('wall_assignment_invalid', { analysis_ref: pick.analysis_ref });
    chosen.push({ ref: pick.analysis_ref, op, wall: pick.wall });
  }
  const openings: Opening[] = [];
  for (const wall of ['north', 'east', 'south', 'west'] as WallSide[]) {
    const here = chosen.filter((c) => c.wall === wall);
    if (!here.length) continue;
    const len = wallLength(wall, W, D);
    const offsets = layoutWall(
      here.map((c) => ({
        ref: c.ref,
        width: TYPICAL_OPENINGS[c.op.kind].width_mm,
        centre: fractionAlongWall(imageFraction(c.op), wall, request.camera_wall) * len,
      })),
      len,
    );
    for (const c of here) {
      const t = TYPICAL_OPENINGS[c.op.kind];
      openings.push({
        id: c.ref,
        kind: t.kind,
        wall,
        offset_mm: offsets.get(c.ref)!,
        width: {
          value_mm: t.width_mm,
          state: 'estimated',
          source: 'assumed',
          uncertainty_mm: defaultUncertainty('assumed', t.width_mm),
          note: TYPICAL_SIZE_NOTE,
        },
        height_mm: Math.min(t.height_mm, d.ceiling_height_mm - t.sill_mm),
        sill_mm: Math.min(t.sill_mm, Math.max(0, d.ceiling_height_mm - t.height_mm)),
        swing: t.swing,
      });
    }
  }
  // Keep the member's list order (windows then doors as they picked them).
  const order = new Map(request.openings.map((o, i) => [o.analysis_ref, i]));
  openings.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  scene = { ...scene, room: { ...scene.room, openings } };

  const baseline = validateTool({ scene, brief: EMPTY_BRIEF, memberText: '' });
  if (baseline.status !== 'ok') throw new FromPhotoError('could_not_build');
  const baselineErrors = baseline.result.errors;
  if (baselineErrors > 0) {
    throw new FromPhotoError('could_not_build', {
      issues: baseline.result.findings
        .filter((f) => f.severity === 'error')
        .map((f) => ({ rule_id: f.rule_id, message: f.message })),
    });
  }

  // T2-7b: the included reading pieces by category, to decide which concept pieces go in.
  const readingCategory = (ref: string): FurnitureCategory | null => {
    const m = /^furniture-(\d+)$/.exec(ref);
    const f = m ? reading.furniture[Number(m[1])] : undefined;
    return f ? furnitureCategoryFor(f.category) : null;
  };
  const readingHas = new Set(
    request.furniture
      .filter((p) => p.include)
      .map((p) => readingCategory(p.analysis_ref))
      .filter((c): c is FurnitureCategory => c !== null),
  );
  const conceptPlaced: string[] = [];
  const conceptNotPlaced: string[] = [];
  const conceptTook = new Set<FurnitureCategory>();
  // Concept pieces go in first: they are the design the member chose.
  for (const piece of concept?.pieces ?? []) {
    if (!piece.category || !piece.item) {
      conceptNotPlaced.push(piece.ref);
      continue;
    }
    // Strict: the member's own piece of this category stays; the concept piece is not added.
    if (!concept!.replace && readingHas.has(piece.category)) {
      conceptNotPlaced.push(piece.ref);
      continue;
    }
    const next = tryPlace(scene, piece.item, piece.ref, baselineErrors, conceptLabel(piece));
    if (next) {
      scene = next;
      conceptPlaced.push(piece.ref);
      conceptTook.add(piece.category);
    } else {
      conceptNotPlaced.push(piece.ref);
    }
  }

  // Furniture: the first demo piece of each included category, placed only where it fits.
  const placed: string[] = [];
  const notPlaced: string[] = [];
  const replaced: string[] = [];
  const furnitureSeen = new Set<string>();
  for (const pick of request.furniture) {
    if (!pick.include || furnitureSeen.has(pick.analysis_ref)) continue;
    furnitureSeen.add(pick.analysis_ref);
    const m = /^furniture-(\d+)$/.exec(pick.analysis_ref);
    const f = m ? reading.furniture[Number(m[1])] : undefined;
    if (!f) {
      notPlaced.push(pick.analysis_ref);
      continue;
    }
    const category = furnitureCategoryFor(f.category);
    if (category && concept?.replace && conceptTook.has(category)) {
      replaced.push(pick.analysis_ref);
      continue;
    }
    const item = category ? library.find((l) => l.category === category) : undefined;
    if (!item) {
      notPlaced.push(pick.analysis_ref);
      continue;
    }
    const next = tryPlace(scene, item, pick.analysis_ref, baselineErrors);
    if (next) {
      scene = next;
      placed.push(pick.analysis_ref);
    } else {
      notPlaced.push(pick.analysis_ref);
    }
  }

  const final = validateTool({ scene, brief: EMPTY_BRIEF, memberText: '' });
  if (final.status !== 'ok' || final.result.errors > 0) {
    throw new FromPhotoError('could_not_build');
  }
  const validation = final.result;
  const anyUnconfirmed = !onSite || openings.length > 0;
  if (anyUnconfirmed && validation.readiness !== 'concept_only') {
    // A scene from a photo with any unconfirmed size is never more than a concept.
    throw new FromPhotoError('could_not_build', { reason: 'readiness' });
  }
  return {
    scene,
    validation,
    placed,
    not_placed: notPlaced,
    concept_placed: conceptPlaced,
    concept_not_placed: conceptNotPlaced,
    replaced,
  };
}

/** True while the room designer must show "Approximate layout from a photo" (ARD 11). */
export function isApproximateFromPhoto(scene: {
  origin: { kind: string };
  room: { width: { state: string }; depth: { state: string }; ceiling_height: { state: string } };
}): boolean {
  if (scene.origin.kind !== 'from_photo') return false;
  const confirmed = (s: string) => s === 'site_verified' || s === 'calibrated';
  return !(
    confirmed(scene.room.width.state) &&
    confirmed(scene.room.depth.state) &&
    confirmed(scene.room.ceiling_height.state)
  );
}
