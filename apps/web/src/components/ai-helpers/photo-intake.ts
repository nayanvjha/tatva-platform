import type { PhotoResult } from './copy';
import { checkRoomPhoto, createPhotoSet, uploadRoomPhoto } from './ai-client';
import { isRefusal, photoResultFrom } from './ai-model';

/**
 * ARD 04A: the shared photo intake steps, moved out of Wall Studio's start page so Wall Studio and
 * the AI Redesign workspace use one path (04A E.Web.3). One room photo is uploaded (`ai_input`),
 * checked (`POST /ai/room-photos`, once more after 5 s while the scan is still running), and then
 * saved as a room (`POST /rooms/photo-sets`). A refused photo is deleted by the server in the same
 * request. Upload progress is real when the caller asks for it (XMLHttpRequest progress events).
 */

type Fetcher = typeof fetch;

/** A photo still being scanned is checked once more after this long (as the room photos page). */
export const STILL_CHECKING_RETRY_MS = 5_000;

export type IntakePhase = 'uploading' | 'checking' | 'saving';

export interface IntakeOptions {
  onPhase?: (phase: IntakePhase) => void;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  fetcher?: Fetcher;
  /** Test seam: how long to wait before the one re-check. */
  retryMs?: number;
}

export type IntakeFailure =
  | { ok: false; kind: 'cancelled' }
  | { ok: false; kind: 'upload_failed'; code: string; details: Record<string, unknown> }
  | { ok: false; kind: 'refused'; result: PhotoResult }
  | { ok: false; kind: 'check_failed' }
  | { ok: false; kind: 'not_set_up'; fileId: string }
  | { ok: false; kind: 'set_failed'; code: string; details: Record<string, unknown> };

export type CheckedPhoto =
  | {
      ok: true;
      fileId: string;
      /** Photo check warnings (`too_dark`, `blurred`, `too_close`); empty when it was fine. */
      warnings: string[];
    }
  | IntakeFailure;

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });

/** Upload and check one photo. "Not set up" (no photo check service) is not a refusal. */
export async function uploadAndCheck(file: File, o: IntakeOptions = {}): Promise<CheckedPhoto> {
  o.onPhase?.('uploading');
  const up = await uploadRoomPhoto(file, o.fetcher ?? fetch.bind(globalThis), {
    onProgress: o.onProgress,
    signal: o.signal,
  });
  if (o.signal?.aborted) return { ok: false, kind: 'cancelled' };
  if (!up.ok) {
    if (up.code === 'CANCELLED') return { ok: false, kind: 'cancelled' };
    return { ok: false, kind: 'upload_failed', code: up.code, details: up.details };
  }
  o.onPhase?.('checking');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const c = await checkRoomPhoto(up.fileId, o.fetcher);
    if (o.signal?.aborted) return { ok: false, kind: 'cancelled' };
    const r = photoResultFrom(c.ok ? c.data : null, c.ok ? null : c);
    if (r === 'still_checking' && attempt === 0) {
      await wait(o.retryMs ?? STILL_CHECKING_RETRY_MS, o.signal);
      if (o.signal?.aborted) return { ok: false, kind: 'cancelled' };
      continue;
    }
    if (r === 'still_checking' || r === 'failed') return { ok: false, kind: 'check_failed' };
    if (r === 'not_set_up') return { ok: true, fileId: up.fileId, warnings: [] };
    if (isRefusal(r)) return { ok: false, kind: 'refused', result: r };
    return { ok: true, fileId: up.fileId, warnings: c.ok ? c.data.reasons : [] };
  }
  return { ok: false, kind: 'check_failed' };
}

/** Save the checked photo as a room; its id is the next step's source. */
export async function savePhotoSet(
  fileId: string,
  o: IntakeOptions = {},
): Promise<{ ok: true; setId: string } | IntakeFailure> {
  o.onPhase?.('saving');
  const set = await createPhotoSet([fileId], o.fetcher);
  if (o.signal?.aborted) return { ok: false, kind: 'cancelled' };
  if (!set.ok) return { ok: false, kind: 'set_failed', code: set.code, details: set.details };
  return { ok: true, setId: set.data.id };
}

/** Upload, check and save in one go (warnings are not a stop), as Wall Studio does. */
export async function runPhotoIntake(
  file: File,
  o: IntakeOptions = {},
): Promise<{ ok: true; fileId: string; setId: string; warnings: string[] } | IntakeFailure> {
  const checked = await uploadAndCheck(file, o);
  if (!checked.ok) return checked;
  const set = await savePhotoSet(checked.fileId, o);
  if (!set.ok) return set;
  return { ok: true, fileId: checked.fileId, setId: set.setId, warnings: checked.warnings };
}

/** A Tatva-owned sample photo from this site, as a File the member uploads as their own. */
export async function sampleAsFile(src: string, name: string, fetcher?: Fetcher): Promise<File> {
  const res = await (fetcher ?? fetch.bind(globalThis))(src);
  if (!res.ok) throw new Error('sample');
  const blob = await res.blob();
  const type = blob.type && blob.type !== 'application/octet-stream' ? blob.type : 'image/jpeg';
  return new File([await blob.arrayBuffer()], name, { type });
}
