import {
  CanvasDocument,
  CanvasDocumentFull,
  CanvasDocumentList,
  CanvasImportList,
  CanvasOpResult,
  CreateFileResult,
  PlanDetail,
  FileStatus,
  type CanvasImport,
  type CanvasImportTab,
  type CanvasOp,
} from '@tatva/contracts';
import { sha256Hex } from '@/components/ai-helpers/ai-client';
import { memberFetch } from '@/lib/member-api';

/** G-13: the Creative Canvas routes (web session cookie, CSRF on writes). */
const enc = encodeURIComponent;

export const listDocuments = () => memberFetch('/canvas/documents', CanvasDocumentList);
export const createDocument = (title: string, homeProjectId?: string) =>
  memberFetch('/canvas/documents', CanvasDocument, {
    method: 'POST',
    body: { title, ...(homeProjectId ? { home_project_id: homeProjectId } : {}) },
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  });
export const readDocument = (id: string) =>
  memberFetch(`/canvas/documents/${enc(id)}`, CanvasDocumentFull);
export const sendOps = (id: string, baseVersion: number, ops: CanvasOp[]) =>
  memberFetch(`/canvas/documents/${enc(id)}/ops`, CanvasOpResult, {
    method: 'POST',
    body: { base_version: baseVersion, ops },
  });
export const importInto = (id: string, body: CanvasImport) =>
  memberFetch(`/canvas/documents/${enc(id)}/import`, CanvasOpResult, { method: 'POST', body });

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
