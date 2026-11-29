'use client';

import {
  CreateFileResult,
  FileStatus,
  SpatialCaptureRecord,
  type SpatialCaptureState,
  UPLOAD_MIME,
} from '@tatva/contracts';
import { useEffect, useRef } from 'react';
import { memberFetch } from '@/lib/member-api';

/**
 * SI-003 server path (client side). For an account plan read from an upload, the confirm-geometry
 * record (the four confirmations) and the uploaded plan image are kept on the server, so they follow
 * the plan to every device. The plan studio still works without this (the record lives in the editor
 * for a plan kept only in this browser). The image is the page the browser already shows: a PDF's
 * first page was rasterised on upload, so only images go to the server.
 */

type Fetcher = typeof fetch;

const enc = encodeURIComponent;

async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The stored record, or null when it could not be read (offline, switched off, not allowed). */
export async function readServerCapture(
  planId: string,
  fetcher?: Fetcher,
): Promise<SpatialCaptureRecord | null> {
  const r = await memberFetch(
    `/plans/${enc(planId)}/spatial-capture`,
    SpatialCaptureRecord,
    {},
    fetcher,
  );
  return r.ok ? r.data : null;
}

/** Record the confirmations; `fileId` undefined keeps the stored upload, null clears it. */
export async function saveServerCapture(
  planId: string,
  state: SpatialCaptureState,
  fileId?: string | null,
  fetcher?: Fetcher,
): Promise<SpatialCaptureRecord | null> {
  const body = fileId === undefined ? { state } : { state, file_id: fileId };
  const r = await memberFetch(
    `/plans/${enc(planId)}/spatial-capture`,
    SpatialCaptureRecord,
    { method: 'PUT', body },
    fetcher,
  );
  return r.ok ? r.data : null;
}

/**
 * Upload the plan image as a private `plan_input` file (`POST /files`, the presigned storage post,
 * then `complete`). Returns the file id, or null when it is not an image or any step fails.
 */
export async function uploadPlanImage(blob: Blob, fetcher: Fetcher = fetch.bind(globalThis)) {
  if (!(UPLOAD_MIME as readonly string[]).includes(blob.type)) return null;
  const created = await memberFetch(
    '/files',
    CreateFileResult,
    {
      method: 'POST',
      body: {
        purpose: 'plan_input',
        mime: blob.type,
        size_bytes: blob.size,
        sha256: await sha256Hex(blob),
      },
    },
    fetcher,
  );
  if (!created.ok) return null;
  const form = new FormData();
  for (const [k, v] of Object.entries(created.data.upload.fields)) form.append(k, v);
  form.append('file', blob);
  try {
    const sent = await fetcher(created.data.upload.url, { method: 'POST', body: form });
    if (!sent.ok) return null;
  } catch {
    return null;
  }
  const done = await memberFetch(
    `/files/${enc(created.data.file_id)}/complete`,
    FileStatus,
    { method: 'POST' },
    fetcher,
  );
  return done.ok ? created.data.file_id : null;
}

/**
 * Keep the confirm-geometry record of an account plan in step with the server: read it once when
 * the plan opens (a stored record replaces the editor's starting state), then save each change and
 * upload the plan image once. Does nothing for a plan kept only in this browser, a Studio-drawn plan,
 * or while `spatial_capture` is off. Failures are quiet: the editor keeps working on its own copy.
 */
export function useServerCapture({
  accountPlanId,
  enabled,
  needs,
  state,
  setState,
  underlayUrl,
}: {
  accountPlanId: string | null;
  enabled: boolean;
  needs: boolean;
  state: SpatialCaptureState;
  setState: (next: SpatialCaptureState) => void;
  underlayUrl: string | null;
}) {
  const loadedFor = useRef<string | null>(null);
  const storedFile = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || !needs || !accountPlanId) return;
    let live = true;
    void readServerCapture(accountPlanId).then((rec) => {
      if (!live) return;
      loadedFor.current = accountPlanId;
      storedFile.current = rec?.file_id ?? null;
      if (rec?.stored) setState(rec.state);
    });
    return () => {
      live = false;
    };
  }, [enabled, needs, accountPlanId, setState]);

  useEffect(() => {
    const id = accountPlanId;
    if (!enabled || !needs || !id || loadedFor.current !== id) return;
    const t = setTimeout(() => {
      void (async () => {
        let fileId: string | undefined;
        if (!storedFile.current && underlayUrl) {
          const blob = await fetch(underlayUrl)
            .then((r) => r.blob())
            .catch(() => null);
          const uploaded = blob ? await uploadPlanImage(blob) : null;
          if (uploaded) {
            storedFile.current = uploaded;
            fileId = uploaded;
          }
        }
        await saveServerCapture(id, state, fileId);
      })();
    }, 800);
    return () => clearTimeout(t);
  }, [enabled, needs, accountPlanId, state, underlayUrl]);
}
