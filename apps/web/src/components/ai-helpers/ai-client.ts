import {
  AiRun,
  AiStatus,
  AppFeatures,
  ConsentResult,
  CreateFileResult,
  FileStatus,
  RoomPhotoCheck,
  RoomPhotoSet,
  RoomReadingFindings,
  SavedMoodboardBoard,
  StyleList,
  type CreateDesignBrief,
  type CreateMoodboard,
  type PatchDesignBrief,
  type PatchRoomAnalysis,
} from '@tatva/contracts';
import { memberFetch, type MemberResult } from '@/lib/member-api';
import { ERRORS } from './copy';

/**
 * Web AI helpers: the browser side of the same API routes the phone app uses (`/ai/*`, `/rooms/*`,
 * `/files`), with the web session cookie (DS-008) and the CSRF value on writes. The API routes take
 * the cookie because they carry `@WebSession()`. Every answer is a typed result, never a throw.
 * An Idempotency-Key goes with each create, as on the phone, so a double click makes one run.
 */
type Fetcher = typeof fetch;

const key = () => ({ 'Idempotency-Key': crypto.randomUUID() });

export const readFeatures = (f?: Fetcher) => memberFetch('/app/features', AppFeatures, {}, f);
export const readAiStatus = (f?: Fetcher) => memberFetch('/ai/status', AiStatus, {}, f);
export const readStyles = (f?: Fetcher) => memberFetch('/taxonomy/styles', StyleList, {}, f);
export const readRun = (id: string, f?: Fetcher) =>
  memberFetch(`/ai/runs/${encodeURIComponent(id)}`, AiRun, {}, f);

/** Gives the AI processing consent on the notice `GET /ai/status` names (D-MB8-04). */
export const giveAiConsent = (noticeId: string, f?: Fetcher) =>
  memberFetch(
    '/me/consents',
    ConsentResult,
    {
      method: 'POST',
      body: { action: 'given', consents: [{ notice_id: noticeId, purposes: ['ai_processing'] }] },
      headers: key(),
    },
    f,
  );

export const createBrief = (body: CreateDesignBrief, f?: Fetcher) =>
  memberFetch('/ai/briefs', AiRun, { method: 'POST', body, headers: key() }, f);
export const editBrief = (runId: string, body: PatchDesignBrief, f?: Fetcher) =>
  memberFetch(`/ai/briefs/${encodeURIComponent(runId)}`, AiRun, { method: 'PATCH', body }, f);
export const createMoodboard = (body: CreateMoodboard, f?: Fetcher) =>
  memberFetch('/ai/moodboards', AiRun, { method: 'POST', body, headers: key() }, f);
export const saveMoodboardAsBoard = (runId: string, f?: Fetcher) =>
  memberFetch(
    `/ai/moodboards/${encodeURIComponent(runId)}/save-as-board`,
    SavedMoodboardBoard,
    { method: 'POST', body: {}, headers: key() },
    f,
  );

export const checkRoomPhoto = (fileId: string, f?: Fetcher) =>
  memberFetch(
    '/ai/room-photos',
    RoomPhotoCheck,
    { method: 'POST', body: { file_id: fileId }, headers: key() },
    f,
  );
export const readRoomAlone = (fileId: string, acceptWarnings: boolean, f?: Fetcher) =>
  memberFetch(
    '/ai/room-analysis',
    AiRun,
    {
      method: 'POST',
      body: { file_id: fileId, ...(acceptWarnings ? { accept_warnings: true } : {}) },
      headers: key(),
    },
    f,
  );
export const correctRoom = (runId: string, body: PatchRoomAnalysis, f?: Fetcher) =>
  memberFetch(
    `/ai/room-analysis/${encodeURIComponent(runId)}`,
    AiRun,
    { method: 'PATCH', body },
    f,
  );
export const createPhotoSet = (fileIds: string[], f?: Fetcher) =>
  memberFetch(
    '/rooms/photo-sets',
    RoomPhotoSet,
    { method: 'POST', body: { file_ids: fileIds }, headers: key() },
    f,
  );
export const startSetReading = (setId: string, acceptWarnings: boolean, f?: Fetcher) =>
  memberFetch(
    `/rooms/photo-sets/${encodeURIComponent(setId)}/reading`,
    AiRun,
    { method: 'POST', body: acceptWarnings ? { accept_warnings: true } : {}, headers: key() },
    f,
  );
export const readFindings = (runId: string, f?: Fetcher) =>
  memberFetch(`/rooms/readings/${encodeURIComponent(runId)}`, RoomReadingFindings, {}, f);
export const removeFile = (id: string, f?: Fetcher) =>
  memberFetch(`/files/${encodeURIComponent(id)}`, null, { method: 'DELETE' }, f);

/** Plain words for an error answer. */
export function aiError(r: Extract<MemberResult<unknown>, { ok: false }>): string {
  return (ERRORS as Record<string, string>)[r.code] ?? ERRORS.UNKNOWN;
}

export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export type UploadResult =
  | { ok: true; fileId: string }
  | { ok: false; code: string; details: Record<string, unknown>; fileId: string | null };

/**
 * One room photo through the file pipeline (08 §2.7), as the phone does: `POST /files` with purpose
 * `ai_input`, the presigned multipart POST straight to storage, then `POST /files/{id}/complete`.
 * The photo check (`POST /ai/room-photos`) waits for the scan itself. The browser cannot resize or
 * convert like the phone, so the file goes as chosen (JPEG, PNG or WebP up to 12 MB).
 */
export async function uploadRoomPhoto(
  file: File,
  fetcher: Fetcher = fetch.bind(globalThis),
  opts: {
    /** ARD 04A: real upload percentages; the storage post then goes by XMLHttpRequest. */
    onProgress?: (percent: number) => void;
    signal?: AbortSignal;
    /** ARD 08: `ai_reference` for a member inspiration picture; a room photo is `ai_input`. */
    purpose?: 'ai_input' | 'ai_reference';
  } = {},
): Promise<UploadResult> {
  const created = await memberFetch(
    '/files',
    CreateFileResult,
    {
      method: 'POST',
      body: {
        purpose: opts.purpose ?? 'ai_input',
        mime: file.type,
        size_bytes: file.size,
        sha256: await sha256Hex(file),
      },
    },
    fetcher,
  );
  if (!created.ok) return { ok: false, code: created.code, details: created.details, fileId: null };
  const fileId = created.data.file_id;
  const form = new FormData();
  for (const [k, v] of Object.entries(created.data.upload.fields)) form.append(k, v);
  form.append('file', file);
  if (opts.signal?.aborted) return { ok: false, code: 'CANCELLED', details: {}, fileId };
  if (opts.onProgress && typeof XMLHttpRequest !== 'undefined') {
    const sent = await postWithProgress(
      created.data.upload.url,
      form,
      opts.onProgress,
      opts.signal,
    );
    if (sent !== 'ok')
      return {
        ok: false,
        code: sent === 'cancelled' ? 'CANCELLED' : 'UPLOAD_FAILED',
        details: {},
        fileId,
      };
  } else {
    try {
      const sent = await fetcher(created.data.upload.url, {
        method: 'POST',
        body: form,
        signal: opts.signal,
      });
      if (!sent.ok) return { ok: false, code: 'UPLOAD_FAILED', details: {}, fileId };
    } catch {
      return {
        ok: false,
        code: opts.signal?.aborted ? 'CANCELLED' : 'UPLOAD_FAILED',
        details: {},
        fileId,
      };
    }
  }
  const done = await memberFetch(
    `/files/${encodeURIComponent(fileId)}/complete`,
    FileStatus,
    { method: 'POST' },
    fetcher,
  );
  if (!done.ok) return { ok: false, code: done.code, details: done.details, fileId };
  return { ok: true, fileId };
}

/**
 * ARD 04A: the presigned storage POST with real progress events (`fetch` has none). Resolves
 * "ok" on a 2xx answer, "cancelled" when the signal aborts it, otherwise "failed". The percentage
 * is the browser's own count of bytes sent; nothing is estimated.
 */
export function postWithProgress(
  url: string,
  form: FormData,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
): Promise<'ok' | 'cancelled' | 'failed'> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const done = (r: 'ok' | 'cancelled' | 'failed') => {
      signal?.removeEventListener('abort', abort);
      resolve(r);
    };
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0)
        onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => done(xhr.status >= 200 && xhr.status < 300 ? 'ok' : 'failed');
    xhr.onerror = () => done('failed');
    xhr.onabort = () => done('cancelled');
    xhr.open('POST', url);
    xhr.send(form);
  });
}
