'use client';

import { useEffect, useState } from 'react';
import { Modal } from '../Modal';
import styles from '../studio.module.css';
import {
  deviceDesigns,
  moveDesigns,
  MOVE_COPY,
  removeDeviceCopies,
  type DeviceDesign,
  type MoveResult,
} from './move-to-account';

type Phase =
  | { kind: 'loading' }
  | { kind: 'choose' }
  | { kind: 'moving'; n: number; of: number }
  | { kind: 'done'; result: MoveResult }
  | { kind: 'removed' };

/**
 * BF-081 item 4 (D-BF-0811) and DS-010 task 11: opens on first sign-in with every browser design
 * ticked. A failure keeps that design's browser copy and says how many did not move; copies of
 * designs that moved stay until the person chooses "Remove the copies on this laptop".
 */
export function MoveToAccountDialog({
  open,
  userId,
  currentPlanId,
  onClose,
  onMoved,
}: {
  open: boolean;
  userId: string;
  /** The design open in the editor: kept as the working copy when copies are removed. */
  currentPlanId: string | null;
  onClose: () => void;
  onMoved: (result: MoveResult) => void;
}) {
  const [designs, setDesigns] = useState<DeviceDesign[]>([]);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });

  useEffect(() => {
    if (!open) return;
    let live = true;
    void deviceDesigns().then((all) => {
      if (!live) return;
      const waiting = all.filter((d) => !d.moved);
      setDesigns(waiting);
      setTicked(new Set(waiting.map((d) => d.meta.id)));
      setPhase({ kind: 'choose' });
    });
    return () => {
      live = false;
    };
  }, [open]);

  const move = async (ids: string[]) => {
    setPhase({ kind: 'moving', n: 1, of: ids.length });
    const result = await moveDesigns(ids, userId, (n, of) => setPhase({ kind: 'moving', n, of }));
    setPhase({ kind: 'done', result });
    onMoved(result);
  };

  let body;
  if (phase.kind === 'loading')
    body = <p className={styles.muted}>Looking for designs in this browser</p>;
  else if (phase.kind === 'moving')
    body = (
      <p className={styles.muted} role="status">
        {MOVE_COPY.moving(phase.n, phase.of)}
      </p>
    );
  else if (phase.kind === 'removed')
    body = (
      <>
        <p role="status">{MOVE_COPY.removed}</p>
        <button type="button" className={styles.btn} onClick={onClose}>
          {MOVE_COPY.close}
        </button>
      </>
    );
  else if (phase.kind === 'done') {
    const { moved, failed } = phase.result;
    body = (
      <>
        {moved.length ? (
          <p role="status">
            {moved.length === 1 ? MOVE_COPY.done_one : MOVE_COPY.done_many(moved.length)}
          </p>
        ) : null}
        {failed.length ? (
          <p className={styles.error} role="alert">
            {MOVE_COPY.failed(failed.length)}
          </p>
        ) : null}
        {moved.length ? <p className={styles.muted}>{MOVE_COPY.kept}</p> : null}
        <div className={styles.row}>
          {failed.length ? (
            <button type="button" className={styles.btn} onClick={() => void move(failed)}>
              {MOVE_COPY.try_again}
            </button>
          ) : null}
          {moved.length ? (
            <button
              type="button"
              className={styles.btn}
              onClick={() =>
                void removeDeviceCopies(moved, currentPlanId).then(() =>
                  setPhase({ kind: 'removed' }),
                )
              }
            >
              {MOVE_COPY.remove}
            </button>
          ) : null}
          <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={onClose}>
            {moved.length ? MOVE_COPY.keep : MOVE_COPY.close}
          </button>
        </div>
      </>
    );
  } else if (designs.length === 0)
    body = (
      <>
        <p className={styles.muted}>{MOVE_COPY.none}</p>
        <button type="button" className={styles.btn} onClick={onClose}>
          {MOVE_COPY.close}
        </button>
      </>
    );
  else
    body = (
      <>
        <p className={styles.muted}>{MOVE_COPY.body}</p>
        <fieldset className={styles.moveList}>
          <legend className={styles.srOnly}>{MOVE_COPY.title}</legend>
          {designs.map((d) => (
            <label key={d.meta.id} className={styles.moveRow}>
              <input
                type="checkbox"
                checked={ticked.has(d.meta.id)}
                onChange={(e) =>
                  setTicked((t) => {
                    const next = new Set(t);
                    if (e.target.checked) next.add(d.meta.id);
                    else next.delete(d.meta.id);
                    return next;
                  })
                }
              />
              <span>{d.meta.name || 'My home'}</span>
            </label>
          ))}
        </fieldset>
        <div className={styles.row}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={ticked.size === 0}
            onClick={() =>
              void move(designs.filter((d) => ticked.has(d.meta.id)).map((d) => d.meta.id))
            }
          >
            {MOVE_COPY.move}
          </button>
          <button type="button" className={styles.btnGhost} onClick={onClose}>
            {MOVE_COPY.not_now}
          </button>
        </div>
      </>
    );

  return (
    <Modal open={open} onClose={onClose} title={MOVE_COPY.title}>
      <div className={styles.column} data-testid="move-to-account">
        {body}
      </div>
    </Modal>
  );
}
