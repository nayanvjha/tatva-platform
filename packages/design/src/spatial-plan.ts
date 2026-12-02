import type {
  DesignSceneAny,
  DesignSceneV2,
  FurnitureCategory,
  LibraryItem,
  OpeningV3,
  RoomType,
  SceneObject,
  SpatialPlanOpening,
  ValidationReport,
  WallSide,
} from '@tatva/contracts';
import { conceptPieces, type ConceptPiece } from './from-concept';
import { approximateSceneFromPhoto, relationOf } from './from-photo';
import { footprint } from './geometry';
import { DEMO_LIBRARY } from './library';
import { upgradeScene } from './outline';
import type { ClearanceLine } from './clearance-lines';

/**
 * AI3-11 (TATVA-DOCS/43-TATVA-AI-3, "Dimensions-first spatial flow"): the engine steps of the
 * `spatial_plan` workflow. Nothing here is a second scene model or a second placer:
 * - the room is built by the ARD 11 typed-room builder (`approximateSceneFromPhoto`) with no photo
 *   reading: no reading furniture, and each door or window the member names centred on its wall;
 * - the furniture comes from the brief's own words through the T2-7b matcher (`conceptPieces`), sized
 *   from the demo templates and placed only where the validator adds no error;
 * - the clearances are `clearanceLines` (T2-7c) on that scene;
 * - the layout words are read from the scene's positions, so a concept picture can follow the plan.
 * Pure and deterministic: the same input gives the same scene, lines and words. No number is read
 * from anything but the member's typed sizes and the templates.
 */

/** `origin.strategy` of a room made from typed sizes alone (origin kind `blank`: no photo, no idea). */
export const TYPED_ROOM_STRATEGY = 'typed_sizes' as const;

export const TYPED_ROOM_SIZE_NOTE = 'Typed by you, not measured.';
export const TYPED_ROOM_OPENING_NOTE =
  'Typical size, please check. Placed in the middle of the wall you chose.';

/** Image x fraction that puts an opening in the middle of its wall when the camera faces north. */
const CENTRE_X: Record<'back' | 'left' | 'right' | 'front', number> = {
  back: 0.5,
  left: 0.25,
  right: 0.75,
  front: 0.5,
};
const CAMERA: WallSide = 'north';

export interface TypedRoomInput {
  name: string;
  room_type: RoomType;
  dimensions: { width_mm: number; depth_mm: number; ceiling_height_mm: number };
  on_site_confirmed: boolean;
  openings: readonly SpatialPlanOpening[];
  /** The brief's furniture, one piece a line, in the member's words. */
  furniture: readonly string[];
  /** A style slug to prefer among the templates; null for the first template of a category. */
  style_slug?: string | null;
}

export interface TypedRoomOutput {
  scene: DesignSceneV2;
  validation: ValidationReport;
  pieces: ConceptPiece[];
  placed: string[];
  not_placed: string[];
}

/**
 * Builds the room from typed sizes. Throws `FromPhotoError` exactly as the ARD 11 route does
 * (missing or out-of-range sizes, openings that do not fit a wall, a scene that fails validation).
 */
export function typedRoomScene(
  input: TypedRoomInput,
  library: readonly LibraryItem[] = DEMO_LIBRARY,
): TypedRoomOutput {
  const windows: OpeningV3[] = [];
  const doors: OpeningV3[] = [];
  const openings: { analysis_ref: string; wall: WallSide; include: boolean }[] = [];
  for (const o of input.openings) {
    const rel = relationOf(o.wall, CAMERA);
    const x = CENTRE_X[rel];
    const op: OpeningV3 = {
      kind: o.kind,
      wall: rel,
      horizontal: 'centre',
      box: [x - 0.05, 0.3, x + 0.05, 0.7],
      covering: null,
      confidence: { level: 'high', score: 0.9 },
    };
    const list = o.kind === 'door' ? doors : windows;
    if (list.length >= (o.kind === 'door' ? 6 : 8)) continue;
    list.push(op);
    openings.push({
      analysis_ref: `${o.kind}-${list.length - 1}`,
      wall: o.wall,
      include: true,
    });
  }
  const pieces = conceptPieces(input.furniture, input.room_type, input.style_slug ?? null, library);
  const built = approximateSceneFromPhoto(
    { windows, doors, furniture: [] },
    {
      name: input.name,
      room_type: input.room_type,
      camera_wall: CAMERA,
      openings,
      furniture: [],
      on_site_confirmed: input.on_site_confirmed,
      dimensions: input.dimensions,
    },
    library,
    { pieces, replace: true },
  );
  // No photo is behind this room: say so in its origin and notes (sizes and positions unchanged).
  const typedNote = <T extends { note?: string | null }>(m: T): T =>
    input.on_site_confirmed ? m : { ...m, note: TYPED_ROOM_SIZE_NOTE };
  const room = built.scene.room;
  const scene: DesignSceneV2 = {
    ...built.scene,
    origin: { kind: 'blank', idea_id: null, strategy: TYPED_ROOM_STRATEGY },
    room: {
      ...room,
      width: typedNote(room.width),
      depth: typedNote(room.depth),
      ceiling_height: typedNote(room.ceiling_height),
      openings: room.openings.map((op) => ({
        ...op,
        width: { ...op.width, note: TYPED_ROOM_OPENING_NOTE },
      })),
    },
  };
  return {
    scene,
    validation: built.validation,
    pieces,
    placed: built.concept_placed,
    not_placed: built.concept_not_placed,
  };
}

// ---- layout in words -----------------------------------------------------------------------------

const OPPOSITE: Record<WallSide, WallSide> = {
  north: 'south',
  south: 'north',
  east: 'west',
  west: 'east',
};
const ROTATION_WALL: Record<number, WallSide> = {
  0: 'north',
  90: 'east',
  180: 'south',
  270: 'west',
};

/** A piece whose back is within this of a wall stands against it (a reading tolerance, not a rule). */
export const AGAINST_WALL_MM = 150;

/** The point lies inside the footprint's bounding box (enough to say the middle is taken). */
function covers(poly: readonly { x: number; y: number }[], x: number, y: number): boolean {
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  return x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys);
}

const PIECE_WORD: Record<FurnitureCategory, string> = {
  bed: 'bed',
  wardrobe: 'wardrobe',
  side_table: 'side table',
  desk: 'desk',
  chair: 'chair',
  dresser: 'dresser',
  bench: 'bench',
  sofa: 'sofa',
  coffee_table: 'coffee table',
  tv_unit: 'TV unit',
  rug: 'rug',
  other: 'piece',
};

const ROOM_WORD: Partial<Record<RoomType, string>> = {
  living: 'living room',
  dining: 'dining room',
  kids_bedroom: "children's bedroom",
  other: 'room',
};

export function roomWord(t: RoomType): string {
  return ROOM_WORD[t] ?? t.replace(/_/g, ' ');
}

const pieceWord = (c: FurnitureCategory | null) => (c ? PIECE_WORD[c] : 'piece');

/** The viewer's frame: `u` 0 (left) to 1 (right), `v` 0 (near) to 1 (far), facing `facing`. */
function frame(facing: WallSide, W: number, D: number) {
  return (x: number, y: number): { u: number; v: number } => {
    switch (facing) {
      case 'north':
        return { u: x / W, v: 1 - y / D };
      case 'south':
        return { u: 1 - x / W, v: y / D };
      case 'east':
        return { u: y / D, v: x / W };
      case 'west':
        return { u: 1 - y / D, v: 1 - x / W };
    }
  };
}

const third = (t: number) => (t < 1 / 3 ? 0 : t > 2 / 3 ? 2 : 1);
const ACROSS = ['towards the left', 'in the middle', 'towards the right'] as const;
const ALONG = ['near the viewer', 'halfway along', 'at the far end'] as const;
const WALL_WORDS = {
  back: 'the far wall',
  left: 'the left wall',
  right: 'the right wall',
  front: 'the wall behind the viewer',
} as const;

function wallPlace(wall: WallSide, facing: WallSide, at: { u: number; v: number }): string {
  const rel = relationOf(wall, facing);
  const where = rel === 'left' || rel === 'right' ? ALONG[third(at.v)] : ACROSS[third(at.u)];
  return `${WALL_WORDS[rel]}, ${where}`;
}

/** The wall a piece's back faces and how far it is from it (rotation 0 backs onto the north wall). */
function backWall(o: SceneObject, W: number, D: number): { wall: WallSide; gap: number } | null {
  const rot = ((Math.round(o.rotation_deg) % 360) + 360) % 360;
  const wall = ROTATION_WALL[rot];
  if (!wall) return null;
  const half = o.depth_mm / 2;
  const gap =
    wall === 'north'
      ? o.y_mm - half
      : wall === 'south'
        ? D - (o.y_mm + half)
        : wall === 'west'
          ? o.x_mm - half
          : W - (o.x_mm + half);
  return { wall, gap };
}

export interface LayoutDescription {
  /** The wall the viewer faces: standing at the first door, else at the south wall facing north. */
  facing: WallSide;
  /** Plain sentences in a fixed order: the room, the openings, then each piece in scene order. */
  lines: string[];
}

/**
 * The plan's layout in words, from the stored positions only (no number, no member text): where
 * each door, window and piece is, as seen by someone standing at the door. A concept picture is
 * asked to follow these words; the words never claim a size.
 */
export function layoutDescription(input: DesignSceneAny, roomType: RoomType): LayoutDescription {
  const scene = upgradeScene(input);
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const door = scene.room.openings.find((o) => o.kind === 'door') ?? null;
  const facing: WallSide = door ? OPPOSITE[door.wall] : 'north';
  const at = frame(facing, W, D);
  const wide = facing === 'north' || facing === 'south' ? W : D;
  const deep = facing === 'north' || facing === 'south' ? D : W;
  const ratio = deep / wide;
  const shape =
    ratio > 1.4
      ? 'much deeper than it is wide'
      : ratio > 1.1
        ? 'a little deeper than it is wide'
        : ratio < 1 / 1.4
          ? 'much wider than it is deep'
          : ratio < 1 / 1.1
            ? 'a little wider than it is deep'
            : 'about as deep as it is wide';
  const lines: string[] = [
    `A ${roomWord(roomType)}, ${shape}, seen from ${door ? 'the doorway' : 'one end of the room'}.`,
  ];

  for (const op of scene.room.openings) {
    const mid = op.offset_mm + op.width.value_mm / 2;
    const point =
      op.wall === 'north'
        ? { x: mid, y: 0 }
        : op.wall === 'south'
          ? { x: mid, y: D }
          : op.wall === 'west'
            ? { x: 0, y: mid }
            : { x: W, y: mid };
    const place = wallPlace(op.wall, facing, at(point.x, point.y));
    const what = op === door ? 'The door' : op.kind === 'door' ? 'Another door' : 'A window';
    lines.push(`${what} is on ${place}.`);
  }

  let centreTaken = false;
  for (const o of scene.objects) {
    const word = pieceWord(o.category);
    const pos = at(o.x_mm, o.y_mm);
    const back = backWall(o, W, D);
    if (!o.floor_layer && covers(footprint(o), W / 2, D / 2)) centreTaken = true;
    if (back && back.gap <= AGAINST_WALL_MM) {
      const place = wallPlace(back.wall, facing, pos);
      lines.push(
        o.category === 'bed'
          ? `The bed has its headboard against ${place}, with open floor at its foot.`
          : `The ${word} stands against ${place}.`,
      );
    } else {
      const where = `${ALONG[third(pos.v)]}, ${ACROSS[third(pos.u)]}`.replace(
        'halfway along, in the middle',
        'in the middle of the room',
      );
      lines.push(
        o.floor_layer ? `The ${word} lies on the floor, ${where}.` : `The ${word} stands ${where}.`,
      );
    }
  }
  if (!centreTaken && scene.objects.length > 0) lines.push('The middle of the floor is left open.');
  return { facing, lines: lines.slice(0, 12) };
}

// ---- the engine's explanation --------------------------------------------------------------------

export interface SpatialPlanFinding {
  /** `line-1` to `line-3`, in the order of the clearance lines. */
  id: string;
  text: string;
}

/**
 * The engine's own words for each clearance line (the phone's T2-7c wording), the text a
 * `spatial_explain` call may reword. Its numbers are the measured gaps, so the hook can check that a
 * rewording adds none. No rule figure is given (the rule values are unverified assumptions).
 */
export function spatialPlanFindings(
  lines: readonly Pick<
    ClearanceLine,
    'kind' | 'category' | 'measured_mm' | 'at_least' | 'verdict' | 'estimate'
  >[],
): SpatialPlanFinding[] {
  return lines.map((l, i) => {
    const verdict = l.verdict;
    const gap =
      l.measured_mm === null ? '' : `${l.at_least ? 'at least' : 'about'} ${l.measured_mm} mm`;
    const piece = pieceWord(l.category);
    let line: string;
    switch (l.kind) {
      case 'walkway':
        line =
          l.verdict === 'fine'
            ? 'Walkway from the door: reaches every piece, fine'
            : l.category
              ? `Walkway from the door: does not reach the ${piece}, tight`
              : 'Walkway from the door: no clear way in, tight';
        break;
      case 'bed_side':
        line = `Beside the bed: ${gap}, ${verdict}`;
        break;
      case 'bed_foot':
        line = `At the foot of the bed: ${gap}, ${verdict}`;
        break;
      case 'sofa_table':
        line = `Sofa to coffee table: ${gap}, ${verdict}`;
        break;
      default:
        line = `In front of the ${piece}: ${gap}, ${verdict}`;
    }
    return { id: `line-${i + 1}`, text: `${line}${l.estimate ? ' (estimate)' : ''}.` };
  });
}

/** The `spatial_explain` request text: one `Finding <id>: <engine words>` line per finding (SI-008). */
export function spatialPlanExplainUserText(findings: readonly SpatialPlanFinding[]): string {
  return findings.map((f) => `Finding ${f.id}: ${f.text}`).join('\n');
}
