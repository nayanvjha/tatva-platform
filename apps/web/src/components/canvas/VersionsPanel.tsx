'use client';

import type { CanvasVersion, CanvasVersionRestored } from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import {
  listVersions,
  readActsAsProfessional,
  restoreVersion,
  saveRevisionReason,
  saveVersion,
} from './canvas-client';
import { RevisionReasonPicker } from './RevisionReasonPicker';
import styles from './canvas.module.css';

/** Runs an async handler from a JSX event attribute without returning its promise. */
const fire =
  <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) =>
  (...a: A): void => {
    void fn(...a);
  };

/**
 * G-15 (09_CANVAS section 9): named versions. Editors save the canvas as it is now with an optional
 * name; anyone on the canvas sees the list. Restore asks first and says what happens: the canvas goes
 * back to that version as a new version, and nothing in the history is lost.
 */
export const RESTORE_WORDS =
  'The canvas will look as it did then. This is saved as a new version, so nothing is lost.';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });

export function VersionsPanel({
  docId,
  canEdit,
  askReasons = false,
  onRestored,
  onClose,
}: {
  docId: string;
  canEdit: boolean;
  /** AI3-12: `features.dataset_signals` is on; a professional is asked why after a save. */
  askReasons?: boolean;
  onRestored: (r: CanvasVersionRestored) => void;
  onClose: () => void;
}) {
  const [items, setItems] = useState<CanvasVersion[] | null>(null);
  const [label, setLabel] = useState('');
  const [confirm, setConfirm] = useState<CanvasVersion | null>(null);
  const [note, setNote] = useState('');
  // AI3-12: the saved version number a professional is asked about, or null.
  const [askFor, setAskFor] = useState<number | null>(null);

  // Reload by bumping `tick`; the read lands in a .then (no state set during the effect itself).
  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    void listVersions(docId).then((r) => {
      if (live) setItems(r.ok ? r.data.data : []);
    });
    return () => {
      live = false;
    };
  }, [docId, tick]);

  return (
    <aside className={styles.outline} aria-label="Versions" data-testid="versions-panel">
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>Versions</h2>
        <button type="button" className={styles.textButton} onClick={onClose}>
          Close
        </button>
      </div>
      {canEdit ? (
        <form
          className={styles.commentForm}
          onSubmit={fire(async (e) => {
            e.preventDefault();
            const r = await saveVersion(docId, label.trim() || undefined);
            setNote(r.ok ? 'Version saved.' : 'The version could not be saved. Try again.');
            if (r.ok) {
              setLabel('');
              load();
              const n = r.data.number;
              if (askReasons && n >= 2 && (await readActsAsProfessional())) setAskFor(n);
            }
          })}
        >
          <label className={styles.muted} htmlFor="version-name">
            Name (optional)
          </label>
          <input
            id="version-name"
            className={styles.commentInput}
            value={label}
            maxLength={80}
            onChange={(e) => setLabel(e.target.value)}
          />
          <button type="submit" className={styles.primary}>
            Save this version
          </button>
        </form>
      ) : null}
      {askFor !== null ? (
        <RevisionReasonPicker
          key={askFor}
          send={async (code) => (await saveRevisionReason(docId, askFor, code)).ok}
          onDone={() => setAskFor(null)}
        />
      ) : null}
      {items === null ? <p className={styles.muted}>Loading</p> : null}
      {items?.length === 0 ? <p className={styles.muted}>No saved versions yet.</p> : null}
      <ol className={styles.threadList}>
        {(items ?? []).map((v) => (
          <li key={v.number} className={styles.thread}>
            <strong>{v.label ?? `Version ${v.number}`}</strong>
            <p className={styles.muted}>
              {when(v.created_at)}
              {v.made_by_name ? ` · ${v.made_by_name}` : ''} · {v.element_count} item
              {v.element_count === 1 ? '' : 's'}
              {v.restored_from ? ` · from version ${v.restored_from}` : ''}
            </p>
            {canEdit ? (
              <button type="button" className={styles.textButton} onClick={() => setConfirm(v)}>
                Restore
              </button>
            ) : null}
          </li>
        ))}
      </ol>
      <p className={styles.muted} role="status">
        {note}
      </p>
      {confirm ? (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="restore-title"
          className={styles.dialog}
        >
          <h2 id="restore-title">Restore {confirm.label ?? `version ${confirm.number}`}?</h2>
          <p>{RESTORE_WORDS}</p>
          <div className={styles.dialogActions}>
            <button type="button" className={styles.textButton} onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button
              type="button"
              className={styles.primary}
              autoFocus
              onClick={fire(async () => {
                const r = await restoreVersion(docId, confirm.number);
                setConfirm(null);
                setNote(
                  r.ok
                    ? 'Restored as a new version.'
                    : 'The version could not be restored. Try again.',
                );
                if (r.ok) {
                  onRestored(r.data);
                  load();
                }
              })}
            >
              Restore
            </button>
          </div>
        </div>
      ) : null}
    </aside>
  );
}
