import { z } from 'zod';
import { AiRunStatus, RoomAnalysis } from './ai';
import { RoomType } from './portfolio';

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const TagSlug = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/**
 * EC-008 room photos and room findings (home design ecosystem Prompt 008). A room is a photo set of
 * up to 5 photos, one the "Main view", saved after checks that need no AI (D-EC-0801). A reading of
 * the set adds findings beside the existing `RoomAnalysis` output (walls in view, doors and windows,
 * surface materials, a confidence word per item), kept in their own record so installed app builds
 * keep reading the old output (D-EC-0803). Nothing here is a measurement (D-EC-0805).
 */

/** Most photos in one room (spec EC-R-02); the setting `rooms.photo_sets` may lower it. */
export const ROOM_PHOTOS_MAX = 5;

/** `rooms.photo_sets` (seed 041, PROPOSED): most photos, and the low-resolution long edge in pixels. */
export const RoomPhotoSetsSetting = z
  .object({
    max_photos: z.number().int().min(1).max(ROOM_PHOTOS_MAX),
    min_long_edge_px: z.number().int().min(320).max(4096),
  })
  .strict();
export type RoomPhotoSetsSetting = z.infer<typeof RoomPhotoSetsSetting>;

/** A server check that needs no AI. A warning, never a refusal (D-EC-0802). */
export const RoomPhotoSetWarning = z.enum(['low_resolution']);
export type RoomPhotoSetWarning = z.infer<typeof RoomPhotoSetWarning>;

export const RoomPhotoSetPhoto = z
  .object({
    file_id: id,
    position: z.number().int().min(0).max(4),
    is_main: z.boolean(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    warnings: z.array(RoomPhotoSetWarning).max(1),
  })
  .strict();
export type RoomPhotoSetPhoto = z.infer<typeof RoomPhotoSetPhoto>;

/** `GET /rooms/photo-sets/{id}`. Photos in order; exactly one is the main view. */
export const RoomPhotoSet = z
  .object({
    id,
    photos: z.array(RoomPhotoSetPhoto).min(1).max(ROOM_PHOTOS_MAX),
    reading_run_id: id.nullable(),
    created_at: isoInstant,
  })
  .strict();
export type RoomPhotoSet = z.infer<typeof RoomPhotoSet>;

export const RoomPhotoSetList = z.object({ items: z.array(RoomPhotoSet).max(20) }).strict();
export type RoomPhotoSetList = z.infer<typeof RoomPhotoSetList>;

/** `POST /rooms/photo-sets`: `ai_input` files the person uploaded; the main view defaults to the first. */
export const CreateRoomPhotoSet = z
  .object({
    file_ids: z.array(id).min(1).max(ROOM_PHOTOS_MAX),
    main_file_id: id.optional(),
  })
  .strict()
  .refine((v) => new Set(v.file_ids).size === v.file_ids.length, { message: 'no repeats' })
  .refine((v) => !v.main_file_id || v.file_ids.includes(v.main_file_id), {
    message: 'the main view is one of the photos',
  });
export type CreateRoomPhotoSet = z.infer<typeof CreateRoomPhotoSet>;

/** `POST /rooms/photo-sets/{id}/photos`: one more photo. */
export const AddRoomPhoto = z.object({ file_id: id }).strict();
export type AddRoomPhoto = z.infer<typeof AddRoomPhoto>;

/** `PATCH /rooms/photo-sets/{id}`: choose another main view. */
export const PatchRoomPhotoSet = z.object({ main_file_id: id }).strict();
export type PatchRoomPhotoSet = z.infer<typeof PatchRoomPhotoSet>;

/** `POST /rooms/photo-sets/{id}/reading` body; answers 202 `AiRun`. Every photo must have passed its photo check. */
export const CreateRoomReading = z.object({ accept_warnings: z.boolean().optional() }).strict();
export type CreateRoomReading = z.infer<typeof CreateRoomReading>;

/** A confidence word, never a percentage (D-EC-0804). */
export const FindingConfidence = z.enum(['high', 'medium', 'low']);
export type FindingConfidence = z.infer<typeof FindingConfidence>;

export const RoomOpeningKind = z.enum(['door', 'window', 'archway', 'balcony_door', 'ventilator']);
export type RoomOpeningKind = z.infer<typeof RoomOpeningKind>;

export const RoomSurface = z.enum(['floor', 'wall', 'ceiling', 'countertop', 'furniture']);
export type RoomSurface = z.infer<typeof RoomSurface>;

export const WallsVisible = z.enum(['one', 'two', 'three', 'four', 'unclear']);
export type WallsVisible = z.infer<typeof WallsVisible>;

/** What a reading saw beyond `RoomAnalysis`. One opening item per door or window seen. */
export const RoomFindingDetails = z
  .object({
    walls_visible: WallsVisible,
    openings: z
      .array(z.object({ kind: RoomOpeningKind, confidence: FindingConfidence }).strict())
      .max(10),
    materials: z
      .array(
        z
          .object({ surface: RoomSurface, material: TagSlug, confidence: FindingConfidence })
          .strict(),
      )
      .max(6),
    furniture: z.array(z.object({ slug: TagSlug, confidence: FindingConfidence }).strict()).max(12),
    lighting: z.array(z.object({ slug: TagSlug, confidence: FindingConfidence }).strict()).max(3),
  })
  .strict();
export type RoomFindingDetails = z.infer<typeof RoomFindingDetails>;

/** The p2 model answer: `RoomAnalysis` plus `details`. The worker stores `details` apart (D-EC-0803). */
export const RoomAnalysisV2 = RoomAnalysis.extend({ details: RoomFindingDetails }).strict();
export type RoomAnalysisV2 = z.infer<typeof RoomAnalysisV2>;

/** JSON schema of `RoomAnalysisV2`, stored for `room_analysis/p2` (seed 041; a test keeps them equal). */
export const ROOM_ANALYSIS_V2_JSON_SCHEMA = z.toJSONSchema(RoomAnalysisV2);

/** Where a reading came from. Never calibrated, never a measurement (D-EC-0805). */
export const RoomProvenance = z
  .object({
    source: z.literal('photos'),
    photo_count: z.number().int().min(1).max(ROOM_PHOTOS_MAX),
    calibrated: z.literal(false),
    measurements: z.literal('none'),
  })
  .strict();
export type RoomProvenance = z.infer<typeof RoomProvenance>;

const OpeningEdit = z.object({ kind: RoomOpeningKind }).strict();
const MaterialEdit = z.object({ surface: RoomSurface, material: TagSlug }).strict();

/** `PATCH /rooms/readings/{runId}`: the person's own corrections ("Not right?"), at least one field. */
export const PatchRoomFindings = z
  .object({
    walls_visible: WallsVisible.optional(),
    openings: z.array(OpeningEdit).max(10).optional(),
    materials: z.array(MaterialEdit).max(6).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field' });
export type PatchRoomFindings = z.infer<typeof PatchRoomFindings>;

// ---------------------------------------------------------------------------------------------
// ARD 05: room reading v3 (AI Room Design Engine prompt 05). A richer reading that is still free
// of measurements: positions are words and normalised boxes, confidence is a word with an internal
// score used only for ordering (never shown, D-EC-0804), and two reserved slots (segmentation,
// depth) stay null until a later version widens them. Installed app builds keep reading the v2
// `details` (derived from v3 by `deriveRoomFindings`) and the `RoomAnalysis` output.
// ---------------------------------------------------------------------------------------------

const unit = z.number().min(0).max(1);
const Hex = z.string().regex(/^#[0-9a-f]{6}$/);

/** The score range each confidence word covers: high 0.7 to 1, medium 0.4 to under 0.7, low under 0.4. */
export function confidenceBandMatches(level: FindingConfidence, score: number): boolean {
  if (level === 'high') return score >= 0.7;
  if (level === 'medium') return score >= 0.4 && score < 0.7;
  return score < 0.4;
}

/**
 * A confidence word plus an internal 0 to 1 score that orders items. Screens show the word only
 * ("Clearly visible", "Partly visible", "Guessed"), never the score or a percentage.
 */
export const ReadingConfidence = z
  .object({ level: FindingConfidence, score: unit })
  .strict()
  .refine((v) => confidenceBandMatches(v.level, v.score), { message: 'confidence_band' });
export type ReadingConfidence = z.infer<typeof ReadingConfidence>;

/**
 * A normalised box `[x1, y1, x2, y2]` on the main view, origin top left, each 0 to 1 and
 * `x1 < x2`, `y1 < y2`. Numbers only, so no unit can appear. An array of four (not a tuple) so the
 * stored JSON schema stays inside the validator's subset (decision register, 05).
 */
export const NormBox = z
  .array(unit)
  .length(4)
  .refine((b) => b[0]! < b[2]! && b[1]! < b[3]!, { message: 'box_range' });
export type NormBox = z.infer<typeof NormBox>;

export const ReadingSide = z.enum(['left', 'back', 'right', 'front']);
export type ReadingSide = z.infer<typeof ReadingSide>;
export const ReadingWallRef = z.enum(['left', 'back', 'right', 'front', 'unclear']);
export type ReadingWallRef = z.infer<typeof ReadingWallRef>;
export const SpaceImpression = z.enum(['compact', 'medium', 'spacious', 'unclear']);
export type SpaceImpression = z.infer<typeof SpaceImpression>;
export const ReadingHorizontal = z.enum(['left', 'centre', 'right']);
export type ReadingHorizontal = z.infer<typeof ReadingHorizontal>;
export const CeilingType = z.enum(['flat', 'false_ceiling', 'sloped', 'beamed', 'unclear']);
export type CeilingType = z.infer<typeof CeilingType>;
export const FloorFinish = z.enum(['matte', 'polished', 'unclear']);
export type FloorFinish = z.infer<typeof FloorFinish>;
/** Architectural features a reading may name (closed, so later prompts can rely on the words). */
export const ReadingFeature = z.enum([
  'loft',
  'niche',
  'column',
  'beam',
  'grille',
  'arch',
  'built_in_wardrobe',
  'pooja_unit',
  'ceiling_fan',
  'staircase',
  'skylight',
]);
export type ReadingFeature = z.infer<typeof ReadingFeature>;
export const FurnitureCondition = z.enum(['good', 'worn', 'unclear']);
export const LightSourceKind = z.enum([
  'window',
  'ceiling_light',
  'pendant',
  'lamp',
  'cove',
  'other',
]);
export type LightSourceKind = z.infer<typeof LightSourceKind>;
export const LightDirection = z.enum([
  'from_left',
  'from_right',
  'from_behind_camera',
  'from_ahead',
  'mixed',
  'none_visible',
]);
export type LightDirection = z.infer<typeof LightDirection>;
export const TimeOfDayGuess = z.enum(['day', 'evening', 'night', 'unclear']);
export const ReadingCameraHeight = z.enum(['low', 'eye_level', 'high']);
export type ReadingCameraHeight = z.infer<typeof ReadingCameraHeight>;
export const ReadingCameraLens = z.enum(['normal', 'wide']);
export const ReadingCameraPosition = z.enum(['centre', 'corner', 'doorway', 'unclear']);
export const ReadingRelation = z.enum([
  'left_of',
  'right_of',
  'in_front_of',
  'behind',
  'under',
  'on',
  'next_to',
  'facing',
]);

export const WallV3 = z
  .object({
    side: ReadingSide,
    visible: z.enum(['full', 'partial']),
    finish: TagSlug.nullable(),
    colour: Hex.nullable(),
    confidence: ReadingConfidence,
  })
  .strict();
export type WallV3 = z.infer<typeof WallV3>;

export const OpeningV3 = z
  .object({
    kind: RoomOpeningKind,
    wall: ReadingWallRef,
    horizontal: ReadingHorizontal,
    box: NormBox.nullable(),
    covering: TagSlug.nullable(),
    confidence: ReadingConfidence,
  })
  .strict();
export type OpeningV3 = z.infer<typeof OpeningV3>;

export const CeilingV3 = z
  .object({
    type: CeilingType,
    finish: TagSlug.nullable(),
    fixtures: z.array(TagSlug).max(4),
    confidence: ReadingConfidence,
  })
  .strict();
export const FloorV3 = z
  .object({
    material: TagSlug.nullable(),
    finish: FloorFinish,
    pattern: TagSlug.nullable(),
    confidence: ReadingConfidence,
  })
  .strict();
export const FeatureV3 = z
  .object({
    slug: ReadingFeature,
    wall: ReadingWallRef,
    box: NormBox.nullable(),
    confidence: ReadingConfidence,
  })
  .strict();
export const FurnitureV3 = z
  .object({
    category: TagSlug,
    material: TagSlug.nullable(),
    condition: FurnitureCondition,
    box: NormBox.nullable(),
    confidence: ReadingConfidence,
  })
  .strict();
export type FurnitureV3 = z.infer<typeof FurnitureV3>;
export const MaterialV3 = z
  .object({ surface: RoomSurface, material: TagSlug, confidence: ReadingConfidence })
  .strict();
export const LightingV3 = z
  .object({
    sources: z.array(z.object({ kind: LightSourceKind, box: NormBox.nullable() }).strict()).max(8),
    natural_light_direction: LightDirection,
    time_of_day_guess: TimeOfDayGuess,
    confidence: ReadingConfidence,
  })
  .strict();
export const CameraV3 = z
  .object({
    height: ReadingCameraHeight,
    lens: ReadingCameraLens,
    position: ReadingCameraPosition,
    /** A fraction of the image height, not a measurement; context only (no pixel check uses it). */
    horizon_y: unit.nullable(),
    confidence: ReadingConfidence,
  })
  .strict();
export const OcclusionV3 = z
  .object({ what: TagSlug, hides: TagSlug, box: NormBox.nullable() })
  .strict();
export const RelationV3 = z
  .object({ subject: TagSlug, relation: ReadingRelation, object: TagSlug })
  .strict();

/** The reading's own confidence per area; `partly_read` is 3 or more of these `low`. */
export const READING_FIELDS = [
  'room_type',
  'walls',
  'openings',
  'ceiling',
  'floor',
  'furniture',
  'lighting',
  'camera',
] as const;
export type ReadingField = (typeof READING_FIELDS)[number];
export const FieldConfidence = z
  .object({
    room_type: ReadingConfidence,
    walls: ReadingConfidence,
    openings: ReadingConfidence,
    ceiling: ReadingConfidence,
    floor: ReadingConfidence,
    furniture: ReadingConfidence,
    lighting: ReadingConfidence,
    camera: ReadingConfidence,
  })
  .strict();

/**
 * Reserved slots: v3 never fills them (typed null). Segmentation masks (prompt 09) and depth
 * (research) widen the type in a later version; a filled value is rejected now.
 */
export const ReadingExtensions = z.object({ segmentation: z.null(), depth: z.null() }).strict();

export const RoomReadingV3 = z
  .object({
    room_type_guess: RoomType.nullable(),
    space_impression: SpaceImpression,
    walls: z.array(WallV3).max(4),
    windows: z.array(OpeningV3).max(8),
    doors: z.array(OpeningV3).max(6),
    ceiling: CeilingV3,
    floor: FloorV3,
    features: z.array(FeatureV3).max(8),
    furniture: z.array(FurnitureV3).max(16),
    materials: z.array(MaterialV3).max(8),
    lighting: LightingV3,
    camera: CameraV3,
    occlusions: z.array(OcclusionV3).max(6),
    relationships: z.array(RelationV3).max(10),
    field_confidence: FieldConfidence,
    uncertainty_notes: z.array(z.string().max(140)).max(4),
    extensions: ReadingExtensions,
  })
  .strict();
export type RoomReadingV3 = z.infer<typeof RoomReadingV3>;

/** The p3 model answer: `RoomAnalysisV2` plus `v3`. The worker stores `v3` in `room_findings.analysis`. */
export const RoomAnalysisV3 = RoomAnalysisV2.extend({ v3: RoomReadingV3 }).strict();
export type RoomAnalysisV3 = z.infer<typeof RoomAnalysisV3>;

/** JSON schema of `RoomAnalysisV3`, stored for `room_analysis/p3` (seed 062; a test keeps them equal). */
export const ROOM_ANALYSIS_V3_JSON_SCHEMA = z.toJSONSchema(RoomAnalysisV3);

const WALLS_BY_COUNT: readonly WallsVisible[] = ['unclear', 'one', 'two', 'three', 'four'];
const LIGHT_SLUG: Partial<Record<LightSourceKind, string>> = {
  window: 'natural-light',
  ceiling_light: 'ceiling-light',
  pendant: 'pendant',
  lamp: 'floor-lamp',
  cove: 'cove',
};

/**
 * The v2 findings an installed app build reads, derived from a v3 reading: walls in view from the
 * count of walls, one opening per window and door (at most 10), materials, furniture slugs and
 * lighting slugs, each with its confidence word.
 */
export function deriveRoomFindings(v3: RoomReadingV3): RoomFindingDetails {
  const openings = [...v3.windows, ...v3.doors]
    .slice(0, 10)
    .map((o) => ({ kind: o.kind, confidence: o.confidence.level }));
  const furniture: RoomFindingDetails['furniture'] = [];
  for (const f of [...v3.furniture].sort((a, b) => b.confidence.score - a.confidence.score)) {
    if (furniture.length >= 12) break;
    if (!furniture.some((x) => x.slug === f.category))
      furniture.push({ slug: f.category, confidence: f.confidence.level });
  }
  const lighting: RoomFindingDetails['lighting'] = [];
  for (const s of v3.lighting.sources) {
    const slug = LIGHT_SLUG[s.kind];
    if (!slug || lighting.length >= 3 || lighting.some((l) => l.slug === slug)) continue;
    lighting.push({ slug, confidence: v3.lighting.confidence.level });
  }
  return {
    walls_visible: WALLS_BY_COUNT[Math.min(v3.walls.length, 4)]!,
    openings,
    materials: v3.materials.slice(0, 6).map((m) => ({
      surface: m.surface,
      material: m.material,
      confidence: m.confidence.level,
    })),
    furniture,
    lighting,
  };
}

// ---- edits ----------------------------------------------------------------------------------------

/** Wall finishes a person can pick for a wall (slugs, closed list). */
export const READING_WALL_FINISHES = [
  'paint',
  'wallpaper',
  'wood-panelling',
  'textured-plaster',
  'stone-cladding',
  'tile',
  'exposed-brick',
] as const;
export const ReadingWallFinish = z.enum(READING_WALL_FINISHES);
export type ReadingWallFinish = z.infer<typeof ReadingWallFinish>;

/** Floor materials a person can pick (slugs, closed list; Indian homes first). */
export const READING_FLOOR_MATERIALS = [
  'vitrified-tile',
  'ceramic-tile',
  'marble',
  'granite',
  'kota-stone',
  'terrazzo',
  'wood',
  'laminate',
  'stone',
  'polished-concrete',
  'carpet',
] as const;
export const ReadingFloorMaterial = z.enum(READING_FLOOR_MATERIALS);
export type ReadingFloorMaterial = z.infer<typeof ReadingFloorMaterial>;

/** The furniture a person can add (the seed 007 furniture vocabulary; the API checks it is active). */
export const READING_FURNITURE_CHOICES = [
  'sofa',
  'sectional',
  'armchair',
  'coffee-table',
  'side-table',
  'tv-unit',
  'dining-table',
  'dining-chair',
  'bed',
  'headboard',
  'wardrobe',
  'dresser',
  'bookshelf',
  'study-desk',
  'bar-stool',
  'bench',
  'console',
  'mandir-unit',
  'shoe-cabinet',
  'crockery-unit',
] as const;

const ReadingEditFields = {
  room_type: RoomType.nullable().optional(),
  space_impression: SpaceImpression.optional(),
  walls: z
    .array(z.object({ side: ReadingSide, finish: ReadingWallFinish.nullable() }).strict())
    .max(4)
    .optional(),
  floor: z.object({ material: ReadingFloorMaterial.nullable() }).strict().optional(),
  furniture: z
    .object({
      add: z.array(TagSlug).max(8).default([]),
      remove: z.array(TagSlug).max(16).default([]),
    })
    .strict()
    .optional(),
  camera: z.object({ height: ReadingCameraHeight }).strict().optional(),
};

/** The person's corrections to a v3 reading, stored in `room_findings.user_edits.v3`. */
export const RoomReadingV3Edits = z
  .object({ ...ReadingEditFields, edited_at: isoInstant.optional() })
  .strict();
export type RoomReadingV3Edits = z.infer<typeof RoomReadingV3Edits>;

/** `PATCH /workspace/projects/{id}/reading`: at least one field; merged into the stored edits. */
export const PatchWorkspaceReading = z
  .object(ReadingEditFields)
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field' });
export type PatchWorkspaceReading = z.infer<typeof PatchWorkspaceReading>;

/** Merges a patch into the stored edits: walls by side, furniture add and remove as sets. */
export function mergeReadingEdits(
  earlier: RoomReadingV3Edits,
  patch: PatchWorkspaceReading,
  at: string,
): RoomReadingV3Edits {
  const next: RoomReadingV3Edits = { ...earlier, edited_at: at };
  if (patch.room_type !== undefined) next.room_type = patch.room_type;
  if (patch.space_impression !== undefined) next.space_impression = patch.space_impression;
  if (patch.camera !== undefined) next.camera = patch.camera;
  if (patch.floor !== undefined) next.floor = patch.floor;
  if (patch.walls !== undefined) {
    const bySide = new Map((earlier.walls ?? []).map((w) => [w.side, w]));
    for (const w of patch.walls) bySide.set(w.side, w);
    next.walls = [...bySide.values()];
  }
  if (patch.furniture !== undefined) {
    const add = new Set(earlier.furniture?.add ?? []);
    const remove = new Set(earlier.furniture?.remove ?? []);
    for (const s of patch.furniture.add ?? []) {
      remove.delete(s);
      add.add(s);
    }
    for (const s of patch.furniture.remove ?? []) {
      add.delete(s);
      remove.add(s);
    }
    next.furniture = { add: [...add].slice(0, 8), remove: [...remove].slice(0, 16) };
  }
  return next;
}

/** The reading as the person sees it: the model's reading with their corrections applied. */
export function applyReadingEdits(
  v3: RoomReadingV3,
  edits: RoomReadingV3Edits | undefined,
): RoomReadingV3 {
  if (!edits) return v3;
  const out: RoomReadingV3 = { ...v3 };
  if (edits.room_type !== undefined) out.room_type_guess = edits.room_type;
  if (edits.space_impression) out.space_impression = edits.space_impression;
  if (edits.camera) out.camera = { ...v3.camera, height: edits.camera.height };
  if (edits.floor) out.floor = { ...v3.floor, material: edits.floor.material };
  if (edits.walls?.length) {
    out.walls = v3.walls.map((w) => {
      const e = edits.walls!.find((x) => x.side === w.side);
      return e ? { ...w, finish: e.finish } : w;
    });
  }
  if (edits.furniture) {
    const removed = new Set(edits.furniture.remove);
    const kept = v3.furniture.filter((f) => !removed.has(f.category));
    const added = edits.furniture.add
      .filter((s) => !kept.some((f) => f.category === s))
      .map((category): FurnitureV3 => ({
        category,
        material: null,
        condition: 'unclear',
        box: null,
        confidence: { level: 'high', score: 1 },
      }));
    out.furniture = [...kept, ...added].slice(0, 16);
  }
  return out;
}

// ---- words ----------------------------------------------------------------------------------------

/** Room words for the summary and the chips (English; both clients import them). */
export const READING_ROOM_LABELS: Record<RoomType, string> = {
  living: 'living room',
  bedroom: 'bedroom',
  master_bedroom: 'main bedroom',
  kids_bedroom: "children's bedroom",
  kitchen: 'kitchen',
  dining: 'dining room',
  bathroom: 'bathroom',
  balcony: 'balcony',
  study: 'study',
  pooja: 'pooja room',
  foyer: 'entrance',
  utility: 'utility room',
  other: 'room',
};

/** Slug words that are not just the slug with spaces. */
export const READING_SLUG_LABELS: Record<string, string> = {
  'tv-unit': 'TV unit',
  'mandir-unit': 'mandir unit',
  'kota-stone': 'Kota stone',
  'natural-light': 'daylight',
  false_ceiling: 'false ceiling',
  built_in_wardrobe: 'built-in wardrobe',
  pooja_unit: 'pooja unit',
  ceiling_fan: 'ceiling fan',
};

/**
 * A slug in words: the label map first, else dashes and underscores as spaces. Any part with a
 * digit is dropped, so no number reaches a screen from a slug.
 */
export function readingWord(slug: string): string {
  const known = READING_SLUG_LABELS[slug];
  if (known) return known;
  const words = slug
    .split(/[-_]/)
    .filter((w) => w.length > 0 && !/\d/.test(w))
    .join(' ');
  return words.length > 0 ? words : 'item';
}

export const READING_SPACE_LABELS: Record<SpaceImpression, string> = {
  compact: 'Feels compact',
  medium: 'Feels medium-sized',
  spacious: 'Feels spacious',
  unclear: 'Size hard to tell',
};
export const READING_SIDE_PHRASES: Record<ReadingWallRef, string> = {
  left: 'on the left',
  back: 'on the back wall',
  right: 'on the right',
  front: 'behind the camera',
  unclear: 'in view',
};
export const READING_WALL_NAMES: Record<ReadingSide, string> = {
  left: 'Left wall',
  back: 'Back wall',
  right: 'Right wall',
  front: 'Front wall',
};
export const READING_CEILING_LABELS: Record<CeilingType, string> = {
  flat: 'Flat ceiling',
  false_ceiling: 'False ceiling',
  sloped: 'Sloped ceiling',
  beamed: 'Ceiling with beams',
  unclear: 'Ceiling hard to see',
};
export const READING_LIGHT_LABELS: Record<LightDirection, string> = {
  from_left: 'Daylight from the left',
  from_right: 'Daylight from the right',
  from_behind_camera: 'Daylight from behind you',
  from_ahead: 'Daylight from ahead',
  mixed: 'Daylight from more than one side',
  none_visible: 'No daylight in view',
};
export const READING_CAMERA_HEIGHT_LABELS: Record<ReadingCameraHeight, string> = {
  low: 'close to the floor',
  eye_level: 'at eye level',
  high: 'looking down',
};
const POSITION_PHRASES: Record<z.infer<typeof ReadingCameraPosition>, string | null> = {
  centre: 'from the middle of the room',
  corner: 'from a corner',
  doorway: 'from the doorway',
  unclear: null,
};
export const READING_FIELD_LABELS: Record<ReadingField, string> = {
  room_type: 'the room type',
  walls: 'the walls',
  openings: 'the windows and doors',
  ceiling: 'the ceiling',
  floor: 'the floor',
  furniture: 'the furniture',
  lighting: 'the light',
  camera: 'the camera view',
};

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
/** A count in words ("two"); more than eight is "several". Never a digit. */
export function countWord(n: number): string {
  return COUNT_WORDS[n] ?? 'several';
}

const capital = (s: string) => (s.length > 0 ? s[0]!.toUpperCase() + s.slice(1) : s);
const listWords = (items: string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** Where a group of openings sits: one side's phrase, or "on more than one wall". */
function sidePhrase(items: readonly OpeningV3[]): string {
  const sides = new Set(items.map((o) => o.wall));
  return sides.size === 1 ? READING_SIDE_PHRASES[[...sides][0]!] : 'on more than one wall';
}

/** "Two windows on the left" / "One door on the right" (plural by count, words only). */
export function openingsPhrase(items: readonly OpeningV3[], noun: 'window' | 'door'): string {
  const n = items.length;
  return `${capital(countWord(n))} ${noun}${n === 1 ? '' : 's'} ${sidePhrase(items)}`;
}

/** "Seen at eye level from a corner" (the camera view in words). */
export function cameraPhrase(camera: RoomReadingV3['camera']): string {
  const pos = POSITION_PHRASES[camera.position];
  return `seen ${READING_CAMERA_HEIGHT_LABELS[camera.height]}${pos ? ` ${pos}` : ''}`;
}

/**
 * At most four short sentences from fixed templates and the reading's own words: the room and
 * camera view, the windows, the floor, and what was hard to see. Never model text, never a number.
 */
export function summariseRoomReading(reading: RoomReadingV3, edits?: RoomReadingV3Edits): string[] {
  const v = applyReadingEdits(reading, edits);
  const out: string[] = [];
  const room = v.room_type_guess ? READING_ROOM_LABELS[v.room_type_guess] : 'room';
  const article = /^[aeiou]/.test(room) ? 'An' : 'A';
  out.push(`${article} ${room} ${cameraPhrase(v.camera)}.`);
  if (v.windows.length > 0) {
    const daylight = v.lighting.natural_light_direction !== 'none_visible';
    out.push(
      `${openingsPhrase(v.windows, 'window')}${daylight ? ` ${v.windows.length === 1 ? 'brings' : 'bring'} in daylight` : ''}.`,
    );
  } else if (v.doors.length > 0) {
    out.push(`${openingsPhrase(v.doors, 'door')}.`);
  }
  if (v.floor.material) {
    const finish = v.floor.finish === 'unclear' ? '' : `${v.floor.finish} `;
    out.push(`The floor looks like ${finish}${readingWord(v.floor.material)}.`);
  }
  const low = READING_FIELDS.filter((f) => v.field_confidence[f].level === 'low');
  const medium = READING_FIELDS.filter((f) => v.field_confidence[f].level === 'medium');
  if (low.length > 0)
    out.push(`Hard to see: ${listWords(low.map((f) => READING_FIELD_LABELS[f]))}.`);
  else if (medium.length > 0)
    out.push(`Partly visible: ${listWords(medium.map((f) => READING_FIELD_LABELS[f]))}.`);
  return out.slice(0, 4);
}

/** Done but hard to read: 3 or more areas `low`. */
export function readingPartlyRead(v3: RoomReadingV3): boolean {
  return READING_FIELDS.filter((f) => v3.field_confidence[f].level === 'low').length >= 3;
}

// ---- chips ----------------------------------------------------------------------------------------

export type ReadingChipKind =
  | 'room_type'
  | 'space'
  | 'wall'
  | 'windows'
  | 'doors'
  | 'floor'
  | 'ceiling'
  | 'furniture'
  | 'light'
  | 'camera';

/** One chip both clients draw: words, the confidence word key and whether the person changed it. */
export interface ReadingChip {
  id: string;
  kind: ReadingChipKind;
  /** Sentence-case words; never a number. */
  label: string;
  level: FindingConfidence;
  edited: boolean;
  /** The edit control this chip opens, or null when it cannot be changed. */
  edit:
    | { kind: 'room_type'; value: RoomType | null }
    | { kind: 'space'; value: SpaceImpression }
    | { kind: 'wall'; side: ReadingSide; value: ReadingWallFinish | null }
    | { kind: 'floor'; value: ReadingFloorMaterial | null }
    | { kind: 'furniture'; category: string }
    | { kind: 'camera'; value: ReadingCameraHeight }
    | null;
}

const lowest = (items: readonly { confidence: ReadingConfidence }[]): FindingConfidence => {
  const rank = { high: 2, medium: 1, low: 0 } as const;
  return items.reduce<FindingConfidence>(
    (lo, i) => (rank[i.confidence.level] < rank[lo] ? i.confidence.level : lo),
    'high',
  );
};

/** Wall finish slug to the closed edit list, or null when the reading's word is not on it. */
const wallFinishValue = (s: string | null): ReadingWallFinish | null =>
  (READING_WALL_FINISHES as readonly string[]).includes(s ?? '') ? (s as ReadingWallFinish) : null;
const floorValue = (s: string | null): ReadingFloorMaterial | null =>
  (READING_FLOOR_MATERIALS as readonly string[]).includes(s ?? '')
    ? (s as ReadingFloorMaterial)
    : null;

/**
 * The chips in order: room type, space, walls, windows and doors (count and side), floor, ceiling,
 * the top six furniture items by score, the light direction and the camera view.
 */
export function readingChips(reading: RoomReadingV3, edits?: RoomReadingV3Edits): ReadingChip[] {
  const v = applyReadingEdits(reading, edits);
  const fc = v.field_confidence;
  const chips: ReadingChip[] = [];
  chips.push({
    id: 'room_type',
    kind: 'room_type',
    label: v.room_type_guess
      ? capital(READING_ROOM_LABELS[v.room_type_guess])
      : 'Room type not clear',
    level: fc.room_type.level,
    edited: edits?.room_type !== undefined,
    edit: { kind: 'room_type', value: v.room_type_guess },
  });
  chips.push({
    id: 'space',
    kind: 'space',
    label: READING_SPACE_LABELS[v.space_impression],
    level: fc.walls.level,
    edited: edits?.space_impression !== undefined,
    edit: { kind: 'space', value: v.space_impression },
  });
  for (const w of v.walls) {
    chips.push({
      id: `wall_${w.side}`,
      kind: 'wall',
      label: w.finish
        ? `${READING_WALL_NAMES[w.side]}: ${readingWord(w.finish)}`
        : READING_WALL_NAMES[w.side],
      level: w.confidence.level,
      edited: !!edits?.walls?.some((e) => e.side === w.side),
      edit: { kind: 'wall', side: w.side, value: wallFinishValue(w.finish) },
    });
  }
  const groups = (items: readonly OpeningV3[]) => {
    const by = new Map<ReadingWallRef, OpeningV3[]>();
    for (const o of items) by.set(o.wall, [...(by.get(o.wall) ?? []), o]);
    return [...by.entries()];
  };
  for (const [wall, items] of groups(v.windows)) {
    chips.push({
      id: `windows_${wall}`,
      kind: 'windows',
      label: openingsPhrase(items, 'window'),
      level: lowest(items),
      edited: false,
      edit: null,
    });
  }
  for (const [wall, items] of groups(v.doors)) {
    chips.push({
      id: `doors_${wall}`,
      kind: 'doors',
      label: openingsPhrase(items, 'door'),
      level: lowest(items),
      edited: false,
      edit: null,
    });
  }
  chips.push({
    id: 'floor',
    kind: 'floor',
    label: v.floor.material ? `Floor: ${readingWord(v.floor.material)}` : 'Floor hard to see',
    level: v.floor.confidence.level,
    edited: edits?.floor !== undefined,
    edit: { kind: 'floor', value: floorValue(v.floor.material) },
  });
  chips.push({
    id: 'ceiling',
    kind: 'ceiling',
    label: READING_CEILING_LABELS[v.ceiling.type],
    level: v.ceiling.confidence.level,
    edited: false,
    edit: null,
  });
  const added = new Set(edits?.furniture?.add ?? []);
  const seen = new Set<string>();
  const furniture = [...v.furniture]
    .sort((a, b) => b.confidence.score - a.confidence.score)
    .filter((f) => (seen.has(f.category) ? false : (seen.add(f.category), true)))
    .slice(0, 6);
  for (const f of furniture) {
    chips.push({
      id: `furniture_${f.category}`,
      kind: 'furniture',
      label: capital(readingWord(f.category)),
      level: f.confidence.level,
      edited: added.has(f.category),
      edit: { kind: 'furniture', category: f.category },
    });
  }
  chips.push({
    id: 'light',
    kind: 'light',
    label: READING_LIGHT_LABELS[v.lighting.natural_light_direction],
    level: v.lighting.confidence.level,
    edited: false,
    edit: null,
  });
  chips.push({
    id: 'camera',
    kind: 'camera',
    label: capital(cameraPhrase(v.camera)),
    level: v.camera.confidence.level,
    edited: edits?.camera !== undefined,
    edit: { kind: 'camera', value: v.camera.height },
  });
  return chips;
}

// ---- v2 edits and the reading route (after the v3 edits they carry) ------------------------------

/** Stored in `room_findings.user_edits` and shown as "Edited by you" (D-EC-0806). */
export const RoomFindingEdits = z
  .object({
    walls_visible: WallsVisible.optional(),
    openings: z.array(OpeningEdit).max(10).optional(),
    materials: z.array(MaterialEdit).max(6).optional(),
    edited_at: isoInstant.optional(),
    /**
     * ARD 05: corrections to a v3 reading (additive). `GET /rooms/readings/{runId}` leaves it out, so
     * installed app builds that parse this shape strictly keep working.
     */
    v3: RoomReadingV3Edits.optional(),
  })
  .strict();
export type RoomFindingEdits = z.infer<typeof RoomFindingEdits>;

/** `GET /rooms/readings/{runId}`: the findings, the corrections and where they came from. */
export const RoomReadingFindings = z
  .object({
    run_id: id,
    status: AiRunStatus,
    set_id: id.nullable(),
    photo_file_ids: z.array(id).max(ROOM_PHOTOS_MAX),
    details: RoomFindingDetails.nullable(),
    edits: RoomFindingEdits,
    provenance: RoomProvenance.nullable(),
  })
  .strict();
export type RoomReadingFindings = z.infer<typeof RoomReadingFindings>;
