import { CanvasElement } from './canvas-documents';
import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const num = z.number().finite();

/**
 * G-15 (0.148.0, 09_CANVAS sections 9, 10, 12; API_PLAN section 5): Creative Canvas named versions,
 * comment threads, exports and share links. Behind `features.canvas_sharing` (versions, links),
 * `features.canvas_comments` and `features.canvas_export` (404 FEATURE_OFF), on top of
 * `features.canvas_web`. Roles come from the document's project (`projectAccess`): viewers read,
 * commenters comment, editors edit and export, the owner shares. A link is view-only or comment-only.
 */

// ---------------------------------------------------------------------------------------------
// Settings (seed 077)

/** `features.canvas_export`: the switch, the signed link life and the sweep age (as board export). */
export const CanvasExportFeatureSetting = z
  .object({
    enabled: z.boolean(),
    url_ttl_seconds: z.number().int().min(60).max(3600),
    sweep_after_minutes: z.number().int().min(5).max(1440),
  })
  .strict();
export type CanvasExportFeatureSetting = z.infer<typeof CanvasExportFeatureSetting>;

/** `canvas.collab`: the export page pixel cap, the comment length and the share link life. */
export const CanvasCollabSetting = z
  .object({
    export_max_pixels: z.number().int().min(1_000_000).max(268_000_000),
    comment_max_length: z.number().int().min(100).max(2000),
    share_default_expiry_days: z.number().int().min(1).max(365),
  })
  .strict();
export type CanvasCollabSetting = z.infer<typeof CanvasCollabSetting>;

// ---------------------------------------------------------------------------------------------
// Named versions

export const CanvasVersion = z
  .object({
    number: z.number().int().min(1),
    label: z.string().nullable(),
    element_count: z.number().int().min(0),
    made_by_name: z.string().nullable(),
    restored_from: z.number().int().min(1).nullable(),
    created_at: isoInstant,
  })
  .strict();
export type CanvasVersion = z.infer<typeof CanvasVersion>;
export const CanvasVersionList = z.object({ data: z.array(CanvasVersion) }).strict();
export type CanvasVersionList = z.infer<typeof CanvasVersionList>;
export const CanvasVersionCreate = z
  .object({ label: z.string().trim().min(1).max(80).optional() })
  .strict();
export type CanvasVersionCreate = z.infer<typeof CanvasVersionCreate>;
/** A restore applies the snapshot as a new op batch (new document version) and saves a new version row. */
export const CanvasVersionRestored = z
  .object({
    version: z.number().int().min(1),
    saved: CanvasVersion,
    elements: z.array(CanvasElement),
  })
  .strict();
export type CanvasVersionRestored = z.infer<typeof CanvasVersionRestored>;

// ---------------------------------------------------------------------------------------------
// Comments

export const CanvasPerson = z.object({ user_id: id, name: z.string() }).strict();
export type CanvasPerson = z.infer<typeof CanvasPerson>;
/** People who may be mentioned: the document's owner and its project's active members. Names only. */
export const CanvasPeople = z.object({ data: z.array(CanvasPerson) }).strict();
export type CanvasPeople = z.infer<typeof CanvasPeople>;

export const CanvasComment = z
  .object({
    id,
    author_name: z.string().nullable(),
    mine: z.boolean(),
    /** Null once removed ("Comment removed"). */
    body: z.string().nullable(),
    mentions: z.array(CanvasPerson),
    created_at: isoInstant,
    edited_at: isoInstant.nullable(),
  })
  .strict();
export type CanvasComment = z.infer<typeof CanvasComment>;

export const CanvasThread = z
  .object({
    id,
    anchor_kind: z.enum(['element', 'point']),
    element_id: id.nullable(),
    /** The element went: the pin stays at its last x, y. */
    orphaned: z.boolean(),
    x: num,
    y: num,
    made_on_version: z.number().int().min(1),
    resolved_at: isoInstant.nullable(),
    created_at: isoInstant,
    last_activity_at: isoInstant,
    unread: z.boolean(),
    comments: z.array(CanvasComment),
  })
  .strict();
export type CanvasThread = z.infer<typeof CanvasThread>;
export const CanvasThreadList = z
  .object({ data: z.array(CanvasThread), unread_count: z.number().int().min(0) })
  .strict();
export type CanvasThreadList = z.infer<typeof CanvasThreadList>;

const body = z.string().trim().min(1).max(2000);
const mentions = z.array(id).max(20).optional();
export const CanvasThreadCreate = z
  .object({
    anchor: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('element'), element_id: id }).strict(),
      z.object({ kind: z.literal('point'), x: num, y: num }).strict(),
    ]),
    body,
    mentions,
  })
  .strict();
export type CanvasThreadCreate = z.infer<typeof CanvasThreadCreate>;
export const CanvasCommentCreate = z.object({ body, mentions }).strict();
export type CanvasCommentCreate = z.infer<typeof CanvasCommentCreate>;
export const CanvasCommentPatch = z.object({ body }).strict();
export type CanvasCommentPatch = z.infer<typeof CanvasCommentPatch>;
export const CanvasThreadResolve = z.object({ resolved: z.boolean() }).strict();
export type CanvasThreadResolve = z.infer<typeof CanvasThreadResolve>;

// ---------------------------------------------------------------------------------------------
// Exports

export const CanvasExportFormat = z.enum(['png', 'jpg', 'pdf']);
export type CanvasExportFormat = z.infer<typeof CanvasExportFormat>;
export const CanvasExportScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('board') }).strict(),
  z.object({ kind: z.literal('frames'), ids: z.array(id).min(1).max(200) }).strict(),
  z.object({ kind: z.literal('selection'), ids: z.array(id).min(1).max(2000) }).strict(),
]);
export type CanvasExportScope = z.infer<typeof CanvasExportScope>;
export const CanvasExportCreate = z
  .object({
    format: CanvasExportFormat,
    scope: CanvasExportScope,
    scale: z.union([z.literal(1), z.literal(2)]).default(1),
    /** Register the file as a project asset (documents in a project only). */
    save_to_project: z.boolean().default(false),
    /**
     * Scenario 2 W2.01: a PDF fitted to a paper size. Absent: each page is the frame's own size.
     * Words are written as selectable text either way.
     */
    paper: z.enum(['A4-portrait', 'A4-landscape', 'A3-portrait', 'A3-landscape']).optional(),
  })
  .strict();
export type CanvasExportCreate = z.infer<typeof CanvasExportCreate>;
export const CanvasExportStatus = z.enum([
  'queued',
  'preparing',
  'rendering',
  'ready',
  'failed',
  'cancelled',
]);
export type CanvasExportStatus = z.infer<typeof CanvasExportStatus>;
export const CanvasExport = z
  .object({
    id,
    document_id: id,
    format: CanvasExportFormat,
    status: CanvasExportStatus,
    stage: z.string().nullable(),
    progress: z.number().int().min(0).max(100),
    page_count: z.number().int().nullable(),
    /** A short private link with attachment disposition, only while ready. */
    download_url: z.string().nullable(),
    error_code: z.string().nullable(),
    created_at: isoInstant,
  })
  .strict();
export type CanvasExport = z.infer<typeof CanvasExport>;

// ---------------------------------------------------------------------------------------------
// Share links and the shared viewer

export const CanvasShareRole = z.enum(['viewer', 'commenter']);
export type CanvasShareRole = z.infer<typeof CanvasShareRole>;
export const CanvasShareCreate = z
  .object({ role: CanvasShareRole, expires_in_days: z.number().int().min(1).max(365).optional() })
  .strict();
export type CanvasShareCreate = z.infer<typeof CanvasShareCreate>;
export const CanvasShare = z
  .object({
    id,
    role: CanvasShareRole,
    created_at: isoInstant,
    expires_at: isoInstant,
    revoked: z.boolean(),
    last_used_at: isoInstant.nullable(),
  })
  .strict();
export type CanvasShare = z.infer<typeof CanvasShare>;
/** The token is shown once, at creation; only its hash is stored. */
export const CanvasShareCreated = CanvasShare.extend({
  token: z.string().min(32).max(64),
}).strict();
export type CanvasShareCreated = z.infer<typeof CanvasShareCreated>;
export const CanvasShareList = z.object({ data: z.array(CanvasShare) }).strict();
export type CanvasShareList = z.infer<typeof CanvasShareList>;

/** `GET /shared/canvas/{token}`: the canvas read-only; threads only for a comment link. */
export const SharedCanvas = z
  .object({
    title: z.string(),
    role: CanvasShareRole,
    version: z.number().int().min(1),
    elements: z.array(CanvasElement),
    threads: z.array(CanvasThread).nullable(),
  })
  .strict();
export type SharedCanvas = z.infer<typeof SharedCanvas>;
