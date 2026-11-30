import type { CanvasDocument, CanvasOp } from '@tatva/contracts';
import { type scene } from '@tatva/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, NetworkError } from '../api';
import { canvasDocsApi } from './api';
import {
  beginSave,
  change,
  conflicted,
  fromServer,
  keepMine,
  redo,
  retryDelay,
  SAVE_DEBOUNCE_MS,
  saved,
  saveFailed,
  undo,
  type PhoneDoc,
} from './doc';
import { readKeptDoc, writeKeptDoc } from './store';

/**
 * G-17: one canvas on the phone. Loads the server copy (or, offline, the copy kept on the phone,
 * with its unsaved changes laid back on top), saves pending ops about 1 s after the last change with
 * the A4 retry ladder, keeps the phone's copy after every change, and holds a conflict for the
 * dialog ("Keep mine" resends on the server's version; "Use theirs" reloads).
 */
export type LoadState = 'loading' | 'ready' | 'missing' | 'failed';

export function useCanvasDoc(id: string) {
  const [doc, setDoc] = useState<PhoneDoc | null>(null);
  const [meta, setMeta] = useState<CanvasDocument | null>(null);
  const [load, setLoad] = useState<LoadState>('loading');
  const ref = useRef<PhoneDoc | null>(null);
  const update = useCallback((fn: (s: PhoneDoc) => PhoneDoc) => {
    if (!ref.current) return;
    ref.current = fn(ref.current);
    setDoc(ref.current);
  }, []);

  // Reads the server copy; the first load starts in 'loading' already, so the effect below calls
  // this without a synchronous state change (react-hooks/set-state-in-effect).
  const fetchDoc = useCallback(async () => {
    const kept = await readKeptDoc(id);
    try {
      const r = await canvasDocsApi.read(id);
      // Unsaved changes on the phone go back on top of the server copy.
      const next = fromServer(r.document.version, r.elements, kept?.pending ?? []);
      ref.current = next;
      setDoc(next);
      setMeta(r.document);
      setLoad('ready');
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return setLoad('missing');
      if (kept) {
        const next = {
          ...fromServer(kept.version, kept.elements, kept.pending),
          status: 'offline' as const,
        };
        ref.current = next;
        setDoc(next);
        setLoad('ready');
        return;
      }
      setLoad(e instanceof NetworkError ? 'failed' : 'failed');
    }
  }, [id]);
  const reload = useCallback(async () => {
    setLoad('loading');
    await fetchDoc();
  }, [fetchDoc]);

  useEffect(() => {
    // fetchDoc changes state only after its first await, never synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchDoc();
  }, [fetchDoc]);

  // The phone's copy: the scene as elements, the version and what is still unsent.
  useEffect(() => {
    if (!doc) return;
    writeKeptDoc(id, {
      version: doc.version,
      elements: [...doc.scene.values()].map((e) => ({
        ...e,
        file_id: doc.files.get(e.id) ?? null,
      })),
      pending: [...doc.sending, ...doc.pending],
    });
  }, [doc, id]);

  // The save loop.
  useEffect(() => {
    if (
      !doc ||
      !doc.pending.length ||
      doc.sending.length ||
      doc.status === 'conflict' ||
      doc.status === 'offline'
    )
      return;
    const t = setTimeout(
      () => {
        const cur = ref.current;
        if (!cur) return;
        const { state, batch } = beginSave(cur);
        if (!batch) return;
        ref.current = state;
        setDoc(state);
        void canvasDocsApi
          .ops(id, batch.base_version, batch.ops)
          .then((r) => update((s) => saved(s, r.version)))
          .catch((e: unknown) => {
            if (e instanceof ApiError && e.status === 409) return update(conflicted);
            update(saveFailed);
          });
      },
      retryDelay(doc) ?? SAVE_DEBOUNCE_MS,
    );
    return () => clearTimeout(t);
  }, [doc, id, update]);

  const apply = useCallback((ops: scene.SceneOp[]) => update((s) => change(s, ops)), [update]);
  const keepMineNow = useCallback(async () => {
    try {
      const r = await canvasDocsApi.read(id);
      update((s) => keepMine(s, r.document.version));
    } catch {
      // Still offline: the dialog stays.
    }
  }, [id, update]);

  return {
    doc,
    meta,
    load,
    reload,
    apply,
    undo: () => update(undo),
    redo: () => update(redo),
    retry: () => update((s) => ({ ...s, retries: 0, status: 'unsaved' })),
    keepMine: keepMineNow,
    useTheirs: reload,
    canEdit: meta?.role === 'owner' || meta?.role === 'editor',
    canComment: meta?.role === 'owner' || meta?.role === 'editor' || meta?.role === 'commenter',
  };
}

export type { CanvasOp };
