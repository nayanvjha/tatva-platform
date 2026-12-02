import {
  AiImageRun,
  ApproximateSceneCheck,
  ApproximateSceneResult,
  FromThisDesign,
  WorkspaceSceneSizes,
  CreateTurnResponse,
  ProjectMemoryList,
  PromptAssistResponse,
  WorkspaceTurnList,
  RedesignVersion,
  StartEditResponse,
  StartSegmentsResponse,
  RedesignVersionList,
  WorkspaceProject,
  WorkspaceProjectList,
  WorkspaceReading,
  WorkspaceRoomTypeList,
  WorkspaceRun,
  ConceptDesignReport,
  WorkspaceDesignStatuses,
  DesignSpec,
  DesignSpecExport,
  FurnitureSpecList,
  EngineeringCheckLatest,
  EngineeringCheckRun,
  type ValidateProjectRequest,
  FurnitureSpecView,
  type CreateFurnitureSpecInput,
  type UpdateFurnitureSpec,
  ConceptSimilarProducts,
  SavedMoodboardBoard,
  WorkspaceRoomOptions,
  type UpdateWorkspaceRoomOptions,
  WorkspaceLocks,
  type UpdateWorkspaceLocks,
  WorkspaceStyleList,
  workspaceRoomTypeList,
  type AddWorkspaceReference,
  type ApproximateSceneRequest,
  type CreateTurnRequest,
  type CreateWorkspaceProject,
  type EditRegionRequest,
  type StartSegmentsRequest,
  type GenerateConceptsRequest,
  type ImageConceptBody,
  type PatchWorkspaceReading,
  type PatchWorkspaceReference,
  type PromptAssistRequest,
  type StartWorkspaceReading,
  type UpdateWorkspaceSettings,
  type WorkspaceRoomTypeItem,
  type WorkspacePreferences,
  type WorkspaceSettings,
  type WorkspaceStyleItem,
  type WorkspaceTurn,
} from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { z } from 'zod';
import {
  POLL_MAX_FAILURES,
  POLL_STALL_MS,
  nextPollDelay,
  pollBusy,
  pollSignature,
  sameDraft,
  withoutPreferences,
} from '@/components/ai-workspace/workspace-model';
import { api, ApiError, NetworkError } from './api';
import type { RequestOptions } from './api/client';
import { useIsOffline } from './connection';
import { readCache, writeCache } from './offline-cache';

/**
 * ARD 04B: the AI Redesign workspace on the phone (code name `workspace`, D-ARD-01). The routes are
 * the ones 03C built (`/workspace/projects[...]`, `/workspace/styles`, `/workspace/room-types`) plus
 * the existing versions routes. Every call answers a typed result instead of throwing, as the web
 * client does, so the screens read one shape: `{ ok: true, data }` or `{ ok: false, status, code }`.
 * Screen ids are the section numbers of `04-PRODUCT-SPEC/02-SCREEN-SPECS.md`.
 */

const enc = encodeURIComponent;
const NoContent = z.undefined();
const keys = new IdempotencyKeys();

/**
 * ARD 09: the project payload, read tolerantly. A server (or a 24 h offline copy) from before
 * ARD 09 has no edit fields; they read as "Change one part" off, no edits and no objects, so the
 * screen still opens instead of failing to parse.
 */
export const ProjectPayload = z.preprocess((v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const o = v as Record<string, unknown>;
  const limits =
    o.limits && typeof o.limits === 'object'
      ? { edit_feather_px: 0, ...(o.limits as Record<string, unknown>) }
      : o.limits;
  return {
    edits_state: 'off',
    edits: [],
    edit_uses: {},
    segments: { state: 'off', run_id: null, version_id: null, items: [] },
    ...o,
    limits,
  };
}, WorkspaceProject) as unknown as z.ZodType<WorkspaceProject>;

export const WS_SCREEN = {
  home: 'WS-1',
  project: 'WS-2',
  settings: 'WS-3',
  versions: 'WS-4.8',
  // AI3-07 "Start from an idea".
  idea: 'WS-IDEA',
};

export type WsFailure = {
  ok: false;
  /** 0 when no answer reached the phone. */
  status: number;
  code: string;
  details: Record<string, unknown>;
  aborted?: boolean;
};
export type WsResult<T> = { ok: true; data: T } | WsFailure;

/** The failure shape of anything a request threw. */
export function failureOf(err: unknown): WsFailure {
  if (err instanceof ApiError)
    return { ok: false, status: err.status, code: err.code, details: err.details };
  if (err instanceof NetworkError)
    return { ok: false, status: 0, code: 'NETWORK', details: {}, aborted: err.aborted };
  return { ok: false, status: 0, code: 'UNKNOWN', details: {} };
}

async function call<T>(path: string, req: RequestOptions<T>): Promise<WsResult<T>> {
  try {
    return { ok: true, data: await api.request(path, req) };
  } catch (err) {
    return failureOf(err);
  }
}

type Opts = { signal?: AbortSignal };

export const workspaceApi = {
  /**
   * AI3-07 "Start from an idea" (`POST /ai/images/concepts`): one idempotency key per press,
   * released after success, so a retry after a lost answer is the same run.
   */
  startConcept: async (body: ImageConceptBody, pressId: string) => {
    const action = `ws-idea:${pressId}`;
    const r = await call('/ai/images/concepts', {
      method: 'POST',
      body,
      schema: AiImageRun,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.idea,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  /** AI3-07: one image run of the caller's (404 for anyone else's). */
  imageRun: (runId: string, o: Opts = {}) =>
    call(`/ai/images/runs/${enc(runId)}`, {
      schema: AiImageRun,
      screenId: WS_SCREEN.idea,
      signal: o.signal,
    }),
  list: (before?: string | null, o: Opts = {}) =>
    call(`/workspace/projects${before ? `?before=${enc(before)}` : ''}`, {
      schema: WorkspaceProjectList,
      screenId: WS_SCREEN.home,
      signal: o.signal,
    }),
  /** One key per new design; released after success so the next press is a new design. */
  create: async (body: CreateWorkspaceProject) => {
    const action = `ws-create:${JSON.stringify(body)}`;
    const r = await call('/workspace/projects', {
      method: 'POST',
      body,
      schema: ProjectPayload,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.home,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  get: (id: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}`, {
      schema: ProjectPayload,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  patch: (id: string, body: UpdateWorkspaceSettings, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}`, {
      method: 'PATCH',
      body,
      schema: ProjectPayload,
      screenId: WS_SCREEN.settings,
      signal: o.signal,
    }),
  remove: (id: string) =>
    call(`/workspace/projects/${enc(id)}`, {
      method: 'DELETE',
      schema: NoContent,
      screenId: WS_SCREEN.home,
    }),
  /**
   * One idempotency key per press (`IdempotencyKeys`, as `lib/redesign.ts`): a retry of the same
   * press after a lost answer reuses it; it is released only after success.
   */
  generate: async (id: string, body: GenerateConceptsRequest, pressId: string, o: Opts = {}) => {
    const action = `ws-generate:${id}:${pressId}`;
    const r = await call(`/workspace/projects/${enc(id)}/generations`, {
      method: 'POST',
      body,
      schema: WorkspaceRun,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.project,
      signal: o.signal,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  /** T2 lock elements: the parts of one design kept for the next redesign (none until set). */
  locks: (id: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/locks`, {
      schema: WorkspaceLocks,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** T2 lock elements: replaces the whole list (an empty list clears it). */
  setLocks: (id: string, body: UpdateWorkspaceLocks, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/locks`, {
      method: 'PUT',
      body,
      schema: WorkspaceLocks,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /**
   * T2 lock elements: "Redesign the rest", the Generate body from the kept design's picture with
   * the saved locks. One idempotency key per press, as `generate`.
   */
  generateKeeping: async (
    id: string,
    body: GenerateConceptsRequest,
    pressId: string,
    o: Opts = {},
  ) => {
    const action = `ws-generate-keeping:${id}:${pressId}`;
    const r = await call(`/workspace/projects/${enc(id)}/locks/generations`, {
      method: 'POST',
      body,
      schema: WorkspaceRun,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.project,
      signal: o.signal,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  /** AIA-5: the "Design details" of one concept (stored data only; no AI call). */
  conceptReport: (id: string, outputId: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/concepts/${enc(outputId)}/report`, {
      schema: ConceptDesignReport,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /**
   * T2-3: "Make the moodboard" from one concept: a private made-with-AI board, composed (palette
   * with each colour's job, material cards, lighting). No AI call. One key per press.
   */
  conceptMoodboard: async (id: string, outputId: string, pressId: string) => {
    const action = `ws-moodboard:${id}:${outputId}:${pressId}`;
    const r = await call(`/workspace/projects/${enc(id)}/concepts/${enc(outputId)}/moodboard`, {
      method: 'POST',
      schema: SavedMoodboardBoard,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.project,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  /** RR-7: similar real catalogue products for one concept (empty when none match; no price). */
  /** AI3-02: the honest status of every made concept and room of this project. */
  designStatus: (id: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/design-status`, {
      schema: WorkspaceDesignStatuses,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** AI3-08: the dimensioned design specification (404 while the switch is off). */
  spec: (id: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/spec`, {
      schema: DesignSpec,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** AI3-08: ask for the spec as a PDF (J-41); 201 new, 200 the one already being made. */
  createSpecExport: async (id: string, pressId: string) => {
    const action = `ws-spec-pdf:${id}:${pressId}`;
    const r = await call(`/workspace/projects/${enc(id)}/spec/exports`, {
      method: 'POST',
      body: {},
      schema: DesignSpecExport,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.project,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  /** AI3-08: one spec PDF export, with a short-lived link once ready. */
  specExport: (id: string, exportId: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/spec/exports/${enc(exportId)}`, {
      schema: DesignSpecExport,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** AI3-10: the newest engineering check run (404 while the switch is off). */
  engineeringChecks: (id: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/validation`, {
      schema: EngineeringCheckLatest,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** AI3-10: run the Tatva checks in code (no Tatva AI call); one key per press. */
  validateProject: async (id: string, body: ValidateProjectRequest, pressId: string) => {
    const action = `ws-validate:${id}:${pressId}`;
    const r = await call(`/workspace/projects/${enc(id)}/validate`, {
      method: 'POST',
      body,
      schema: EngineeringCheckRun,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.project,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  /** AI3-09: the project's furniture specs (404 while the switch is off). */
  furnitureSpecs: (id: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/furniture-specs`, {
      schema: FurnitureSpecList,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** AI3-09: one Tatva AI call, then code decides; one key per press, released after success. */
  createFurnitureSpec: async (id: string, body: CreateFurnitureSpecInput, pressId: string) => {
    const action = `ws-furniture:${id}:${pressId}`;
    const r = await call(`/workspace/projects/${enc(id)}/furniture-specs`, {
      method: 'POST',
      body,
      schema: FurnitureSpecView,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.project,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  /** AI3-09: the member sets or clears values (409 when the spec changed since it was read). */
  updateFurnitureSpec: (id: string, specId: string, body: UpdateFurnitureSpec, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/furniture-specs/${enc(specId)}`, {
      method: 'PATCH',
      body,
      schema: FurnitureSpecView,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  removeFurnitureSpec: (id: string, specId: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/furniture-specs/${enc(specId)}`, {
      method: 'DELETE',
      schema: NoContent,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  conceptProducts: (id: string, outputId: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/concepts/${enc(outputId)}/products`, {
      schema: ConceptSimilarProducts,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** RR-8: the budget band, the wall's direction and the Vastu guidance for that wall. */
  roomOptions: (id: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/room-options`, {
      schema: WorkspaceRoomOptions,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** RR-8: set or clear the budget band or the wall's direction (null clears). */
  setRoomOptions: (id: string, body: UpdateWorkspaceRoomOptions, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/room-options`, {
      method: 'PATCH',
      body,
      schema: WorkspaceRoomOptions,
      screenId: WS_SCREEN.settings,
      signal: o.signal,
    }),
  /** ARD 05: start the room reading, or read again with a new nonce. */
  startReading: (id: string, body: StartWorkspaceReading, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/reading`, {
      method: 'POST',
      body,
      schema: WorkspaceReading,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** ARD 05: the person's corrections to the reading. */
  editReading: (id: string, body: PatchWorkspaceReading, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/reading`, {
      method: 'PATCH',
      body,
      schema: WorkspaceReading,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** ARD 05: Cancel while the room is being read (the existing AI run route). */
  cancelRun: (runId: string, o: Opts = {}) =>
    call(`/ai/runs/${enc(runId)}/cancel`, {
      method: 'POST',
      schema: NoContent,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /**
   * ARD 06 (21b): "Improve" rewrites the describe box words. Not a use and nothing is stored, so
   * no idempotency key; the caller decides what to do with the answer.
   */
  promptAssist: (id: string, body: PromptAssistRequest, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/prompt-assist`, {
      method: 'POST',
      body,
      schema: PromptAssistResponse,
      screenId: WS_SCREEN.settings,
      signal: o.signal,
    }),
  /** ARD 08: attach an uploaded `ai_reference` picture; answers the whole project. */
  addReference: (id: string, body: AddWorkspaceReference, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/references`, {
      method: 'POST',
      body,
      schema: ProjectPayload,
      screenId: WS_SCREEN.settings,
      signal: o.signal,
    }),
  /** ARD 08: change a reference's role (no new reading), or `{ retry: true }` to read it again. */
  patchReference: (id: string, refId: string, body: PatchWorkspaceReference, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/references/${enc(refId)}`, {
      method: 'PATCH',
      body,
      schema: ProjectPayload,
      screenId: WS_SCREEN.settings,
      signal: o.signal,
    }),
  /** AI3-06: "What Tatva remembers" for this project (404 while the switch is off). */
  memory: (id: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/memory`, {
      schema: ProjectMemoryList,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** AI3-06: remove one remembered line. */
  removeMemory: (id: string, memoryId: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/memory/${enc(memoryId)}`, {
      method: 'DELETE',
      schema: NoContent,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** ARD 08: remove a reference (the server deletes its picture too). */
  removeReference: (id: string, refId: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/references/${enc(refId)}`, {
      method: 'DELETE',
      schema: NoContent,
      screenId: WS_SCREEN.settings,
      signal: o.signal,
    }),
  /**
   * ARD 09: one region edit. The body carries its own `nonce` (a fresh one per press; a resend after
   * a lost answer reuses it), so the server replays the same edit instead of making a second one.
   */
  startEdit: (id: string, body: EditRegionRequest, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/edits`, {
      method: 'POST',
      body,
      schema: StartEditResponse,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** ARD 09: find the objects of a version for tap-to-select (404 while segmentation is off). */
  startSegments: (id: string, body: StartSegmentsRequest, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/segments`, {
      method: 'POST',
      body,
      schema: StartSegmentsResponse,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /**
   * ARD 10: one chat message. The body carries its own `nonce` (new per send, reused on a resend of
   * the same message), so a lost answer never makes a second turn. Busy and provider failure are a
   * 200 with a `blocked` or `failed` assistant turn, not an error.
   */
  sendTurn: (id: string, body: CreateTurnRequest, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/turns`, {
      method: 'POST',
      body,
      schema: CreateTurnResponse,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /**
   * ARD 11: "Make an approximate room". Sizes are only what the member typed; the answer names the
   * new room designer project and which furniture refs were placed.
   */
  createScene: (id: string, body: ApproximateSceneRequest, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/scene`, {
      method: 'POST',
      body,
      schema: ApproximateSceneResult,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** T2-7a: the sizes typed for this project's newest approximate room (to prefill the sheet). */
  sceneSizes: (id: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/scene-sizes`, {
      schema: WorkspaceSceneSizes,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** T2-7b, T2-7c: the concept's pieces in a room and up to three clearance lines (estimates). */
  sceneCheck: (id: string, designId: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/scenes/${enc(designId)}/check`, {
      schema: ApproximateSceneCheck,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** T2-7d: the 3D rooms and moodboards made from the same concept as a board or a room. */
  fromDesign: (by: { board_id: string } | { design_project_id: string }, o: Opts = {}) =>
    call(
      'board_id' in by
        ? `/workspace/from-design?board_id=${enc(by.board_id)}`
        : `/workspace/from-design?design_project_id=${enc(by.design_project_id)}`,
      { schema: FromThisDesign, screenId: WS_SCREEN.project, signal: o.signal },
    ),
  /** ARD 10: older turns for "Show earlier messages" (newest first, `next` cursor). */
  turns: (id: string, q: { before?: string | null; limit?: number } = {}, o: Opts = {}) => {
    const params = [
      q.before ? `before=${enc(q.before)}` : null,
      q.limit ? `limit=${q.limit}` : null,
    ].filter(Boolean);
    return call(
      `/workspace/projects/${enc(id)}/turns${params.length ? `?${params.join('&')}` : ''}`,
      {
        schema: WorkspaceTurnList,
        screenId: WS_SCREEN.project,
        signal: o.signal,
      },
    );
  },
  keep: (id: string, outputId: string, o: Opts = {}) =>
    call(`/workspace/projects/${enc(id)}/versions/${enc(outputId)}/keep`, {
      method: 'POST',
      schema: ProjectPayload,
      screenId: WS_SCREEN.project,
      signal: o.signal,
    }),
  /** Public routes (D-ARD-14); still 404 while `ai_workspace` is off. */
  styles: (o: Opts = {}) =>
    call('/workspace/styles', {
      schema: WorkspaceStyleList,
      screenId: WS_SCREEN.settings,
      signal: o.signal,
    }),
  roomTypes: (o: Opts = {}) =>
    call('/workspace/room-types', {
      schema: WorkspaceRoomTypeList,
      screenId: WS_SCREEN.settings,
      signal: o.signal,
    }),
  // ---- versions (EC-011 routes) ----
  restore: async (versionId: string, expected: string | null, o: Opts = {}) => {
    const action = `ws-restore:${versionId}:${expected ?? ''}`;
    const r = await call(`/rooms/versions/${enc(versionId)}/restore`, {
      method: 'POST',
      body: { expected_current_version_id: expected },
      schema: RedesignVersionList,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.versions,
      signal: o.signal,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  /** ARD 10: Branch adds a `copy` to the same project and makes it current. */
  branch: async (versionId: string, o: Opts = {}) => {
    const action = `ws-branch:${versionId}`;
    const r = await call(`/rooms/versions/${enc(versionId)}/duplicate`, {
      method: 'POST',
      body: { same_project: true },
      schema: RedesignVersionList,
      idempotencyKey: keys.keyFor(action),
      screenId: WS_SCREEN.versions,
      signal: o.signal,
    });
    if (r.ok) keys.release(action);
    return r;
  },
  /** ARD 10: the version's name (`label`, 60 characters; an empty one clears it). */
  rename: (versionId: string, label: string, o: Opts = {}) =>
    call(`/rooms/versions/${enc(versionId)}`, {
      method: 'PATCH',
      body: { label },
      schema: RedesignVersion,
      screenId: WS_SCREEN.versions,
      signal: o.signal,
    }),
};

/** The 24 h read-only copy of one project (`lib/offline-cache.ts`). */
export const projectCacheKey = (id: string) => `ws:project:${id}`;
export const LIST_CACHE_KEY = 'ws:projects';

/** A uuid as the routes take it; anything else is the not-found state without a request. */
export const isUuid = (v: string | undefined | null): v is string =>
  !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// ---- the two public lists ------------------------------------------------------------------------

/**
 * ARD 07: the style cards (`WorkspaceStyleList`) and Auto's words; `auto` is null until loaded.
 * `retry` reads the list again after "Styles did not load".
 */
export type StyleLoad = {
  state: 'loading' | 'ready' | 'failed';
  items: WorkspaceStyleItem[];
  auto: { label: string; description: string } | null;
  retry?: () => void;
};

/**
 * Room types (`GET /workspace/room-types`; the same fixed list from contracts if it fails) and
 * styles (`GET /workspace/styles`; Auto still works and Retry reads again if it fails), as the web.
 */
export function useWorkspaceData(): { roomTypes: WorkspaceRoomTypeItem[]; styleLoad: StyleLoad } {
  const [roomTypes, setRoomTypes] = useState<WorkspaceRoomTypeItem[]>(
    () => workspaceRoomTypeList().items,
  );
  const [styles, setStyles] = useState<Omit<StyleLoad, 'retry'>>({
    state: 'loading',
    items: [],
    auto: null,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    void workspaceApi.roomTypes({ signal: ctrl.signal }).then((r) => {
      if (!ctrl.signal.aborted && r.ok) setRoomTypes(r.data.items);
    });
    return () => ctrl.abort();
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    void workspaceApi.styles({ signal: ctrl.signal }).then((r) => {
      if (ctrl.signal.aborted) return;
      setStyles(
        r.ok
          ? { state: 'ready', items: r.data.items, auto: r.data.auto }
          : { state: 'failed', items: [], auto: null },
      );
    });
    return () => ctrl.abort();
  }, [attempt]);
  const retry = useCallback(() => {
    setStyles((s) => ({ ...s, state: 'loading' }));
    setAttempt((n) => n + 1);
  }, []);
  return { roomTypes, styleLoad: { ...styles, retry } };
}

// ---- the projects list (home) --------------------------------------------------------------------

export type ListStatus = 'loading' | 'ready' | 'failed';

export function useWorkspaceProjects() {
  const [status, setStatus] = useState<ListStatus>('loading');
  const [items, setItems] = useState<WorkspaceProjectList['items']>([]);
  const [next, setNext] = useState<string | null>(null);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const alive = useRef(true);

  const handle = useCallback(async (r: WsResult<WorkspaceProjectList>) => {
    if (!alive.current) return;
    if (r.ok) {
      setItems(r.data.items);
      setNext(r.data.next);
      setCachedAt(null);
      setStatus('ready');
      writeCache(LIST_CACHE_KEY, r.data);
      return;
    }
    if (r.status === 0) {
      const cached = await readCache(LIST_CACHE_KEY, WorkspaceProjectList);
      if (!alive.current) return;
      if (cached) {
        setItems(cached.value.items);
        setNext(null);
        setCachedAt(cached.savedAt);
        setStatus('ready');
        return;
      }
    }
    setStatus('failed');
  }, []);

  const loadMore = useCallback(async () => {
    if (!next || more) return;
    setMore(true);
    const r = await workspaceApi.list(next);
    if (!alive.current) return;
    setMore(false);
    if (r.ok) {
      setItems((list) => [
        ...list,
        ...r.data.items.filter((x) => !list.some((y) => y.id === x.id)),
      ]);
      setNext(r.data.next);
    }
  }, [next, more]);

  const remove = useCallback(async (id: string) => {
    const r = await workspaceApi.remove(id);
    if (r.ok && alive.current) setItems((list) => list.filter((x) => x.id !== id));
    return r;
  }, []);

  const rename = useCallback(async (id: string, title: string) => {
    const r = await workspaceApi.patch(id, { title });
    if (r.ok && alive.current)
      setItems((list) => list.map((x) => (x.id === id ? { ...x, title: r.data.title } : x)));
    return r;
  }, []);

  const load = useCallback(() => workspaceApi.list().then((r) => handle(r)), [handle]);

  useEffect(() => {
    alive.current = true;
    void workspaceApi.list().then((r) => handle(r));
    return () => {
      alive.current = false;
    };
  }, [handle]);

  const reload = useCallback(() => {
    setStatus('loading');
    void load();
  }, [load]);

  return { status, items, next, more, cachedAt, reload, loadMore, remove, rename };
}

// ---- one open project: the only poller on the screen ---------------------------------------------

export type LoadStatus = 'loading' | 'ready' | 'not_found' | 'failed';
export type RefreshStatus = 'idle' | 'live' | 'stopped' | 'stalled';
export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'failed';

export const DRAFT_DEBOUNCE_MS = 800;

export type Selection =
  | { kind: 'concept'; runId: string; outputId: string }
  | { kind: 'version'; versionId: string }
  | { kind: 'original' };

export interface WorkspaceProjectHook {
  status: LoadStatus;
  project: WorkspaceProject | null;
  /** When the project on screen is the offline copy: when it was saved (read-only). */
  cachedAt: string | null;
  draft: WorkspaceSettings;
  refresh: RefreshStatus;
  save: SaveStatus;
  selected: Selection | null;
  select: (s: Selection | null) => void;
  reload: () => void;
  saveDraft: (next: WorkspaceSettings) => void;
  setTitle: (title: string) => Promise<WsResult<WorkspaceProject>>;
  generate: (body: GenerateConceptsRequest, pressId: string) => Promise<WsResult<WorkspaceRun>>;
  /** T2 lock elements: as `generate`, keeping the saved locks (`POST .../locks/generations`). */
  generateKeeping: (
    body: GenerateConceptsRequest,
    pressId: string,
  ) => Promise<WsResult<WorkspaceRun>>;
  keep: (outputId: string) => Promise<WsResult<WorkspaceProject>>;
  restore: (versionId: string) => Promise<WsResult<RedesignVersionList>>;
  /** ARD 10: Branch (a copy in the same project, made current and selected). */
  branch: (versionId: string) => Promise<WsResult<RedesignVersionList>>;
  /** ARD 10: rename with `label`. */
  rename: (versionId: string, label: string) => Promise<WsResult<RedesignVersion>>;
  /**
   * ARD 10: send one chat message; the two turns join the payload at once and the one poller reads
   * the project again to follow what the turn started (no chat poller).
   */
  sendTurn: (body: CreateTurnRequest) => Promise<WsResult<CreateTurnResponse>>;
  /** ARD 10: a page of older turns ("Show earlier messages"). */
  olderTurns: (before: string | null) => Promise<WsResult<WorkspaceTurnList>>;
  /** ARD 11: make an approximate room; the project is read again after a success (`scene_projects`). */
  createScene: (body: ApproximateSceneRequest) => Promise<WsResult<ApproximateSceneResult>>;
  /** ARD 05: start the room reading, or read again (a new nonce). */
  startReading: (body: StartWorkspaceReading) => Promise<WsResult<WorkspaceReading>>;
  /** ARD 05: the person's correction to the reading. */
  editReading: (body: PatchWorkspaceReading) => Promise<WsResult<WorkspaceReading>>;
  /** ARD 05: Cancel while the room is being read. */
  cancelReading: () => Promise<WsResult<undefined>>;
  /**
   * ARD 07: an explicit edit of what Tatva remembers (remove a chip, or Clear). The only save that
   * sends `settings.preferences`; every routine save and Generate leaves it out.
   */
  setPreferences: (prefs: WorkspacePreferences) => Promise<WsResult<WorkspaceProject>>;
  /** ARD 08: attach an uploaded inspiration picture; the poller then follows its reading. */
  addReference: (body: AddWorkspaceReference) => Promise<WsResult<WorkspaceProject>>;
  /** ARD 08: change a reference's role, or read it again (`{ retry: true }`). */
  patchReference: (
    refId: string,
    body: PatchWorkspaceReference,
  ) => Promise<WsResult<WorkspaceProject>>;
  /** ARD 08: remove a reference and its picture. */
  removeReference: (refId: string) => Promise<WsResult<undefined>>;
  /** ARD 09: start a region edit; the poller then follows its stages. */
  startEdit: (body: EditRegionRequest) => Promise<WsResult<StartEditResponse>>;
  /** ARD 09: find the objects of a version for tap-to-select; the poller follows it. */
  startSegments: (body: StartSegmentsRequest) => Promise<WsResult<StartSegmentsResponse>>;
}

/** ARD 10: turns merged by id (a newer copy wins), oldest first. */
export function withTurns(
  base: readonly WorkspaceTurn[],
  more: readonly WorkspaceTurn[],
): WorkspaceTurn[] {
  const byId = new Map<string, WorkspaceTurn>();
  for (const x of [...base, ...more]) byId.set(x.id, x);
  return [...byId.values()].sort(
    (a, b) =>
      a.created_at.localeCompare(b.created_at) ||
      (a.role === b.role ? 0 : a.role === 'member' ? -1 : 1),
  );
}

const transient = (r: WsFailure) => r.status === 0 || r.status >= 500;
const asleep = (s: AppStateStatus) => s === 'background' || s === 'inactive';

/**
 * One open AI Redesign project (04B E.State), the same contract as the web hook (04A):
 * - ARD 09: also keeps polling while a region edit is queued or running or objects are being found
 *   (`pollBusy`), with no second poller.
 * - Reads `GET /workspace/projects/:id`; polls only while a run is active: 2 s, then doubling to
 *   15 s; back to 2 s when the run's stage or concept count changes; stops when no run is active.
 * - Sleeps while the app is in the background or inactive (`AppState`) and while the phone is
 *   offline (NetInfo); on `active` or back online it reads at once and resumes.
 * - Every request has an AbortController and a sequence number (a newer read wins); unmount and a
 *   project change abort everything and clear every timer, so no state is set afterwards.
 * - 5 failed reads in a row stop it ("refresh stopped", Retry); one active run without a change for
 *   10 minutes stops it ("stalled", Refresh); a 404 is the not-found state.
 * - The last payload is cached for 24 h; offline, the cached copy shows read-only.
 * - The settings draft is saved with `PATCH` 800 ms after the last change.
 */
export function useWorkspaceProject(projectId: string): WorkspaceProjectHook {
  const offline = useIsOffline();
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [project, setProject] = useState<WorkspaceProject | null>(null);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [draft, setDraftState] = useState<WorkspaceSettings>({});
  const draftRef = useRef<WorkspaceSettings>({});
  const setDraft = useCallback((d: WorkspaceSettings) => {
    draftRef.current = d;
    setDraftState(d);
  }, []);
  const [refresh, setRefresh] = useState<RefreshStatus>('idle');
  const [save, setSave] = useState<SaveStatus>('idle');
  const [selected, select] = useState<Selection | null>(null);

  const alive = useRef(true);
  const seq = useRef(0);
  const readCtrl = useRef<AbortController | null>(null);
  const writes = useRef(new Set<AbortController>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const delay = useRef<number | null>(null);
  const failures = useRef(0);
  const signature = useRef('');
  const signatureSince = useRef(0);
  const refreshRef = useRef<RefreshStatus>('idle');
  const projectRef = useRef<WorkspaceProject | null>(null);
  const draftLoaded = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveCtrl = useRef<AbortController | null>(null);
  const saveDelay = useRef<number | null>(null);
  const pendingDraft = useRef<WorkspaceSettings | null>(null);
  const appState = useRef<AppStateStatus>('active');
  const offlineRef = useRef(offline);
  useEffect(() => {
    offlineRef.current = offline;
  }, [offline]);

  const sleeping = () => asleep(appState.current) || offlineRef.current;
  const setRefreshBoth = (r: RefreshStatus) => {
    refreshRef.current = r;
    setRefresh(r);
  };
  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const readRef = useRef<() => void>(() => undefined);
  const sendRef = useRef<() => void>(() => undefined);

  const schedule = useCallback(() => {
    clearTimer();
    const p = projectRef.current;
    // ARD 05: the reading keeps the same poller alive until it is terminal.
    const active = p ? pollBusy(p) : false;
    if (!active && failures.current === 0) {
      delay.current = null;
      setRefreshBoth('idle');
      return;
    }
    if (active && failures.current === 0 && Date.now() - signatureSince.current >= POLL_STALL_MS) {
      setRefreshBoth('stalled');
      return;
    }
    setRefreshBoth('live');
    if (sleeping()) return; // resumed by the AppState or connection listener
    delay.current = nextPollDelay(delay.current);
    timer.current = setTimeout(() => readRef.current(), delay.current);
  }, []);

  const apply = useCallback(
    (p: WorkspaceProject) => {
      projectRef.current = p;
      setProject(p);
      setStatus('ready');
      if (!draftLoaded.current) {
        draftLoaded.current = true;
        setDraft(p.settings);
      }
      const sig = pollSignature(p);
      if (sig !== signature.current) {
        signature.current = sig;
        signatureSince.current = Date.now();
        delay.current = null;
      }
    },
    [setDraft],
  );

  const read = useCallback(async () => {
    clearTimer();
    readCtrl.current?.abort();
    const ctrl = new AbortController();
    readCtrl.current = ctrl;
    const mine = ++seq.current;
    const r = await workspaceApi.get(projectId, { signal: ctrl.signal });
    if (!alive.current || ctrl.signal.aborted || mine !== seq.current) return;
    readCtrl.current = null;
    if (r.ok) {
      failures.current = 0;
      setCachedAt(null);
      apply(r.data);
      writeCache(projectCacheKey(projectId), r.data);
      schedule();
      return;
    }
    if (r.status === 404) {
      projectRef.current = null;
      setProject(null);
      setStatus('not_found');
      setRefreshBoth('idle');
      return;
    }
    if (transient(r)) {
      // Offline at open: the last copy, read-only.
      if (!projectRef.current && r.status === 0) {
        const cached = await readCache(projectCacheKey(projectId), ProjectPayload);
        if (!alive.current || mine !== seq.current) return;
        if (cached) {
          apply(cached.value);
          setCachedAt(cached.savedAt);
        }
      }
      failures.current += 1;
      if (failures.current >= POLL_MAX_FAILURES) {
        if (!projectRef.current) setStatus('failed');
        setRefreshBoth('stopped');
        return;
      }
      schedule();
      return;
    }
    if (!projectRef.current) setStatus('failed');
    setRefreshBoth('stopped');
  }, [projectId, apply, schedule]);
  useEffect(() => {
    readRef.current = () => void read();
  }, [read]);

  const reload = useCallback(() => {
    failures.current = 0;
    delay.current = null;
    signatureSince.current = Date.now();
    void read();
  }, [read]);

  // Load on open; a project change or unmount drops everything in flight.
  useEffect(() => {
    alive.current = true;
    const live = writes.current;
    draftLoaded.current = false;
    projectRef.current = null;
    readRef.current();
    return () => {
      alive.current = false;
      clearTimer();
      readCtrl.current?.abort();
      saveCtrl.current?.abort();
      if (saveTimer.current) clearTimeout(saveTimer.current);
      for (const c of live) c.abort();
      live.clear();
    };
  }, [read]);

  // Background or inactive: no timers and no read in flight. Active again: read at once.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      const was = appState.current;
      appState.current = next;
      if (asleep(next)) {
        clearTimer();
        readCtrl.current?.abort();
        readCtrl.current = null;
        return;
      }
      if (next === 'active' && asleep(was) && projectRef.current && !offlineRef.current) {
        failures.current = 0;
        delay.current = null;
        void read();
      }
    });
    return () => sub.remove();
  }, [read]);

  // Offline: no timers. Back online: read at once and resume.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (offline) {
      clearTimer();
    } else if (wasOffline.current && !asleep(appState.current)) {
      failures.current = 0;
      delay.current = null;
      void read();
    }
    wasOffline.current = offline;
  }, [offline, read]);

  /** One write with its own controller, aborted on unmount. */
  const write = useCallback(
    async <T>(run: (signal: AbortSignal) => Promise<WsResult<T>>): Promise<WsResult<T>> => {
      const ctrl = new AbortController();
      writes.current.add(ctrl);
      try {
        return await run(ctrl.signal);
      } finally {
        writes.current.delete(ctrl);
      }
    },
    [],
  );

  /**
   * A PATCH answered: take the returned settings (with the stored preferences), the Vastu panel
   * (ARD 07: it follows `settings.vastu`) and the time stamp. Runs and versions keep the poller's
   * copy so an older PATCH answer never rolls a newer poll back.
   */
  const takeSaved = useCallback((saved: WorkspaceProject) => {
    const merged = projectRef.current
      ? {
          ...projectRef.current,
          settings: saved.settings,
          updated_at: saved.updated_at,
          vastu: saved.vastu,
        }
      : saved;
    projectRef.current = merged;
    setProject(merged);
  }, []);

  const sendDraft = useCallback(async () => {
    const next = pendingDraft.current;
    if (!next) return;
    saveCtrl.current?.abort();
    const ctrl = new AbortController();
    saveCtrl.current = ctrl;
    setSave('saving');
    // ARD 07: a routine save never sends the server-owned preferences.
    const r = await workspaceApi.patch(
      projectId,
      { settings: withoutPreferences(next) },
      { signal: ctrl.signal },
    );
    if (!alive.current || ctrl.signal.aborted) return;
    saveCtrl.current = null;
    if (r.ok) {
      if (pendingDraft.current === next) pendingDraft.current = null;
      saveDelay.current = null;
      setSave(pendingDraft.current ? 'pending' : 'saved');
      takeSaved(r.data);
      return;
    }
    setSave('failed');
    if (r.status === 0 || r.status >= 500 || r.status === 429) {
      saveDelay.current = nextPollDelay(saveDelay.current);
      saveTimer.current = setTimeout(() => sendRef.current(), saveDelay.current);
    }
  }, [projectId, takeSaved]);
  useEffect(() => {
    sendRef.current = () => void sendDraft();
  }, [sendDraft]);

  const saveDraft = useCallback(
    (next: WorkspaceSettings) => {
      setDraft(next);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveCtrl.current?.abort();
      const server = projectRef.current?.settings;
      if (server && sameDraft(server, next)) {
        pendingDraft.current = null;
        setSave((s) => (s === 'idle' ? 'idle' : 'saved'));
        return;
      }
      pendingDraft.current = next;
      setSave('pending');
      saveDelay.current = null;
      saveTimer.current = setTimeout(() => sendRef.current(), DRAFT_DEBOUNCE_MS);
    },
    [setDraft],
  );

  const setTitle = useCallback(
    async (title: string) => {
      const r = await write((signal) => workspaceApi.patch(projectId, { title }, { signal }));
      if (r.ok && alive.current && projectRef.current) {
        const merged = {
          ...projectRef.current,
          title: r.data.title,
          updated_at: r.data.updated_at,
        };
        projectRef.current = merged;
        setProject(merged);
      }
      return r;
    },
    [projectId, write],
  );

  const startRun = useCallback(
    async (
      body: GenerateConceptsRequest,
      send: (signal: AbortSignal) => Promise<WsResult<WorkspaceRun>>,
    ) => {
      const r = await write(send);
      if (!r.ok || !alive.current) return r;
      // The server saved the draft with the run: nothing is waiting any more.
      if (saveTimer.current) clearTimeout(saveTimer.current);
      pendingDraft.current = null;
      const p = projectRef.current;
      if (p) {
        const runs = [r.data, ...p.runs.filter((x) => x.run_id !== r.data.run_id)];
        // ARD 07: the request left the preferences out; the server kept them, and so does the copy.
        const settings =
          p.settings.preferences !== undefined
            ? { ...body.settings, preferences: p.settings.preferences }
            : body.settings;
        apply({ ...p, settings, runs });
      }
      select(null);
      failures.current = 0;
      delay.current = null;
      signatureSince.current = Date.now();
      schedule();
      return r;
    },
    [write, apply, schedule],
  );
  const generate = useCallback(
    (body: GenerateConceptsRequest, pressId: string) =>
      startRun(body, (signal) => workspaceApi.generate(projectId, body, pressId, { signal })),
    [projectId, startRun],
  );
  // T2 lock elements: the locked route saves the draft with the run too, so the same path follows.
  const generateKeeping = useCallback(
    (body: GenerateConceptsRequest, pressId: string) =>
      startRun(body, (signal) =>
        workspaceApi.generateKeeping(projectId, body, pressId, { signal }),
      ),
    [projectId, startRun],
  );

  const keep = useCallback(
    async (outputId: string) => {
      const r = await write((signal) => workspaceApi.keep(projectId, outputId, { signal }));
      if (r.ok && alive.current) {
        apply(r.data);
        setSave('saved');
      }
      return r;
    },
    [projectId, write, apply],
  );

  const withVersions = useCallback((list: RedesignVersionList) => {
    const p = projectRef.current;
    if (!p) return;
    const merged = { ...p, versions: list.items, current_version_id: list.current_version_id };
    projectRef.current = merged;
    setProject(merged);
  }, []);

  const restore = useCallback(
    async (versionId: string) => {
      const expected = projectRef.current?.current_version_id ?? null;
      const r = await write((signal) => workspaceApi.restore(versionId, expected, { signal }));
      if (!alive.current) return r;
      if (r.ok) withVersions(r.data);
      else if (r.code === 'DESIGN_VERSION_CONFLICT') reload();
      return r;
    },
    [write, withVersions, reload],
  );

  const branch = useCallback(
    async (versionId: string) => {
      const r = await write((signal) => workspaceApi.branch(versionId, { signal }));
      if (r.ok && alive.current) {
        withVersions(r.data);
        if (r.data.current_version_id)
          select({ kind: 'version', versionId: r.data.current_version_id });
      }
      return r;
    },
    [write, withVersions],
  );

  const rename = useCallback(
    async (versionId: string, label: string) => {
      const r = await write((signal) => workspaceApi.rename(versionId, label, { signal }));
      const p = projectRef.current;
      if (r.ok && alive.current && p) {
        const merged = { ...p, versions: p.versions.map((v) => (v.id === r.data.id ? r.data : v)) };
        projectRef.current = merged;
        setProject(merged);
      }
      return r;
    },
    [write],
  );

  const withReading = useCallback(
    (reading: WorkspaceReading) => {
      const p = projectRef.current;
      if (p) apply({ ...p, reading });
    },
    [apply],
  );

  const startReading = useCallback(
    async (body: StartWorkspaceReading) => {
      const r = await write((signal) => workspaceApi.startReading(projectId, body, { signal }));
      if (r.ok && alive.current) {
        withReading(r.data);
        failures.current = 0;
        delay.current = null;
        signatureSince.current = Date.now();
        schedule();
      }
      return r;
    },
    [projectId, write, withReading, schedule],
  );

  const editReading = useCallback(
    async (body: PatchWorkspaceReading) => {
      const r = await write((signal) => workspaceApi.editReading(projectId, body, { signal }));
      if (r.ok && alive.current) withReading(r.data);
      return r;
    },
    [projectId, write, withReading],
  );

  const cancelReading = useCallback(async (): Promise<WsResult<undefined>> => {
    const runId = projectRef.current?.reading?.run_id;
    if (!runId) return { ok: false, status: 0, code: 'NOT_FOUND', details: {} };
    const r = await write((signal) => workspaceApi.cancelRun(runId, { signal }));
    if (alive.current) reload();
    return r;
  }, [write, reload]);

  const setPreferences = useCallback(
    async (prefs: WorkspacePreferences) => {
      // The settings are replaced whole, so the edit carries the latest draft (a waiting routine
      // save goes with it) plus the new preferences.
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveCtrl.current?.abort();
      const base = withoutPreferences(pendingDraft.current ?? draftRef.current);
      setSave('saving');
      const r = await write((signal) =>
        workspaceApi.patch(projectId, { settings: { ...base, preferences: prefs } }, { signal }),
      );
      if (!alive.current) return r;
      if (r.ok) {
        pendingDraft.current = null;
        saveDelay.current = null;
        setSave('saved');
        takeSaved(r.data);
      } else {
        setSave('failed');
        if (pendingDraft.current) {
          saveTimer.current = setTimeout(() => sendRef.current(), DRAFT_DEBOUNCE_MS);
        }
      }
      return r;
    },
    [projectId, write, takeSaved],
  );

  /**
   * ARD 08: a reference answer carries the whole project; its references are taken and the poller
   * restarts from 2 s while one is being read. Runs keep the poller's copy (as `takeSaved`).
   */
  const takeReferences = useCallback(
    (saved: WorkspaceProject) => {
      const p = projectRef.current;
      apply(
        p
          ? {
              ...p,
              references: saved.references,
              references_state: saved.references_state,
              updated_at: saved.updated_at,
            }
          : saved,
      );
      failures.current = 0;
      delay.current = null;
      signatureSince.current = Date.now();
      schedule();
    },
    [apply, schedule],
  );

  const addReference = useCallback(
    async (body: AddWorkspaceReference) => {
      const r = await write((signal) => workspaceApi.addReference(projectId, body, { signal }));
      if (r.ok && alive.current) takeReferences(r.data);
      return r;
    },
    [projectId, write, takeReferences],
  );

  const patchReference = useCallback(
    async (refId: string, body: PatchWorkspaceReference) => {
      const r = await write((signal) =>
        workspaceApi.patchReference(projectId, refId, body, { signal }),
      );
      if (r.ok && alive.current) takeReferences(r.data);
      return r;
    },
    [projectId, write, takeReferences],
  );

  const removeReference = useCallback(
    async (refId: string) => {
      const r = await write((signal) => workspaceApi.removeReference(projectId, refId, { signal }));
      const p = projectRef.current;
      if (r.ok && alive.current && p) {
        apply({ ...p, references: p.references.filter((x) => x.id !== refId) });
        schedule();
      }
      return r;
    },
    [projectId, write, apply, schedule],
  );

  /** ARD 09: after a 202 the poller restarts from 2 s and reads at once to show the first stage. */
  const followNew = useCallback(() => {
    failures.current = 0;
    delay.current = null;
    signatureSince.current = Date.now();
    if (!offlineRef.current && !asleep(appState.current)) void read();
  }, [read]);

  const startEdit = useCallback(
    async (body: EditRegionRequest) => {
      const r = await write((signal) => workspaceApi.startEdit(projectId, body, { signal }));
      if (r.ok && alive.current) followNew();
      return r;
    },
    [projectId, write, followNew],
  );

  const startSegments = useCallback(
    async (body: StartSegmentsRequest) => {
      const r = await write((signal) => workspaceApi.startSegments(projectId, body, { signal }));
      if (r.ok && alive.current) followNew();
      return r;
    },
    [projectId, write, followNew],
  );

  const sendTurn = useCallback(
    async (body: CreateTurnRequest) => {
      const r = await write((signal) => workspaceApi.sendTurn(projectId, body, { signal }));
      if (r.ok && alive.current) {
        const p = projectRef.current;
        if (p)
          apply({ ...p, turns: withTurns(p.turns, [r.data.member_turn, r.data.assistant_turn]) });
        followNew();
      }
      return r;
    },
    [projectId, write, apply, followNew],
  );

  const olderTurns = useCallback(
    (before: string | null) =>
      write((signal) => workspaceApi.turns(projectId, { before, limit: 50 }, { signal })),
    [projectId, write],
  );

  const createScene = useCallback(
    async (body: ApproximateSceneRequest) => {
      const r = await write((signal) => workspaceApi.createScene(projectId, body, { signal }));
      if (r.ok && alive.current) reload();
      return r;
    },
    [projectId, write, reload],
  );

  return {
    sendTurn,
    olderTurns,
    createScene,
    startEdit,
    startSegments,
    addReference,
    patchReference,
    removeReference,
    setPreferences,
    status,
    project,
    cachedAt,
    draft,
    refresh,
    save,
    selected,
    select,
    reload,
    saveDraft,
    setTitle,
    generate,
    generateKeeping,
    keep,
    restore,
    branch,
    rename,
    startReading,
    editReading,
    cancelReading,
  };
}
