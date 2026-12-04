import type {
  Approval,
  ProjectAsset,
  ProjectAssetKind,
  ProjectAssetSource,
  ProjectRole,
  ProjectStatus,
} from '@tatva/contracts';
import { PROJECT_ASSET_KINDS } from '@tatva/contracts';
import type { IconName } from '@tatva/icons';

/**
 * G-10: the words, icons and query strings the web project and library screens share (and the
 * phone mirrors). Plain functions, so they are tested without a page.
 */
export const KIND_LABEL: Record<ProjectAssetKind, string> = {
  file: 'Uploads',
  studio_design: 'Designs',
  library_asset: 'Library photos',
  redesign_version: 'Room versions',
  ai_output: 'Tatva AI images',
  plan_version: 'Plans',
  canvas_document: 'Canvases',
  video_job: 'Videos',
  board: 'Boards',
  product: 'Products',
  design_version: 'Room designs',
};

export const KIND_ICON: Record<ProjectAssetKind, IconName> = {
  file: 'file-upload',
  studio_design: 'studio',
  library_asset: 'library',
  redesign_version: 'image',
  ai_output: 'ai',
  plan_version: 'plan-view',
  canvas_document: 'dashboard',
  video_job: 'image',
  board: 'dashboard',
  product: 'furniture-seating',
  design_version: 'plan-view',
};

export const SOURCE_LABEL: Record<ProjectAssetSource, string> = {
  upload: 'Uploaded',
  collection: 'From Collections',
  studio: 'From the Studio',
  canvas: 'From a canvas',
  plan: 'From a plan',
  video: 'From a video',
  catalogue: 'From the catalogue',
  board: 'From a board',
};

export const ROLE_LABEL: Record<ProjectRole, string> = {
  owner: 'Owner',
  editor: 'Can edit',
  commenter: 'Can comment',
  viewer: 'Can view',
  professional: 'Professional',
};

/** W0.03: the one line the invite sheet shows under the Professional choice. */
export const PROFESSIONAL_ROLE_HINT =
  'Professional: reads the brief, opens plans and canvases, edits items and ticks steps. Cannot add people, rename, archive or delete.';

/** W0.04: the Approvals history in words (the phone's `TEAM_APP.kind` reads the same). */
export const APPROVAL_KIND_LABEL: Record<Approval['subject_kind'], string> = {
  estimate: 'Estimate',
  plan_quote: 'Quote',
  execution: 'Plan ready to build',
  redesign: 'Room design',
  plan_version: 'Plan',
  design_version: 'Studio design',
  drawing_issue: 'Issued drawings',
  sample: 'Physical sample',
  milestone: 'Milestone',
  handover: 'Handover accepted',
};
export const APPROVER_ROLE_LABEL: Record<Approval['approver_role'], string> = {
  homeowner: 'Homeowner',
  professional: 'Professional',
};

/** W0.03: a job's status in plain words. */
export const JOB_STATUS_LABEL: Record<ProjectStatus, string> = {
  proposed: 'Proposed',
  active: 'In progress',
  handover: 'Handover',
  closed: 'Closed',
  cancelled: 'Cancelled',
};

/** Kinds whose picture is a public library or Collections image (the others are private files). */
const PUBLIC_PICTURE: ReadonlySet<ProjectAssetKind> = new Set(['studio_design', 'library_asset']);

/** Kinds whose picture is a member's private file, drawn through the project's signed read. */
const MEMBER_PICTURE: ReadonlySet<ProjectAssetKind> = new Set([
  'file',
  'redesign_version',
  'ai_output',
]);

/** Whether the card may draw the asset's picture through the public image route. */
export function showsPicture(a: ProjectAsset): boolean {
  return a.available && a.file_id !== null && PUBLIC_PICTURE.has(a.kind);
}

/** Whether the card draws a private picture through the project's signed read (G-10 gap). */
export function showsMemberPicture(a: ProjectAsset): boolean {
  return a.available && a.file_id !== null && MEMBER_PICTURE.has(a.kind);
}

/** Whether "Make cover" applies: any picture the card shows. */
export function canBeCover(a: ProjectAsset): boolean {
  return showsPicture(a) || showsMemberPicture(a);
}

/**
 * The project's signed picture read (`GET /home-projects/{id}/assets/{assetId}/image`): a short
 * 302 for someone on the project, 404 for anyone else. Same origin, so the session cookie goes.
 */
export function memberImageSrc(
  a: Pick<ProjectAsset, 'project_id' | 'id'>,
  variant: 'thumb' | 'display',
): string {
  return `/api/v1/home-projects/${a.project_id}/assets/${a.id}/image?variant=${variant}`;
}

/** The project cover, read the same way (`GET /home-projects/{id}/cover/image`). */
export function coverImageSrc(projectId: string, variant: 'thumb' | 'display'): string {
  return `/api/v1/home-projects/${projectId}/cover/image?variant=${variant}`;
}

/** Where an asset opens on the web, or null when nothing can open it there yet (no placeholder link; boards open on the phone). */
export function assetHref(a: ProjectAsset): string | null {
  if (!a.available || !a.ref_id) return null;
  if (a.kind === 'plan_version') return `/studio/plan?plan=${a.ref_id}`;
  return null;
}

/** "Uploaded", "From Collections" and the credit or "Made with Tatva AI", for the card and its label. */
export function assetMeta(a: ProjectAsset): string[] {
  const out = [SOURCE_LABEL[a.source_kind]];
  if (a.made_with_ai) out.push('Made with Tatva AI');
  else if (a.credit) out.push(a.credit);
  if (!a.available) out.push('No longer available');
  return out;
}

export interface AssetFilters {
  kind?: ProjectAssetKind;
  source?: ProjectAssetSource;
  made_with_ai?: true;
}

/** Filters from the page's search string; unknown values are dropped. */
export function filtersFrom(search: URLSearchParams): AssetFilters {
  const out: AssetFilters = {};
  const kind = search.get('kind');
  if (kind && (PROJECT_ASSET_KINDS as readonly string[]).includes(kind))
    out.kind = kind as ProjectAssetKind;
  const source = search.get('source');
  if (source && source in SOURCE_LABEL) out.source = source as ProjectAssetSource;
  if (search.get('made_with_ai') === 'true') out.made_with_ai = true;
  return out;
}

/** The API query for one page of assets. */
export function assetQuery(
  f: AssetFilters,
  cursor: string | null,
  extra: Record<string, string> = {},
): string {
  const q = new URLSearchParams(extra);
  if (f.kind) q.set('kind', f.kind);
  if (f.source) q.set('source', f.source);
  if (f.made_with_ai) q.set('made_with_ai', 'true');
  if (cursor) q.set('cursor', cursor);
  q.set('limit', '24');
  return q.toString();
}

/** "Today", "Yesterday" or "3 Dec 2026" in India time, for last activity. */
export function activityLabel(isoTime: string, now = new Date()): string {
  const day = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
  const at = new Date(isoTime);
  if (day(at) === day(now)) return 'Active today';
  if (day(at) === day(new Date(now.getTime() - 86_400_000))) return 'Active yesterday';
  return `Active ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}`;
}
