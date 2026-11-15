import { z } from 'zod';
import { AiRunStatus, RoomAnalysis } from './ai';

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

/** Stored in `room_findings.user_edits` and shown as "Edited by you" (D-EC-0806). */
export const RoomFindingEdits = z
  .object({
    walls_visible: WallsVisible.optional(),
    openings: z.array(OpeningEdit).max(10).optional(),
    materials: z.array(MaterialEdit).max(6).optional(),
    edited_at: isoInstant.optional(),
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
