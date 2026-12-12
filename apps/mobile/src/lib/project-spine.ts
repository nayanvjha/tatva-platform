import {
  HomeProjectDetail,
  HomeProjectList,
  ProjectAsset,
  ProjectAssetList,
  ProjectMember,
  ProjectMemberList,
  SaveToProjectResult,
  SpineProjectList,
  type ProjectAssetKind,
  type ProjectAssetSource,
  type ProjectRole,
} from '@tatva/contracts';
import type { IconName } from '@tatva/icons';
import { api } from './api';
import { NoContent } from './auth';
import { featureState, type Features } from './features';

/**
 * G-10: the project spine on the phone (HP-01 Projects, HP-02 a project, HP-03 Library). The same
 * routes, words and rules as the web (`apps/web/src/lib/project-spine.ts`); behind
 * `features.project_spine`.
 */
const enc = encodeURIComponent;

export function spineOn(f: Features): boolean {
  return featureState(f, 'project_spine') === 'on';
}

/**
 * HP-01 "New project": `POST /home-projects` is gated server-side by `features.plan_studio`, a
 * different switch from `project_spine` (the member can see the spine with plans off). The
 * client-facing id for it is `plan_generation` (it backs `plan_studio`, `feature-flags.ts`).
 */
export function planCreateOn(f: Features): boolean {
  return featureState(f, 'plan_generation') === 'on';
}

export const spineApi = {
  projects: () => api.request('/me/projects', { schema: SpineProjectList, screenId: 'HP-01' }),
  /**
   * HP-01 "New project": the same `POST /home-projects` the web plan studio already uses
   * (DS-009, BF-081). Name only; the beginner requirements/brief/design fields stay unset until
   * the member goes through the plan conversation. That route takes no idempotency key (unlike
   * the asset routes); the sheet guards a double tap by disabling Create while one is in flight.
   */
  create: (name: string) =>
    api.request('/home-projects', {
      method: 'POST',
      body: { name },
      schema: HomeProjectDetail,
      screenId: 'HP-01',
    }),
  /**
   * 018/021 (P2.2): the member's own projects with their plan counts, archived included, from the
   * same `GET /home-projects` the web projects page uses (`/me/projects` leaves archived out).
   */
  ownList: (cursor?: string) =>
    api.request(
      `/home-projects?archived=true&limit=50${cursor ? `&cursor=${enc(cursor)}` : ''}`,
      { schema: HomeProjectList, screenId: 'HP-01' },
    ),
  /** P2.2: rename, duplicate, archive or restore, and delete, on the web's own routes (DS-009). */
  rename: (id: string, name: string) =>
    api.request(`/home-projects/${enc(id)}`, {
      method: 'PATCH',
      body: { name },
      schema: HomeProjectDetail,
      screenId: 'HP-01',
    }),
  duplicate: (id: string) =>
    api.request(`/home-projects/${enc(id)}/duplicate`, {
      method: 'POST',
      body: {},
      schema: HomeProjectDetail,
      screenId: 'HP-01',
    }),
  archive: (id: string, archived: boolean) =>
    api.request(`/home-projects/${enc(id)}/${archived ? 'archive' : 'restore'}`, {
      method: 'POST',
      schema: HomeProjectDetail,
      screenId: 'HP-01',
    }),
  remove: (id: string) =>
    api.request(`/home-projects/${enc(id)}`, {
      method: 'DELETE',
      schema: NoContent,
      screenId: 'HP-01',
    }),
  answer: (inviteId: string, accept: boolean) =>
    api.request(`/me/project-invites/${enc(inviteId)}/${accept ? 'accept' : 'decline'}`, {
      method: 'POST',
      body: {},
      schema: ProjectMember,
      screenId: 'HP-01',
    }),
  assets: (id: string, q: string) =>
    api.request(`/home-projects/${enc(id)}/assets?${q}`, {
      schema: ProjectAssetList,
      screenId: 'HP-02',
    }),
  members: (id: string) =>
    api.request(`/home-projects/${enc(id)}/members`, {
      schema: ProjectMemberList,
      screenId: 'HP-02',
    }),
  leave: (id: string, memberId: string) =>
    api.request(`/home-projects/${enc(id)}/members/${enc(memberId)}`, {
      method: 'DELETE',
      schema: NoContent,
      screenId: 'HP-02',
    }),
  /** MVP-T15: a board the member owns, attached to a project they can edit (existing route). */
  attachBoard: (projectId: string, boardId: string, key: string) =>
    api.request(`/home-projects/${enc(projectId)}/assets`, {
      method: 'POST',
      body: { kind: 'board', board_id: boardId },
      idempotencyKey: key,
      schema: ProjectAsset,
      screenId: 'B-02',
    }),
  /** MVP-T15: takes one asset (here a board) off the project; the board itself stays. */
  removeAsset: (projectId: string, assetId: string) =>
    api.request(`/home-projects/${enc(projectId)}/assets/${enc(assetId)}`, {
      method: 'DELETE',
      schema: NoContent,
      screenId: 'B-02',
    }),
  library: (q: string) =>
    api.request(`/me/library?${q}`, { schema: ProjectAssetList, screenId: 'HP-03' }),
  saveToProject: (itemId: string, projectId: string, key: string) =>
    api.request(`/collections/items/${enc(itemId)}/save-to-project`, {
      method: 'POST',
      body: { project_id: projectId },
      idempotencyKey: key,
      schema: SaveToProjectResult,
      screenId: 'COL-05',
    }),
};

export const SPINE_COPY = {
  projects: 'Projects',
  library: 'Library',
  projectsRow: 'Your home projects and the people on them',
  libraryRow: 'Everything saved in your projects',
  emptyProjects: 'No projects yet',
  emptyProjectsBody:
    'Save a design from Collections or start a plan, and it will have a home here.',
  emptyProject: 'Nothing here yet',
  emptyProjectBody:
    'Save designs from Collections into this project, and your plans and room versions will join them.',
  emptyLibrary: 'Your library is empty',
  emptyLibraryBody: 'Pictures, plans and files from your projects will collect here.',
  noMatch: 'Nothing matches these filters',
  clear: 'Clear filters',
  gone: 'This project is not available',
  goneBody: 'It may have been deleted, or you may no longer have access.',
  invited: (name: string | null) => `${name ?? 'Someone'} invited you to a home project`,
  accept: 'Accept',
  decline: 'Decline',
  people: 'People',
  leave: 'Leave this project',
  all: (n: number) => `All (${n})`,
  madeWithAi: 'Made with Tatva AI',
  saveToProject: 'Save to project',
  savedTo: (name: string) => `Saved to ${name}.`,
  alreadyIn: (name: string) => `Already in ${name}.`,
  pickProject: 'Save to which project?',
  /** MVP-T15: a board in a home project. */
  boardToProject: 'Add to a home project',
  boardPick: 'Add this board to which project?',
  boardIn: 'In this project. Tap to take it out.',
  boardAdd: 'Tap to add',
  boardAdded: (name: string) => `Added to ${name}.`,
  boardRemoved: (name: string) => `Taken out of ${name}. The board itself is kept.`,
  boardNoProject: 'You have no project you can add to yet.',
  noProjectToSave: 'You have no project to save into yet.',
  numberEnding: (last4: string) => `Number ending ${last4}`,
  invitedNotJoined: 'Invited, not joined yet',
  /** 020: the "New project" sheet. */
  newProject: 'New project',
  newProjectEntry: 'New project',
  projectName: 'Project name',
  projectNameEmpty: 'Give the project a name.',
  create: 'Create',
  creating: 'Creating',
  createFailed: 'That did not work. Try again.',
  /**
   * DESIGN_LIMIT_REACHED (`limits.home_projects.projects_per_user`): retrying cannot help. Same
   * words as the web's `PROJECTS_COPY.limit` (`plan-studio/account/ProjectsPage.tsx`).
   */
  createLimitReached: (n: number) =>
    `You have ${n} home projects, the most allowed for now. Archive or delete one to start another.`,
  /**
   * 018/021 (P2.2): the row menu and its sheets. The words are the web's `PROJECTS_COPY`
   * (`plan-studio/account/ProjectsPage.tsx`), so the two surfaces say the same thing.
   */
  projectMenu: (name: string) => `Options for ${name}`,
  rename: 'Rename',
  saveName: 'Save name',
  duplicate: 'Duplicate',
  archive: 'Archive',
  restore: 'Restore',
  delete: 'Delete',
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteConfirm: (name: string, n: number) =>
    `Delete "${name}" and its ${n === 1 ? '1 design' : `${n} designs`}? You cannot undo this here.`,
  yesDelete: 'Delete project',
  deleting: 'Deleting project',
  cancel: 'Cancel',
  archivedProjects: 'Archived projects',
  archivedBadge: 'Archived',
  designs: (n: number) => (n === 1 ? '1 design' : `${n} designs`),
  manageArchived: 'This project is archived. Restore it to make changes.',
  manageGone: 'This project was deleted.',
  manageFailed: 'Something went wrong. Try again.',
  manageNetwork: 'We could not reach Tatva. Check your connection and try again.',
};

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

/** The supporting line under an asset: where it came from, the AI label or credit, availability. */
export function assetMeta(a: ProjectAsset): string {
  const out = [SOURCE_LABEL[a.source_kind]];
  if (a.made_with_ai) out.push(SPINE_COPY.madeWithAi);
  else if (a.credit) out.push(a.credit);
  if (!a.available) out.push('No longer available');
  return out.join(' · ');
}

/** Where an asset opens in the app, or undefined (no placeholder action). */
export function assetRoute(a: ProjectAsset): string | undefined {
  if (!a.available || !a.ref_id) return undefined;
  if (a.kind === 'board') return `/boards/${a.ref_id}`;
  if (a.kind === 'plan_version') return `/plans/${a.ref_id}`;
  return undefined;
}

export interface SpineFilters {
  kind?: ProjectAssetKind;
  made_with_ai?: true;
}

export function spineQuery(f: SpineFilters, cursor: string | null = null): string {
  const q = new URLSearchParams();
  if (f.kind) q.set('kind', f.kind);
  if (f.made_with_ai) q.set('made_with_ai', 'true');
  if (cursor) q.set('cursor', cursor);
  q.set('limit', '24');
  return q.toString();
}

/** Kinds with something in them, in the label order, for the filter chips. */
export function kindsWithItems(
  counts: Partial<Record<ProjectAssetKind, number>>,
): ProjectAssetKind[] {
  return (Object.keys(KIND_LABEL) as ProjectAssetKind[]).filter((k) => (counts[k] ?? 0) > 0);
}
