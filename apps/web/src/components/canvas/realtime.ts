'use client';

import { RealtimeTicket } from '@tatva/contracts';
import { scene } from '@tatva/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { memberFetch } from '@/lib/member-api';

/**
 * G-16 (D-G-06): live canvas editing. Asks the API for a ticket (viewers get read-only ones), opens a
 * Hocuspocus connection to the realtime service, and hands the editor three things: the connection
 * status, the other people present, and `send` for local ops. Remote changes arrive through
 * `onRemote` with the whole live scene. With no service configured (503) or the switch off, it stays
 * `off` and the canvas uses the G-15 save path; a dropped connection shows "Live editing paused" after
 * the fallback delay and the editor saves through the API until the connection returns.
 */
export type LiveStatus = 'off' | 'connecting' | 'live' | 'reconnecting' | 'paused';
export interface Presence {
  clientId: number;
  name: string;
  colour: PresenceColour;
  cursor: { x: number; y: number } | null;
  selection: string[];
}
/** Canvas colour names (tokens), so a person's colour always has a name beside it. */
export const PRESENCE_COLOURS = ['accent', 'sage', 'clay', 'sky', 'rose'] as const;
export type PresenceColour = (typeof PRESENCE_COLOURS)[number];
export const colourFor = (clientId: number): PresenceColour =>
  PRESENCE_COLOURS[clientId % PRESENCE_COLOURS.length]!;

export const STATUS_WORDS: Record<Exclude<LiveStatus, 'off'>, string> = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  paused: 'Live editing paused. Your changes still save.',
};

const LOCAL = 'local';

/** Up to `max` faces, then "+n". */
export function avatarRow<T>(people: readonly T[], max = 4): { shown: T[]; more: number } {
  return { shown: people.slice(0, max), more: Math.max(0, people.length - max) };
}

const getTicket = (documentId: string) =>
  memberFetch('/realtime/tickets', RealtimeTicket, {
    method: 'POST',
    body: { document_id: documentId },
  });

export function useRealtimeCanvas(
  documentId: string,
  enabled: boolean,
  onRemote: (elements: ReturnType<typeof scene.yDocToElements>, first: boolean) => void,
) {
  const [status, setStatus] = useState<LiveStatus>('off');
  const [access, setAccess] = useState<'edit' | 'read' | null>(null);
  const [others, setOthers] = useState<Presence[]>([]);
  /** W2.01 (AC-04): changes sent but not yet acknowledged by the realtime server. */
  const [unsynced, setUnsynced] = useState(0);
  const docRef = useRef<Y.Doc | null>(null);
  const providerRef = useRef<{
    setAwarenessField: (k: string, v: unknown) => void;
    destroy: () => void;
  } | null>(null);
  const remoteRef = useRef(onRemote);
  useEffect(() => {
    remoteRef.current = onRemote;
  }, [onRemote]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let pauseTimer: ReturnType<typeof setTimeout> | null = null;
    let cleanup = () => undefined as void;
    void (async () => {
      const first = await getTicket(documentId);
      if (!alive || !first.ok) return; // 503: no service configured; 404: off or no access.
      const [{ HocuspocusProvider }, Yjs] = await Promise.all([
        import('@hocuspocus/provider'),
        import('yjs'),
      ]);
      if (!alive) return;
      setAccess(first.data.access);
      setStatus('connecting');
      const ydoc = new Yjs.Doc();
      docRef.current = ydoc;
      let synced = false;
      let usedFirst = false;
      const dropped = () => {
        setStatus((st) => (st === 'paused' ? st : 'reconnecting'));
        if (pauseTimer) clearTimeout(pauseTimer);
        pauseTimer = setTimeout(
          () => setStatus('paused'),
          first.data.fallback_after_seconds * 1000,
        );
      };
      const provider = new HocuspocusProvider({
        url: first.data.url,
        name: documentId,
        document: ydoc,
        // A fresh ticket on every (re)connect: an expired one is refreshed silently.
        token: async () => {
          if (!usedFirst) {
            usedFirst = true;
            return first.data.ticket;
          }
          const t = await getTicket(documentId);
          return t.ok ? t.data.ticket : '';
        },
        // W2.01 (AC-04): the server acknowledges each change; until then the editor says Saving.
        onUnsyncedChanges: ({ number }) => setUnsynced(number),
        onSynced: () => {
          if (pauseTimer) clearTimeout(pauseTimer);
          setStatus('live');
          remoteRef.current(scene.yDocToElements(ydoc), !synced);
          synced = true;
        },
        // A dropped socket reports `close` (the server going away reports only that), and a lost
        // network `disconnect`: either way, reconnecting, then paused after the fallback delay.
        onClose: () => dropped(),
        onDisconnect: () => dropped(),
        onAwarenessChange: ({ states }) => {
          const mine = ydoc.clientID;
          setOthers(
            states
              .filter((st) => st.clientId !== mine && typeof st.name === 'string')
              .map((st) => ({
                clientId: st.clientId,
                name: String(st.name),
                colour: colourFor(st.clientId),
                cursor: (st.cursor as Presence['cursor']) ?? null,
                selection: Array.isArray(st.selection) ? (st.selection as string[]) : [],
              })),
          );
        },
      });
      provider.setAwarenessField('name', first.data.name);
      providerRef.current = provider;
      const map = scene.elementsOf(ydoc);
      const observer = (_e: unknown, tr: Y.Transaction) => {
        if (tr.origin !== LOCAL && synced) remoteRef.current(scene.yDocToElements(ydoc), false);
      };
      map.observeDeep(observer);
      // No connection within the fallback delay: paused (the save path carries on).
      pauseTimer = setTimeout(
        () => !synced && setStatus('paused'),
        first.data.fallback_after_seconds * 1000,
      );
      cleanup = () => {
        map.unobserveDeep(observer);
        provider.destroy();
        ydoc.destroy();
      };
    })();
    return () => {
      alive = false;
      if (pauseTimer) clearTimeout(pauseTimer);
      cleanup();
      docRef.current = null;
      providerRef.current = null;
      setStatus('off');
      setOthers([]);
    };
  }, [documentId, enabled]);

  /** Local ops into the live document (only while live). */
  const send = useCallback((ops: readonly scene.SceneOp[]) => {
    const d = docRef.current;
    if (d && ops.length) scene.applyOpsToYDoc(d, ops, LOCAL);
  }, []);
  const setPresence = useCallback(
    (cursor: { x: number; y: number } | null, selection: string[]) => {
      const p = providerRef.current;
      if (!p) return;
      p.setAwarenessField('cursor', cursor);
      p.setAwarenessField('selection', selection);
    },
    [],
  );

  return { status, access, others, send, setPresence, unsynced };
}
