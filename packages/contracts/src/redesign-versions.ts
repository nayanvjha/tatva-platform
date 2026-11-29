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
/** G-12 gap: the history line's instruction summary is cut at this many characters (plus an ellipsis). */
export const VERSION_SUMMARY_MAX = 80;
/** ARD 10 (canonical amendment 18): a version's short name, "Version N" when absent. */
export const REDESIGN_LABEL_MAX = 60;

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
    /** Shown as "Made with Tatva AI" wherever the image is (and on a copy of an AI image). */
    made_with_ai: z.boolean(),
    run_id: id.nullable(),
    source_version_id: id.nullable(),
    note: z.string().max(REDESIGN_NOTE_MAX).nullable(),
    /** ARD 10: the member's name for the version (`redesign_versions.label`); null shows "Version N". */
    label: z.string().max(REDESIGN_LABEL_MAX).nullable().optional(),
    is_current: z.boolean(),
    created_at: isoInstant,
    /**
     * G-12 gap (workspace payload only): the member's own words this version was made from (the
     * edit instruction or the description), whitespace collapsed and cut to about 80 characters.
     * Absent or null when nothing was written (an original, a copy, an empty description).
     */
    instruction_summary: z
      .string()
      .min(1)
      .max(VERSION_SUMMARY_MAX + 1)
      .nullable()
      .optional(),
    /** G-12 gap (workspace payload only): the model of the run that made an AI version. */
    model: z
      .object({ provider: z.string().max(80).nullable(), model_id: z.string().max(160) })
      .strict()
      .nullable()
      .optional(),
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

const Label = z
  .string()
  .trim()
  .max(REDESIGN_LABEL_MAX)
  .refine((s) => !/[<>]/.test(s), { message: 'no_markup' });

/**
 * `PATCH /rooms/versions/{versionId}`: the person's own note and (ARD 10) the version's name; an
 * empty value clears it. At least one key.
 */
export const UpdateRedesignVersion = z
  .object({ note: Note.optional(), label: Label.optional() })
  .strict()
  .refine((b) => b.note !== undefined || b.label !== undefined, { message: 'nothing_to_change' });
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
    /**
     * ARD 10: Branch. True adds a `copy` of the version to the same project (its parent is the
     * version) and makes it current, so the history shows a branch; absent or false makes a new
     * project as before (D-EC-1103).
     */
    same_project: z.boolean().optional(),
  })
  .strict();
export type DuplicateRedesignVersion = z.input<typeof DuplicateRedesignVersion>;
