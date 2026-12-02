import {
  ProjectMemoryList,
  ApproximateSceneResult,
  HEADER,
  RedesignExport,
  RedesignShareCreated,
  RedesignSharing,
  RedesignVersion,
  RedesignVersionList,
  PromptAssistResponse,
  SpineProjectList,
  StartEditResponse,
  StartSegmentsResponse,
  WorkspaceProject,
  WorkspaceProjectList,
  WorkspaceReading,
  WorkspaceRoomTypeList,
  WorkspaceRun,
  WorkspaceStyleList,
  CreateTurnResponse,
  WorkspaceTurnList,
  WorkspaceDesignStatuses,
  ConceptSimilarProducts,
  DesignSpec,
  DesignSpecExport,
  FurnitureSpecList,
  FurnitureSpecView,
  type CreateFurnitureSpecInput,
  type UpdateFurnitureSpec,
  type AddWorkspaceReference,
  type ApproximateSceneRequest,
  type CreateTurnRequest,
  type CreateWorkspaceProject,
  type EditRegionRequest,
  type StartSegmentsRequest,
  type GenerateConceptsRequest,
  type PatchWorkspaceReading,
  type PatchWorkspaceReference,
  type PromptAssistRequest,
  type StartWorkspaceReading,
  type RedesignShareExpiry,
  type UpdateWorkspaceSettings,
  EngineeringCheckLatest,
  EngineeringCheckRun,
  type ValidateProjectRequest,
} from '@tatva/contracts';
import { memberFetch } from '@/lib/member-api';
import { PreviewProject } from './approximate-room-model';

/**
 * AI Redesign workspace: the browser side of the workspace routes (ARD 03C) and the existing
 * versions, shares and exports routes, with the web session cookie and the CSRF value on writes
 * (`memberFetch`). Every answer is checked against its contracts schema and comes back as a typed
 * result, never a throw. Creates carry an Idempotency-Key made once per press by the caller.
 */
type Fetcher = typeof fetch;
type Opts = { signal?: AbortSignal; f?: Fetcher };

const enc = encodeURIComponent;
export const newKey = () => crypto.randomUUID();

export const listProjects = (before?: string | null, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects${before ? `?before=${enc(before)}` : ''}`,
    WorkspaceProjectList,
    { signal: o.signal },
    o.f,
  );

/** G-12 gap: the member's home projects for "Add to a home project" (`GET /me/projects`). */
export const listHomeProjects = (o: Opts = {}) =>
  memberFetch('/me/projects', SpineProjectList, { signal: o.signal }, o.f);

export const createProject = (body: CreateWorkspaceProject, key = newKey(), o: Opts = {}) =>
  memberFetch(
    '/workspace/projects',
    WorkspaceProject,
    { method: 'POST', body, headers: { 'Idempotency-Key': key }, signal: o.signal },
    o.f,
  );

export const readProject = (id: string, o: Opts = {}) =>
  memberFetch(`/workspace/projects/${enc(id)}`, WorkspaceProject, { signal: o.signal }, o.f);

export const updateProject = (id: string, body: UpdateWorkspaceSettings, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}`,
    WorkspaceProject,
    { method: 'PATCH', body, signal: o.signal },
    o.f,
  );

export const deleteProject = (id: string, o: Opts = {}) =>
  memberFetch(`/workspace/projects/${enc(id)}`, null, { method: 'DELETE', signal: o.signal }, o.f);

export const startGeneration = (
  id: string,
  body: GenerateConceptsRequest,
  key: string,
  o: Opts = {},
) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/generations`,
    WorkspaceRun,
    { method: 'POST', body, headers: { 'Idempotency-Key': key }, signal: o.signal },
    o.f,
  );

/** ARD 06 (21b): "Improve" rewrites the describe box words. Not a use; no Idempotency-Key. */
export const promptAssist = (id: string, body: PromptAssistRequest, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/prompt-assist`,
    PromptAssistResponse,
    { method: 'POST', body, signal: o.signal },
    o.f,
  );

/** ARD 05: start the room reading, or read again with a new nonce. */
export const startReading = (id: string, body: StartWorkspaceReading, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/reading`,
    WorkspaceReading,
    { method: 'POST', body, signal: o.signal },
    o.f,
  );

/** ARD 05: the person's corrections to the reading. */
export const editReading = (id: string, body: PatchWorkspaceReading, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/reading`,
    WorkspaceReading,
    { method: 'PATCH', body, signal: o.signal },
    o.f,
  );

/** ARD 05: Cancel while the room is being read (the existing AI run route). */
export const cancelRun = (runId: string, o: Opts = {}) =>
  memberFetch(`/ai/runs/${enc(runId)}/cancel`, null, { method: 'POST', signal: o.signal }, o.f);

export const keepConcept = (id: string, outputId: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/versions/${enc(outputId)}/keep`,
    WorkspaceProject,
    { method: 'POST', signal: o.signal },
    o.f,
  );

// ---- ARD 08: member inspiration pictures ------------------------------------------------------

/** Attach an uploaded `ai_reference` picture; the answer is the whole project. */
export const addReference = (id: string, body: AddWorkspaceReference, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/references`,
    WorkspaceProject,
    { method: 'POST', body, signal: o.signal },
    o.f,
  );

/** Change the role (no new reading) or read a failed picture again (`{ retry: true }`). */
export const patchReference = (
  id: string,
  refId: string,
  body: PatchWorkspaceReference,
  o: Opts = {},
) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/references/${enc(refId)}`,
    WorkspaceProject,
    { method: 'PATCH', body, signal: o.signal },
    o.f,
  );

/** Remove the reference; the server deletes the picture too (204). */
export const deleteReference = (id: string, refId: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/references/${enc(refId)}`,
    null,
    { method: 'DELETE', signal: o.signal },
    o.f,
  );

// ---- AI3-06: What Tatva remembers ----------------------------------------------------------------

/** The lines Tatva AI remembers for this project (404 while the switch is off). */
export const listMemory = (id: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/memory`,
    ProjectMemoryList,
    { signal: o.signal },
    o.f,
  );

/** Removes one remembered line (204). */
export const deleteMemory = (id: string, memoryId: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/memory/${enc(memoryId)}`,
    null,
    { method: 'DELETE', signal: o.signal },
    o.f,
  );

// ---- ARD 09: change one part ---------------------------------------------------------------------

/**
 * Start a region edit (202 `{ edit_id, run_id }`). The body's `nonce` is the replay key: one fresh
 * nonce per press, the same one again when the press is resent after a network error.
 */
export const startEdit = (id: string, body: EditRegionRequest, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/edits`,
    StartEditResponse,
    { method: 'POST', body, signal: o.signal },
    o.f,
  );

/** Find the tap-to-select objects of a version (202 `{ run_id }`); progress comes with the project. */
export const startSegments = (id: string, body: StartSegmentsRequest, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/segments`,
    StartSegmentsResponse,
    { method: 'POST', body, signal: o.signal },
    o.f,
  );

/** Public (D-ARD-14): a guest reads these too. */
export const readStyles = (o: Opts = {}) =>
  memberFetch('/workspace/styles', WorkspaceStyleList, { signal: o.signal }, o.f);
export const readRoomTypes = (o: Opts = {}) =>
  memberFetch('/workspace/room-types', WorkspaceRoomTypeList, { signal: o.signal }, o.f);

// ---- versions (EC-011, web cookie since ARD 03C) -----------------------------------------------

export const restoreVersion = (versionId: string, expected: string | null, o: Opts = {}) =>
  memberFetch(
    `/rooms/versions/${enc(versionId)}/restore`,
    RedesignVersionList,
    { method: 'POST', body: { expected_current_version_id: expected }, signal: o.signal },
    o.f,
  );

/**
 * Duplicate a version. ARD 10 Branch: `sameProject` adds a `copy` of it to the same project (made
 * current) and answers with that project's versions; without it a new project is made as before.
 */
export const duplicateVersion = (versionId: string, sameProject = false, o: Opts = {}) =>
  memberFetch(
    `/rooms/versions/${enc(versionId)}/duplicate`,
    RedesignVersionList,
    {
      method: 'POST',
      body: sameProject ? { same_project: true } : {},
      headers: { 'Idempotency-Key': newKey() },
      signal: o.signal,
    },
    o.f,
  );

/** ARD 10: the version's name (`label`, trimmed, at most 60; empty clears it). */
export const renameVersion = (versionId: string, label: string, o: Opts = {}) =>
  memberFetch(
    `/rooms/versions/${enc(versionId)}`,
    RedesignVersion,
    { method: 'PATCH', body: { label }, signal: o.signal },
    o.f,
  );

// ---- ARD 10: chat turns --------------------------------------------------------------------------

/**
 * Send one chat message (200 `{ member_turn, assistant_turn }`). The body's `nonce` is the replay
 * key: a fresh one per send, the same one again when that send is retried after a network error.
 * A busy or failed image step is a 200 with a `blocked` or `failed` reply, not an error.
 */
export const sendTurn = (id: string, body: CreateTurnRequest, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/turns`,
    CreateTurnResponse,
    { method: 'POST', body, signal: o.signal },
    o.f,
  );

/** ARD 10: older messages for "Show earlier messages" (newest first, `next` cursor). */
export const listTurns = (
  id: string,
  q: { before?: string | null; limit?: number } = {},
  o: Opts = {},
) => {
  const params = new URLSearchParams();
  if (q.before) params.set('before', q.before);
  if (q.limit) params.set('limit', String(q.limit));
  const qs = params.toString();
  return memberFetch(
    `/workspace/projects/${enc(id)}/turns${qs ? `?${qs}` : ''}`,
    WorkspaceTurnList,
    { signal: o.signal },
    o.f,
  );
};

// ---- shares (EC-018) and exports (EC-011a) -------------------------------------------------------

export const readSharing = (projectId: string, o: Opts = {}) =>
  memberFetch(
    `/rooms/projects/${enc(projectId)}/sharing`,
    RedesignSharing,
    { signal: o.signal },
    o.f,
  );

export const createShare = (versionId: string, expiry: RedesignShareExpiry, o: Opts = {}) =>
  memberFetch(
    `/rooms/versions/${enc(versionId)}/shares`,
    RedesignShareCreated,
    { method: 'POST', body: { expiry }, signal: o.signal },
    o.f,
  );

export const revokeShare = (versionId: string, shareId: string, o: Opts = {}) =>
  memberFetch(
    `/rooms/versions/${enc(versionId)}/shares/${enc(shareId)}`,
    null,
    { method: 'DELETE', signal: o.signal },
    o.f,
  );

export const createExport = (versionId: string, o: Opts = {}) =>
  memberFetch(
    `/rooms/versions/${enc(versionId)}/exports`,
    RedesignExport,
    { method: 'POST', body: { kind: 'image' }, signal: o.signal },
    o.f,
  );

export const readExport = (exportId: string, o: Opts = {}) =>
  memberFetch(`/rooms/exports/${enc(exportId)}`, RedesignExport, { signal: o.signal }, o.f);

// ---- ARD 11: make an approximate room ------------------------------------------------------------

/** `POST /workspace/projects/:id/scene` (201 `ApproximateSceneResult`); 422 reasons in `details.reason`. */
export const createScene = (id: string, body: ApproximateSceneRequest, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/scene`,
    ApproximateSceneResult,
    { method: 'POST', body, signal: o.signal },
    o.f,
  );

/** The created room for the read-only plan preview (v2 scenes; only the drawn fields are read). */
export const readScenePreview = (designProjectId: string, o: Opts = {}) =>
  memberFetch(
    `/design/projects/${enc(designProjectId)}`,
    PreviewProject,
    { headers: { [HEADER.sceneVersions]: '2' }, signal: o.signal },
    o.f,
  );

// ---- AI3-02: design status ---------------------------------------------------------------------

/** `GET /workspace/projects/:id/design-status`: the status of every made concept and room. */
export const readDesignStatus = (id: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/design-status`,
    WorkspaceDesignStatuses,
    { signal: o.signal },
    o.f,
  );

/** RR-7 on the web (AI3-14 Inspector): real catalogue products similar to one concept. */
export const readConceptProducts = (id: string, outputId: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/concepts/${enc(outputId)}/products`,
    ConceptSimilarProducts,
    { signal: o.signal },
    o.f,
  );

// ---- AI3-08: the design specification ------------------------------------------------------------

/** `GET /workspace/projects/:id/spec` (404 while the switch is off). */
export const readSpec = (id: string, o: Opts = {}) =>
  memberFetch(`/workspace/projects/${enc(id)}/spec`, DesignSpec, { signal: o.signal }, o.f);

/** The spec as a PDF through J-41: 201 new, 200 the one already being made. */
export const createSpecExport = (id: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/spec/exports`,
    DesignSpecExport,
    { method: 'POST', body: {}, signal: o.signal },
    o.f,
  );

/** One spec PDF export, with a short-lived link once ready. */
export const readSpecExport = (id: string, exportId: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/spec/exports/${enc(exportId)}`,
    DesignSpecExport,
    { signal: o.signal },
    o.f,
  );

// ---- AI3-09: furniture specs -------------------------------------------------------------------

/** The project's furniture specs (404 while the switch is off). */
export const listFurnitureSpecs = (id: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/furniture-specs`,
    FurnitureSpecList,
    { signal: o.signal },
    o.f,
  );

/** One Tatva AI call, then code decides; one fresh Idempotency-Key per press. */
export const createFurnitureSpec = (id: string, body: CreateFurnitureSpecInput, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/furniture-specs`,
    FurnitureSpecView,
    {
      method: 'POST',
      body,
      signal: o.signal,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    },
    o.f,
  );

/** The member sets or clears values (409 when the spec changed since it was read). */
export const updateFurnitureSpec = (
  id: string,
  specId: string,
  body: UpdateFurnitureSpec,
  o: Opts = {},
) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/furniture-specs/${enc(specId)}`,
    FurnitureSpecView,
    { method: 'PATCH', body, signal: o.signal },
    o.f,
  );

export const deleteFurnitureSpec = (id: string, specId: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/furniture-specs/${enc(specId)}`,
    null,
    { method: 'DELETE', signal: o.signal },
    o.f,
  );

// ---- AI3-10: engineering checks ------------------------------------------------------------------

/** The newest engineering check run (404 while the switch is off). */
export const getEngineeringChecks = (id: string, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/validation`,
    EngineeringCheckLatest,
    { signal: o.signal },
    o.f,
  );

/** Run the Tatva checks in code (no Tatva AI call); one fresh Idempotency-Key per press. */
export const validateProject = (id: string, body: ValidateProjectRequest, o: Opts = {}) =>
  memberFetch(
    `/workspace/projects/${enc(id)}/validate`,
    EngineeringCheckRun,
    {
      method: 'POST',
      body,
      signal: o.signal,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    },
    o.f,
  );
