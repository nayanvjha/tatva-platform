import {
  BoardCheckResult,
  type BoardCheckBody,
  DesignRevisionView,
  Me,
  type RevisionReasonCode,
  BoardBrief,
  BoardBriefList,
  BoardBriefStarted,
  BoardList,
  CanvasSlotFillResult,
  CanvasTemplateFull,
  CanvasTemplateList,
  type CanvasTemplateApply,
  BoardPlanStartResult,
  type BoardPlanStartBody,
  BoardRoomImageList,
  BoardRoomImageStarted,
  type BoardRoomImageStart,
  CanvasDocument,
  CanvasDocumentFull,
  CanvasDocumentList,
  MoodboardFromBoardResult,
  MoodboardList,
  CanvasExport,
  CanvasFocus,
  CanvasImportList,
  CanvasPasteResult,
  CanvasPeople,
  CanvasShareCreated,
  CanvasShareList,
  CanvasThread,
  CanvasThreadList,
  CanvasVersion,
  CanvasVersionList,
  CanvasVersionRestored,
  CanvasOpResult,
  CreateFileResult,
  PlanDetail,
  FileStatus,
  type CanvasImport,
  type CanvasPasteBody,
  type CanvasExportCreate,
  type CanvasImportTab,
  type CanvasShareRole,
  type CanvasThreadCreate,
  type CanvasOp,
  type BoardBriefPatch,
  CLIENT_FEATURE,
  HEADER,
} from '@tatva/contracts';
import { sha256Hex } from '@/components/ai-helpers/ai-client';
import { memberFetch } from '@/lib/member-api';

/** G-13: the Creative Canvas routes (web session cookie, CSRF on writes). */
const enc = encodeURIComponent;

export const listDocuments = () => memberFetch('/canvas/documents', CanvasDocumentList);
/** MB-01: the list with the member's old boards that become moodboards when opened. */
export const listMoodboards = () => memberFetch('/canvas/documents?include=boards', MoodboardList);
/** MB-01: the board's moodboard, made once (a retry answers the same one). */
export const moodboardFromBoard = (boardId: string) =>
  memberFetch('/canvas/documents/from-board', MoodboardFromBoardResult, {
    method: 'POST',
    body: { board_id: boardId },
  });
/** W0.03: every new canvas is filed under a home project. */
export const createDocument = (title: string, homeProjectId: string) =>
  memberFetch('/canvas/documents', CanvasDocument, {
    method: 'POST',
    body: { title, home_project_id: homeProjectId },
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  });
export const readDocument = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}`, CanvasDocumentFull, {
    headers: { [HEADER.clientFeatures]: CLIENT_FEATURE.declaredAi },
  });
export const sendOps = (id: string, baseVersion: number, ops: CanvasOp[]) =>
  memberFetch(`/canvas/documents/${enc(id)}/ops`, CanvasOpResult, {
    method: 'POST',
    body: { base_version: baseVersion, ops },
  });
/** G-14 gap: one key per placement, so a retried request places the item once. */
export const importInto = (id: string, body: CanvasImport, key: string = crypto.randomUUID()) =>
  memberFetch(`/canvas/documents/${enc(id)}/import`, CanvasOpResult, {
    method: 'POST',
    body,
    headers: { 'idempotency-key': key },
  });

/** SMC-04: items copied from another canvas; the server checks every picture again. */
export const pasteInto = (id: string, body: CanvasPasteBody) =>
  memberFetch(`/canvas/documents/${enc(id)}/paste`, CanvasPasteResult, { method: 'POST', body });
/** SMC-04: the part of a picture worth keeping, for a suggested crop (null while not worked out). */
export const pictureFocus = (id: string, fileId: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/files/${enc(fileId)}/focus`, CanvasFocus);
/** SMC-02: the published templates; with a board, the ones closest to it first. */
export const listTemplates = (boardId?: string) =>
  memberFetch(`/canvas/templates${boardId ? `?board_id=${enc(boardId)}` : ''}`, CanvasTemplateList);
export const readTemplate = (id: string) =>
  memberFetch(`/canvas/templates/${enc(id)}`, CanvasTemplateFull);
export const templateFileSrc = (
  id: string,
  fileId: string,
  variant: 'display' | 'thumb' = 'display',
) => `/api/v1/canvas/templates/${enc(id)}/files/${enc(fileId)}?variant=${variant}`;
/** SMC-02: a new canvas of the member's own, made from a template. One key per press. */
export const applyTemplate = (id: string, body: CanvasTemplateApply, key: string) =>
  memberFetch(`/canvas/templates/${enc(id)}/apply`, CanvasDocument, {
    method: 'POST',
    body,
    headers: { 'Idempotency-Key': key },
  });
/** SMC-02: which board item goes in which empty place; written only with `apply`. */
export const fillFromBoard = (id: string, boardId: string, apply: boolean) =>
  memberFetch(`/canvas/documents/${enc(id)}/fill-from-board`, CanvasSlotFillResult, {
    method: 'POST',
    body: { board_id: boardId, apply },
  });
export const listBoards = () => memberFetch('/boards?limit=50', BoardList);

/** G-14: one tab of the import panel. */
export const importCandidates = (id: string, tab: CanvasImportTab) =>
  memberFetch(`/canvas/documents/${enc(id)}/import-candidates?tab=${enc(tab)}`, CanvasImportList);
/** G-14: a picture on a canvas, for every viewer of the document (rights re-checked on each read). */
export const canvasFileSrc = (
  docId: string,
  fileId: string,
  variant: 'display' | 'thumb' = 'display',
) => `/api/v1/canvas/documents/${enc(docId)}/files/${enc(fileId)}?variant=${variant}`;
/** G-14: a plan the caller may read, for the snapshot drawn on this device. */
export const readPlan = (planId: string) => memberFetch(`/plans/${enc(planId)}`, PlanDetail);

// G-15: versions, comments, exports and share links.
export const listVersions = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/versions`, CanvasVersionList);
export const saveVersion = (id: string, label?: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/versions`, CanvasVersion, {
    method: 'POST',
    body: label ? { label } : {},
  });
/** AI3-12: one tapped reason for a canvas version the member saved (professionals; 201 or 200). */
export const saveRevisionReason = (id: string, n: number, reasonCode: RevisionReasonCode) =>
  memberFetch(`/canvas/documents/${enc(id)}/versions/${n}/revision-reason`, DesignRevisionView, {
    method: 'POST',
    body: { reason_code: reasonCode },
  });
/** AI3-12: whether the signed-in member is acting as a professional (only they are asked why). */
export const readActsAsProfessional = async (): Promise<boolean> => {
  const r = await memberFetch('/me', Me);
  return r.ok && r.data.active_role === 'professional';
};
export const restoreVersion = (id: string, n: number) =>
  memberFetch(`/canvas/documents/${enc(id)}/versions/${n}/restore`, CanvasVersionRestored, {
    method: 'POST',
    body: {},
  });
export const listThreads = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/threads`, CanvasThreadList);
export const listPeople = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/people`, CanvasPeople);
export const markThreadsRead = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/threads/read`, null, { method: 'POST', body: {} });
export const createThread = (id: string, body: CanvasThreadCreate) =>
  memberFetch(`/canvas/documents/${enc(id)}/threads`, CanvasThread, { method: 'POST', body });
export const replyThread = (threadId: string, body: string, mentions?: string[]) =>
  memberFetch(`/canvas/threads/${enc(threadId)}/comments`, CanvasThread, {
    method: 'POST',
    body: { body, ...(mentions?.length ? { mentions } : {}) },
  });
export const resolveThread = (threadId: string, resolved: boolean) =>
  memberFetch(`/canvas/threads/${enc(threadId)}/resolve`, CanvasThread, {
    method: 'POST',
    body: { resolved },
  });
export const editComment = (commentId: string, body: string) =>
  memberFetch(`/canvas/comments/${enc(commentId)}`, CanvasThread, {
    method: 'PATCH',
    body: { body },
  });
export const deleteComment = (commentId: string) =>
  memberFetch(`/canvas/comments/${enc(commentId)}`, null, { method: 'DELETE' });
export const startExport = (id: string, body: CanvasExportCreate) =>
  memberFetch(`/canvas/documents/${enc(id)}/exports`, CanvasExport, { method: 'POST', body });
export const readExport = (exportId: string) =>
  memberFetch(`/canvas/exports/${enc(exportId)}`, CanvasExport);
export const cancelExport = (exportId: string) =>
  memberFetch(`/canvas/exports/${enc(exportId)}/cancel`, CanvasExport, {
    method: 'POST',
    body: {},
  });
export const listShares = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/shares`, CanvasShareList);
export const createShare = (id: string, role: CanvasShareRole) =>
  memberFetch(`/canvas/documents/${enc(id)}/shares`, CanvasShareCreated, {
    method: 'POST',
    body: { role },
  });
export const revokeShare = (shareId: string) =>
  memberFetch(`/canvas/shares/${enc(shareId)}`, null, { method: 'DELETE' });

/** A dropped, pasted or picked picture: `canvas_asset` through the file pipeline. */
export async function uploadCanvasAsset(file: Blob): Promise<string | null> {
  const created = await memberFetch('/files', CreateFileResult, {
    method: 'POST',
    body: {
      purpose: 'canvas_asset',
      mime: file.type,
      size_bytes: file.size,
      sha256: await sha256Hex(file),
    },
  });
  if (!created.ok) return null;
  const form = new FormData();
  for (const [k, v] of Object.entries(created.data.upload.fields)) form.append(k, v);
  form.append('file', file);
  try {
    const sent = await fetch(created.data.upload.url, { method: 'POST', body: form });
    if (!sent.ok) return null;
  } catch {
    return null;
  }
  const done = await memberFetch(`/files/${enc(created.data.file_id)}/complete`, FileStatus, {
    method: 'POST',
  });
  return done.ok ? created.data.file_id : null;
}

/** Scenario 2 W2.02: Make a brief from the board, and edit, approve or use it. */
export const interpretBoard = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/interpret`, BoardBriefStarted, {
    method: 'POST',
    body: {},
  });
export const listBoardBriefs = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/briefs`, BoardBriefList);
/** SMC-09: Check this board. Reads only; nothing on the canvas changes. */
export const checkBoard = (id: string, body: BoardCheckBody = {}) =>
  memberFetch(`/canvas/documents/${enc(id)}/check`, BoardCheckResult, { method: 'POST', body });
export const patchBoardBrief = (id: string, runId: string, body: BoardBriefPatch) =>
  memberFetch(`/canvas/documents/${enc(id)}/brief/${enc(runId)}`, BoardBrief, {
    method: 'PATCH',
    body,
  });

/** Scenario 2 W2.03: Show me this room (one run per tap; the key stops a double tap making two). */
export const startRoomImage = (
  id: string,
  body: BoardRoomImageStart,
  key: string = crypto.randomUUID(),
) =>
  memberFetch(`/canvas/documents/${enc(id)}/room-image`, BoardRoomImageStarted, {
    method: 'POST',
    body,
    headers: { 'idempotency-key': key },
  });
export const listRoomImages = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}/room-images`, BoardRoomImageList);
export const cancelRoomImage = (runId: string) =>
  memberFetch(`/ai/runs/${enc(runId)}/cancel`, null, { method: 'POST' });

/** Scenario 2 W2.04: Plan this (the missing measurements, or a saved plan in the project). */
export const planFromBoard = (id: string, body: BoardPlanStartBody) =>
  memberFetch(`/canvas/documents/${enc(id)}/to-plan`, BoardPlanStartResult, {
    method: 'POST',
    body,
  });
