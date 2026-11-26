import { FileStatus } from '@tatva/contracts';
import { removeFile, uploadRoomPhoto } from '@/components/ai-helpers/ai-client';
import { memberFetch } from '@/lib/member-api';
import { wallFileProblem } from '@/components/wall-studio/wall-model';

/**
 * ARD 08: one member inspiration picture through the file pipeline, with the same helper the room
 * photo uses (`uploadRoomPhoto`, real XMLHttpRequest progress, Cancel through the signal), but with
 * purpose `ai_reference`. After `complete` the picture is waited on until the file service says it
 * is ready (`GET /files/:id/status`: scanned and its metadata removed), then the caller attaches it
 * to the project (`POST /workspace/projects/:id/references`), which starts the reading.
 */

type Fetcher = typeof fetch;

/** How often, and how many times, the file status is read before giving up. */
export const READY_POLL_MS = 1_500;
export const READY_POLL_TRIES = 20;

export type ReferenceUpload =
  | { ok: true; fileId: string }
  | {
      ok: false;
      /**
       * `wrong_file` / `too_large`: stopped in the browser. `not_allowed`: the server does not take
       * inspiration pictures (403 FILE_PURPOSE_NOT_ALLOWED). `blocked`: the file scan refused it.
       */
      kind: 'cancelled' | 'wrong_file' | 'too_large' | 'not_allowed' | 'blocked' | 'failed';
      code: string;
    };

export interface ReferenceUploadOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  fetcher?: Fetcher;
  /** Test seam: the wait between status reads. */
  pollMs?: number;
}

export type UploadReference = (file: File, o?: ReferenceUploadOptions) => Promise<ReferenceUpload>;

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/** Best effort: a picture that never became a reference is not left behind. */
export const discardFile = (fileId: string, fetcher?: Fetcher) =>
  void removeFile(fileId, fetcher).catch(() => undefined);

export const uploadReferencePicture: UploadReference = async (file, o = {}) => {
  const problem = wallFileProblem(file);
  if (problem === 'type') return { ok: false, kind: 'wrong_file', code: 'WRONG_FILE' };
  if (problem === 'size') return { ok: false, kind: 'too_large', code: 'TOO_LARGE' };
  const up = await uploadRoomPhoto(file, o.fetcher ?? fetch.bind(globalThis), {
    onProgress: o.onProgress,
    signal: o.signal,
    purpose: 'ai_reference',
  });
  if (!up.ok) {
    if (up.fileId && up.code !== 'FILE_PURPOSE_NOT_ALLOWED') discardFile(up.fileId, o.fetcher);
    if (up.code === 'CANCELLED' || o.signal?.aborted)
      return { ok: false, kind: 'cancelled', code: 'CANCELLED' };
    if (up.code === 'FILE_PURPOSE_NOT_ALLOWED')
      return { ok: false, kind: 'not_allowed', code: up.code };
    return { ok: false, kind: 'failed', code: up.code };
  }
  for (let i = 0; i < READY_POLL_TRIES; i += 1) {
    if (o.signal?.aborted) break;
    const s = await memberFetch(
      `/files/${encodeURIComponent(up.fileId)}/status`,
      FileStatus,
      { signal: o.signal },
      o.fetcher,
    );
    if (o.signal?.aborted) break;
    if (s.ok && s.data.ready) return { ok: true, fileId: up.fileId };
    if (s.ok && (s.data.scan_status === 'blocked' || s.data.moderation_status === 'removed')) {
      discardFile(up.fileId, o.fetcher);
      return { ok: false, kind: 'blocked', code: 'BLOCKED' };
    }
    await wait(o.pollMs ?? READY_POLL_MS, o.signal);
  }
  discardFile(up.fileId, o.fetcher);
  if (o.signal?.aborted) return { ok: false, kind: 'cancelled', code: 'CANCELLED' };
  return { ok: false, kind: 'failed', code: 'NOT_READY' };
};
