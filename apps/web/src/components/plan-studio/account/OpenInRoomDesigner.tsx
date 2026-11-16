'use client';

import type { PlanRoomLink, RoomLinkDifferences } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import styles from '../studio.module.css';
import {
  listRoomLinks,
  openRoomInDesigner,
  reviewRoomLink,
  ROOM_DESIGNER_COPY as C,
  roomDesignerError,
  roomLinkDifferences,
} from './room-designer';

/**
 * EC-012 stage 1 = DS-037: the room inspector's "Open in room designer". It replaces the
 * placeholder that waited for web sign-in. `account` is null when web sign-in is off here; then
 * the button stays unavailable with the reason in words. A design that is not saved to the account
 * offers the save first. A linked room shows where to find it and what is different, read on
 * request; nothing is ever copied across.
 */
export interface RoomDesignerAccess {
  /** The account plan id, when this design is saved to the signed-in member's account. */
  planId: string | null;
  /** Starts sign-in or "save to your account". */
  onSaveToAccount: () => void;
}

type View =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'linked'; link: PlanRoomLink }
  | { kind: 'failed' };

export function OpenInRoomDesigner({
  roomId,
  access,
  fetcher,
}: {
  roomId: string;
  access: RoomDesignerAccess | null;
  fetcher?: typeof fetch;
}) {
  const planId = access?.planId ?? null;
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diff, setDiff] = useState<RoomLinkDifferences | null>(null);

  useEffect(() => {
    if (!planId) return;
    let active = true;
    void listRoomLinks(planId, fetcher).then((r) => {
      if (!active) return;
      if (!r.ok) {
        setView({ kind: 'failed' });
        return;
      }
      const link = r.data.items.find((l) => l.plan_room_id === roomId);
      setView(link ? { kind: 'linked', link } : { kind: 'none' });
      setDiff(null);
      setError(null);
    });
    return () => {
      active = false;
    };
  }, [planId, roomId, fetcher]);

  if (!access) {
    return (
      <div data-testid="room-designer">
        <button
          type="button"
          className={`${styles.btn} ${styles.unavailable}`}
          aria-disabled="true"
        >
          {C.open}
        </button>
        <p className={styles.caption}>{C.offCaption}</p>
      </div>
    );
  }

  if (!planId) {
    return (
      <div data-testid="room-designer">
        <button type="button" className={styles.btn} onClick={access.onSaveToAccount}>
          {C.saveFirst}
        </button>
        <p className={styles.caption}>{C.signedOutCaption}</p>
      </div>
    );
  }

  const open = async () => {
    setBusy(true);
    setError(null);
    const r = await openRoomInDesigner(planId, roomId, fetcher);
    if (r.ok) setView({ kind: 'linked', link: r.data.link });
    else if (r.code === 'ROOM_ALREADY_LINKED') {
      const again = await listRoomLinks(planId, fetcher);
      const link = again.ok ? again.data.items.find((l) => l.plan_room_id === roomId) : undefined;
      if (link) setView({ kind: 'linked', link });
      else setError(C.errors.fallback);
    } else setError(roomDesignerError(r));
    setBusy(false);
  };

  const check = async (link: PlanRoomLink) => {
    setBusy(true);
    setError(null);
    const r = await roomLinkDifferences(planId, link.id, fetcher);
    if (r.ok) {
      setDiff(r.data);
      setView({ kind: 'linked', link: r.data.link });
    } else setError(roomDesignerError(r));
    setBusy(false);
  };

  const review = async (d: RoomLinkDifferences) => {
    setBusy(true);
    setError(null);
    const r = await reviewRoomLink(
      planId,
      d.link.id,
      { plan_version: d.plan_version, design_version: d.design_version },
      fetcher,
    );
    if (r.ok) {
      setView({ kind: 'linked', link: r.data });
      setDiff(null);
    } else setError(roomDesignerError(r));
    setBusy(false);
  };

  const errorLine = error ? (
    <p className={styles.notice} role="alert">
      {error}
    </p>
  ) : null;

  if (view.kind === 'loading') {
    return (
      <div data-testid="room-designer" aria-busy="true">
        <button type="button" className={styles.btn} disabled>
          {C.open}
        </button>
      </div>
    );
  }

  if (view.kind !== 'linked') {
    return (
      <div data-testid="room-designer">
        <button type="button" className={styles.btn} disabled={busy} onClick={() => void open()}>
          {busy ? C.opening : C.open}
        </button>
        <p className={styles.caption}>{C.openCaption}</p>
        {errorLine}
      </div>
    );
  }

  const { link } = view;
  const changed = link.plan_changed || link.room_changed;
  return (
    <div data-testid="room-designer">
      <p className={styles.caption}>{C.linked}</p>
      {diff ? (
        diff.status === 'plan_room_unavailable' ? (
          <p className={styles.caption}>{C.roomGone}</p>
        ) : diff.differences.length === 0 ? (
          <p className={styles.caption}>{C.inStep}</p>
        ) : (
          <section aria-label={C.changedTitle}>
            <h4 className={styles.h3}>{C.changedTitle}</h4>
            <ul>
              {diff.differences.map((d) => (
                <li key={d.key} className={styles.caption}>
                  {d.message}
                </li>
              ))}
            </ul>
          </section>
        )
      ) : changed ? (
        <p className={styles.caption}>{C.changedSince}</p>
      ) : null}
      {diff && diff.status === 'changed' ? (
        <button
          type="button"
          className={styles.btn}
          disabled={busy}
          onClick={() => void review(diff)}
        >
          {C.reviewed}
        </button>
      ) : (
        <button
          type="button"
          className={styles.btnGhost}
          disabled={busy}
          onClick={() => void check(link)}
        >
          {busy ? C.checking : C.check}
        </button>
      )}
      {errorLine}
    </div>
  );
}
