'use client';

import { AdminFileLink, type AdminVerificationDocument } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import type { ViewerState } from '@/components/verification/DocumentViewer';
import { AdminApiError, adminRead, isSignedOut } from '@/lib/admin-client';
import { photosOf } from '@/lib/verification-case';
import { reasonFor } from '@/lib/verification-session';

export interface ViewerView {
  state: ViewerState;
  src: string | null;
}

/** The viewer state a document has before anything is fetched (prompt 35.1 messages). */
export function staticState(
  doc: AdminVerificationDocument | null,
  photo: number,
): ViewerState | null {
  if (!doc) return 'none';
  const fileId = photosOf(doc)[photo] ?? null;
  if (doc.file_state === 'scanning') return 'scanning';
  if (doc.file_state === 'blocked') return 'blocked';
  if (doc.file_state === 'deleted' || !fileId) return 'deleted';
  return null;
}

/** What a failed `GET /admin/files/{id}` means for the viewer. */
export function failedState(err: unknown): ViewerState {
  if (err instanceof AdminApiError) {
    // A replaced or Aadhaar-deleted photo answers 404 (D-P7-89).
    if (err.status === 404) return 'deleted';
    if (err.code === 'NETWORK' && typeof navigator !== 'undefined' && !navigator.onLine) {
      return 'offline';
    }
  }
  return 'failed';
}

interface Result {
  key: string;
  state: ViewerState;
  src: string | null;
  expires: number | null;
}

/**
 * Opens the selected photo for the viewer: every open is a new `GET /admin/files/{id}` with the
 * case's access reason in `X-Access-Reason` (an audited private read, D-P5-11), never cached.
 * The 5-minute link turns to "The secure link expired" when it runs out ("Reload" is a new
 * recorded open); after 30 minutes the reason is asked again before the next open (D-P7-26).
 * Offline, a photo already on screen stays until its link expires; nothing new is opened.
 */
export function useCaseViewer({
  caseId,
  doc,
  photo,
  online,
  active,
}: {
  caseId: string;
  doc: AdminVerificationDocument | null;
  photo: number;
  online: boolean;
  /** False until the case is loaded. */
  active: boolean;
}) {
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const fileId = doc ? (photosOf(doc)[photo] ?? null) : null;
  const key = `${fileId ?? 'none'}|${doc?.file_state ?? ''}|${nonce}`;
  const fixed = staticState(doc, photo);
  const hasReason = reasonFor(caseId) !== null;
  const mine = result?.key === key ? result : null;

  let view: ViewerView;
  if (!active) view = { state: 'loading', src: null };
  else if (fixed) view = { state: fixed, src: null };
  else if (mine) view = { state: mine.state, src: mine.src };
  else if (!online) view = { state: 'offline', src: null };
  else if (!hasReason) view = { state: 'reason', src: null };
  else view = { state: 'loading', src: null };

  const wanted = active && !fixed && !mine && online && hasReason && fileId !== null;
  useEffect(() => {
    if (!wanted || !fileId) return;
    let live = true;
    const reason = reasonFor(caseId);
    if (!reason) return;
    adminRead(`/files/${fileId}`, AdminFileLink, { accessReason: reason })
      .then((link) => {
        if (!live) return;
        setResult(
          link.mime.startsWith('image/')
            ? { key, state: 'image', src: link.url, expires: Date.parse(link.expires_at) }
            : { key, state: 'unsupported', src: null, expires: null },
        );
      })
      .catch((err: unknown) => {
        if (!live || isSignedOut(err)) return;
        setResult({ key, state: failedState(err), src: null, expires: null });
      });
    return () => {
      live = false;
    };
  }, [wanted, key, fileId, caseId]);

  // The signed link lasts 5 minutes; then the viewer asks for a reload.
  const expires = mine?.state === 'image' ? mine.expires : null;
  useEffect(() => {
    if (expires === null) return;
    const t = setTimeout(
      () =>
        setResult((r) =>
          r && r.key === key ? { ...r, state: 'expired', src: null, expires: null } : r,
        ),
      Math.max(0, expires - Date.now()),
    );
    return () => clearTimeout(t);
  }, [expires, key]);

  return {
    view,
    /** "Reload", "Try again" and a reason given again: a new recorded open. */
    reopen: () => setNonce((n) => n + 1),
    imageFailed: () => setResult({ key, state: 'failed', src: null, expires: null }),
  };
}
