import NetInfo from '@react-native-community/netinfo';
import type { BoardCanvasView, BoardItem, PutBoardCanvas } from '@tatva/contracts';
import type { CanvasDoc } from '@tatva/core';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ApiError, NetworkError } from '../api';
import { canvasApi, conflictOf } from './canvas-api';
import { readKept, writeKept, type KeptCanvas } from './canvas-store';
import { editorReducer, initialEditor, type EditorAction } from './reducer';
import {
  initialSave,
  retryDelay,
  SAVE_DEBOUNCE_MS,
  saveReducer,
  shouldSave,
  showFailureBanner,
  statusLine,
} from './save';

export type LoadState = 'loading' | 'ready' | 'error';

export interface Conflict {
  server: { canvas: BoardCanvasView['canvas']; items: BoardItem[] };
}

function docOf(view: BoardCanvasView): CanvasDoc {
  return {
    orientation: view.canvas.orientation,
    background: view.canvas.background,
    placements: view.canvas.placements,
  };
}

/**
 * B-04 data and saving (A4-PLAN section 7; D-A4-16, D-A4-17): reads the canvas (or the phone's
 * copy when offline), runs the editor reducer, keeps every change on the phone, saves about one
 * second after the last change against the server version, and reports a conflict or a signed-out
 * session instead of losing work. `now` and timers are real; tests use jest fake timers.
 */
export function useCanvasEditor(
  boardId: string,
  onReady?: (view: BoardCanvasView, placements: number) => void,
) {
  const [load, setLoad] = useState<LoadState>('loading');
  const [view, setView] = useState<BoardCanvasView | null>(null);
  const [editor, dispatch] = useReducer(editorReducer, undefined, () => initialEditor());
  const [save, saveDispatch] = useReducer(saveReducer, undefined, () => initialSave(0));
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [dropped, setDropped] = useState(0);
  const [online, setOnline] = useState(true);
  const [zoom, setZoomState] = useState<KeptCanvas['zoom']>(null);
  const zoomRef = useRef<KeptCanvas['zoom']>(null);
  const editorRef = useRef(editor);
  const saveRef = useRef(save);
  const viewRef = useRef(view);
  const readyRef = useRef(onReady);
  useEffect(() => {
    editorRef.current = editor;
    saveRef.current = save;
    viewRef.current = view;
    readyRef.current = onReady;
  });

  const keep = useCallback(
    (doc: CanvasDoc, base: number, dirty: boolean, v = viewRef.current) => {
      if (!v) return;
      writeKept(boardId, { view: v, doc, base_version: base, dirty, zoom: zoomRef.current });
    },
    [boardId],
  );

  const open = useCallback(async () => {
    const kept = await readKept(boardId);
    zoomRef.current = kept?.zoom ?? null;
    setZoomState(kept?.zoom ?? null);
    try {
      const fresh = await canvasApi.get(boardId);
      setView(fresh);
      setDropped(fresh.dropped);
      if (kept?.dirty && kept.base_version === fresh.canvas.version) {
        // Unsaved work from an earlier visit, still based on the server copy: keep editing it.
        dispatch({ type: 'load', doc: kept.doc, undoLimit: fresh.limits.undo_steps });
        saveDispatch({ type: 'resolved', version: fresh.canvas.version, revision: -1 });
      } else if (kept?.dirty) {
        dispatch({ type: 'load', doc: kept.doc, undoLimit: fresh.limits.undo_steps });
        setConflict({ server: { canvas: fresh.canvas, items: fresh.items } });
        saveDispatch({ type: 'conflict' });
      } else {
        dispatch({ type: 'load', doc: docOf(fresh), undoLimit: fresh.limits.undo_steps });
        saveDispatch({ type: 'resolved', version: fresh.canvas.version, revision: 0 });
      }
      writeKept(boardId, {
        view: fresh,
        doc: kept?.dirty ? kept.doc : docOf(fresh),
        base_version: kept?.dirty ? kept.base_version : fresh.canvas.version,
        dirty: Boolean(kept?.dirty),
        zoom: zoomRef.current,
      });
      setLoad('ready');
      readyRef.current?.(fresh, (kept?.dirty ? kept.doc : docOf(fresh)).placements.length);
    } catch (err) {
      if (kept) {
        setView(kept.view);
        dispatch({ type: 'load', doc: kept.doc, undoLimit: kept.view.limits.undo_steps });
        saveDispatch({
          type: 'resolved',
          version: kept.base_version,
          revision: kept.dirty ? -1 : 0,
        });
        if (err instanceof NetworkError) saveDispatch({ type: 'network_error' });
        setLoad('ready');
        readyRef.current?.(kept.view, kept.doc.placements.length);
        return;
      }
      setLoad('error');
    }
  }, [boardId]);

  useEffect(() => {
    // Deferred like the other screens' first reads: no state is set inside the effect itself.
    void Promise.resolve().then(open);
  }, [open]);

  // Connection: offline keeps changes on the phone; back online sends them.
  useEffect(() => {
    const off = NetInfo.addEventListener((s) => {
      const up = Boolean(s.isConnected) && s.isInternetReachable !== false;
      setOnline(up);
      if (up) saveDispatch({ type: 'online' });
    });
    return off;
  }, []);

  // Every content change is kept on the phone at once, then saved after the pause.
  useEffect(() => {
    if (load !== 'ready') return;
    const dirty = editor.revision !== saveRef.current.savedRevision;
    keep(editor.doc, saveRef.current.baseVersion, dirty);
    saveDispatch({ type: 'changed', revision: editor.revision });
  }, [editor.revision, editor.doc, load, keep]);

  const runSave = useCallback(async () => {
    const s = saveRef.current;
    const e = editorRef.current;
    if (!shouldSave(s, e.revision) || viewRef.current?.read_only) return;
    saveDispatch({ type: 'start', revision: e.revision });
    const body: PutBoardCanvas = {
      base_version: s.baseVersion,
      orientation: e.doc.orientation,
      background: e.doc.background,
      placements: e.doc.placements,
    };
    try {
      const saved = await canvasApi.put(boardId, body);
      setView(saved);
      if (saved.dropped > 0) setDropped((n) => n + saved.dropped);
      saveDispatch({ type: 'saved', version: saved.canvas.version });
      keep(e.doc, saved.canvas.version, editorRef.current.revision !== e.revision, saved);
    } catch (err) {
      const c = conflictOf(err);
      if (c) {
        setConflict({ server: c });
        saveDispatch({ type: 'conflict' });
      } else if (err instanceof NetworkError) saveDispatch({ type: 'network_error' });
      else if (err instanceof ApiError && (err.status === 401 || err.code === 'SESSION_EXPIRED')) {
        saveDispatch({ type: 'signed_out' });
      } else saveDispatch({ type: 'server_error' });
    }
  }, [boardId, keep]);

  // The debounce, the retry backoff and the save after an in-flight change.
  useEffect(() => {
    if (load !== 'ready') return;
    if (
      save.status === 'pending' ||
      (save.status === 'saved' && save.savedRevision !== editor.revision)
    ) {
      const t = setTimeout(() => void runSave(), SAVE_DEBOUNCE_MS);
      return () => clearTimeout(t);
    }
    if (save.status === 'retrying') {
      const t = setTimeout(() => void runSave(), retryDelay(save.failures));
      return () => clearTimeout(t);
    }
    return undefined;
  }, [save.status, save.savedRevision, save.failures, editor.revision, load, runSave]);

  /** Conflict choices (D-A4-17). */
  const keepPhone = useCallback(() => {
    const c = conflict;
    if (!c) return;
    setConflict(null);
    saveDispatch({ type: 'resolved', version: c.server.canvas.version, revision: -1 });
  }, [conflict]);

  const takeOther = useCallback(() => {
    const c = conflict;
    if (!c || !viewRef.current) return;
    const doc: CanvasDoc = {
      orientation: c.server.canvas.orientation,
      background: c.server.canvas.background,
      placements: c.server.canvas.placements,
    };
    const next = { ...viewRef.current, canvas: c.server.canvas, items: c.server.items };
    setView(next);
    setConflict(null);
    dispatch({ type: 'replace', doc });
    saveDispatch({
      type: 'resolved',
      version: c.server.canvas.version,
      revision: editorRef.current.revision,
    });
    writeKept(boardId, {
      view: next,
      doc,
      base_version: c.server.canvas.version,
      dirty: false,
      zoom: zoomRef.current,
    });
  }, [boardId, conflict]);

  const keepBoth = useCallback(
    async (idempotencyKey: string) => {
      const c = conflict;
      if (!c) return null;
      const e = editorRef.current;
      const copy = await canvasApi.copy(
        boardId,
        {
          canvas: {
            orientation: e.doc.orientation,
            background: e.doc.background,
            placements: e.doc.placements,
          },
        },
        idempotencyKey,
      );
      takeOther();
      return copy;
    },
    [boardId, conflict, takeOther],
  );

  const retryNow = useCallback(() => void runSave(), [runSave]);

  const items = useMemo(() => new Map((view?.items ?? []).map((i) => [i.id, i])), [view?.items]);

  const reopen = useCallback(() => {
    setLoad('loading');
    void open();
  }, [open]);

  return {
    load,
    reopen,
    view,
    setView,
    items,
    editor,
    dispatch: dispatch as (a: EditorAction) => void,
    save,
    status: statusLine(save, editor.revision),
    failureBanner: showFailureBanner(save),
    signedOut: save.status === 'signed_out',
    online,
    conflict,
    keepPhone,
    takeOther,
    keepBoth,
    retryNow,
    dropped,
    clearDropped: () => setDropped(0),
    setZoom: (z: KeptCanvas['zoom']) => {
      zoomRef.current = z;
      setZoomState(z);
    },
    zoom,
  };
}
