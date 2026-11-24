import { z } from 'zod';

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

/**
 * EC-011 versions of a room redesign (home design ecosystem Prompt 011, spec EC-R-10). A design
 * project's timeline holds the person's own photo (`original`), every variation they kept
 * (`ai_redesign`) and, in a duplicated project, the copied version (`copy`). Versions are never
 * overwritten or replaced (D-EC-1101): restore moves the "current" pointer (D-EC-1102), duplicate
 * makes a new project (D-EC-1103), and a note is the only thing that changes on a version.
 */

/** ARD 09: `ai_edit` is a region edit of its `source_version_id` (0067 allows it). */
export const RedesignVersionKind = z.enum(['original', 'ai_redesign', 'copy', 'ai_edit']);
export type RedesignVersionKind = z.infer<typeof RedesignVersionKind>;

export const REDESIGN_NOTE_MAX = 500;

const Note = z
  .string()
  .trim()
  .max(REDESIGN_NOTE_MAX)
  .refine((s) => !/[<>]/.test(s), { message: 'no_markup' });

export const RedesignVersion = z
  .object({
    id,
    project_id: id,
    /** 1, 2, 3 in the order they were made: "Version 3". */
    number: z.number().int().min(1),
    kind: RedesignVersionKind,
    file_id: id,
    /** The person's photo this version was made from: the "before" of before and after. */
    original_file_id: id,
    /** Shown as "Made with AI" wherever the image is (and on a copy of an AI image). */
    made_with_ai: z.boolean(),
    run_id: id.nullable(),
    source_version_id: id.nullable(),
    note: z.string().max(REDESIGN_NOTE_MAX).nullable(),
    is_current: z.boolean(),
    created_at: isoInstant,
  })
  .strict();
export type RedesignVersion = z.infer<typeof RedesignVersion>;

/** `GET /rooms/projects/{projectId}/versions`: the timeline, oldest first. */
export const RedesignVersionList = z
  .object({
    project_id: id,
    project_title: z.string().max(200),
    current_version_id: id.nullable(),
    items: z.array(RedesignVersion),
  })
  .strict();
export type RedesignVersionList = z.infer<typeof RedesignVersionList>;

/**
 * `POST /rooms/versions/{versionId}/restore`: make this version the current one. The caller says
 * which version it thinks is current; if another device moved it, the answer is 409
 * `DESIGN_VERSION_CONFLICT` and nothing changes, so nothing is overwritten without asking.
 */
export const RestoreRedesignVersion = z
  .object({ expected_current_version_id: id.nullable() })
  .strict();
export type RestoreRedesignVersion = z.infer<typeof RestoreRedesignVersion>;

/** `PATCH /rooms/versions/{versionId}`: the person's own note; an empty note clears it. */
export const UpdateRedesignVersion = z.object({ note: Note }).strict();
export type UpdateRedesignVersion = z.infer<typeof UpdateRedesignVersion>;

/** `POST /rooms/versions/{versionId}/duplicate`: a new project starting from this version. */
export const DuplicateRedesignVersion = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .refine((s) => !/[<>]/.test(s), { message: 'no_markup' })
      .optional(),
  })
  .strict();
export type DuplicateRedesignVersion = z.input<typeof DuplicateRedesignVersion>;
