import {
  AiImageRun,
  CreateFileResult,
  FileStatus,
  WorkspaceEditView,
  type EnhanceBody,
  type ImageConceptBody,
  type OutpaintBody,
  type UpscaleBody,
  type WorkspaceEditCreate,
} from '@tatva/contracts';
import { sha256Hex } from '@/components/ai-helpers/ai-client';
import { memberFetch, type MemberResult } from '@/lib/member-api';

/**
 * G-12: the Studio calls on G-11's routes. A mask goes through the file pipeline as `ai_mask` (PNG);
 * an edit waits for J-12 to accept the mask (`mask_not_ready`), at most `tries` times. Every spend
 * call sends a fresh Idempotency-Key, kept across its own retries.
 */
const enc = encodeURIComponent;
const key = () => crypto.randomUUID();

export async function uploadMask(
  blob: Blob,
  fetcher: typeof fetch = fetch.bind(globalThis),
): Promise<MemberResult<{ file_id: string }>> {
  const created = await memberFetch(
    '/files',
    CreateFileResult,
    {
      method: 'POST',
      body: {
        purpose: 'ai_mask',
        mime: 'image/png',
        size_bytes: blob.size,
        sha256: await sha256Hex(blob),
      },
    },
    fetcher,
  );
  if (!created.ok) return created;
  const form = new FormData();
  for (const [k, v] of Object.entries(created.data.upload.fields)) form.append(k, v);
  form.append('file', blob);
  try {
    const sent = await fetcher(created.data.upload.url, { method: 'POST', body: form });
    if (!sent.ok) return { ok: false, status: sent.status, code: 'UPLOAD_FAILED', details: {} };
  } catch {
    return { ok: false, status: 0, code: 'UPLOAD_FAILED', details: {} };
  }
  const done = await memberFetch(
    `/files/${enc(created.data.file_id)}/complete`,
    FileStatus,
    { method: 'POST' },
    fetcher,
  );
  if (!done.ok) return done;
  return { ok: true, status: 200, data: { file_id: created.data.file_id } };
}

const notReady = (r: MemberResult<unknown>) =>
  !r.ok && r.code === 'VALIDATION_FAILED' && JSON.stringify(r.details).includes('mask_not_ready');

export async function startEdit(
  projectId: string,
  body: WorkspaceEditCreate,
  o: { tries?: number; wait?: (ms: number) => Promise<void> } = {},
): Promise<MemberResult<WorkspaceEditView>> {
  const k = key();
  const wait = o.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let r: MemberResult<WorkspaceEditView>;
  for (let i = 0; ; i++) {
    r = await memberFetch(`/workspace/projects/${enc(projectId)}/masked-edits`, WorkspaceEditView, {
      method: 'POST',
      body,
      headers: { 'Idempotency-Key': k },
    });
    if (!notReady(r) || i + 1 >= (o.tries ?? 6)) return r;
    await wait(1500);
  }
}

export const readEdit = (projectId: string, editId: string) =>
  memberFetch(
    `/workspace/projects/${enc(projectId)}/masked-edits/${enc(editId)}`,
    WorkspaceEditView,
  );

export const readImageRun = (runId: string) =>
  memberFetch(`/ai/images/runs/${enc(runId)}`, AiImageRun);

const spend = (path: string, body: unknown) =>
  memberFetch(path, AiImageRun, { method: 'POST', body, headers: { 'Idempotency-Key': key() } });

export const startVariations = (projectId: string, versionId: string, count: number) =>
  spend(`/workspace/projects/${enc(projectId)}/variations`, { version_id: versionId, count });
export const startOutpaint = (outputId: string, body: OutpaintBody) =>
  spend(`/ai/images/${enc(outputId)}/outpaint`, body);
export const startEnhance = (outputId: string, body: EnhanceBody) =>
  spend(`/ai/images/${enc(outputId)}/enhance`, body);
export const startUpscale = (outputId: string, body: UpscaleBody) =>
  spend(`/ai/images/${enc(outputId)}/upscale`, body);
/** AI3-07: "Start from an idea" (`POST /ai/images/concepts`), one fresh Idempotency-Key per start. */
export const startConcept = (body: ImageConceptBody) => spend('/ai/images/concepts', body);
