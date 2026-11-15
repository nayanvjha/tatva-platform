'use client';

import { CircleAlert, Download, HardDrive } from 'lucide-react';
import { useState } from 'react';
import { Modal } from './Modal';
import { STORAGE_COPY, type StorageProblem } from './store';
import styles from './studio.module.css';

/**
 * BF-080 (D-BF-0805, REVIEW): the words that say where a design is saved, by their `copy.md`
 * key (BF-010 copy deck). "Saved on this device only" is one string at every width.
 */
export const SAVE_COPY = {
  'save.saving': 'Saving',
  'save.device': 'Saved on this device only',
  'save.what': 'What does this mean?',
  'save.explain_title': 'Where your design is saved',
  'save.explain':
    "Your design is kept in this browser on this device. Clearing the browser's data deletes it. Download your project to keep a copy.",
  'save.full': STORAGE_COPY.quota,
  'save.private': STORAGE_COPY.private,
  'save.see_designs': 'See my designs',
  'save.move_failed_one': STORAGE_COPY.moveFailedOne,
  'save.move_failed_many': STORAGE_COPY.moveFailedMany,
  'save.moving': 'Moving your designs to safer storage',
  'save.opening': 'Opening your design',
  'save.delete_confirm': 'This deletes the design from this browser. It cannot be undone.',
  'save.newer_project': 'This project file was made by a newer version of Tatva.',
  'save.image_dropped':
    'The plan image in this file could not be used, so the design opened without it.',
  'menu.download': 'Download my project',
  'menu.open_file': 'Open a project file',
} as const;

const C = SAVE_COPY;

/** "What does this mean?": a button that opens the explanation in a dialog (focus returns). */
export function SaveExplainer({ label }: { label?: string } = {}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={label ? styles.saveLink : styles.btnGhost}
        aria-haspopup="dialog"
        // int-6: with a label the status words are the button (one item in the Simple top bar,
        // so it stays on one line at 1,024 px); its accessible name stays "What does this mean?".
        aria-label={label ? C['save.what'] : undefined}
        title={label ? C['save.what'] : undefined}
        onClick={() => setOpen(true)}
      >
        {label ?? C['save.what']}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={C['save.explain_title']}>
        <p className={styles.muted}>{C['save.explain']}</p>
        <div className={styles.row}>
          <button type="button" className={styles.btn} onClick={() => setOpen(false)}>
            Close
          </button>
        </div>
      </Modal>
    </>
  );
}

/**
 * Storage full (item 13) or private mode (item 14). The person's change stays on screen; the
 * notice only says how to keep it. `onSeeDesigns` is left out where the list is already shown.
 */
export function StorageNotice({
  problem,
  onDownload,
  onSeeDesigns,
}: {
  problem: StorageProblem | null;
  onDownload?: () => void;
  onSeeDesigns?: () => void;
}) {
  if (!problem) return null;
  const text = problem === 'quota' ? C['save.full'] : C['save.private'];
  return (
    <div
      className={styles.storageNotice}
      role={problem === 'quota' ? 'alert' : 'status'}
      data-testid={`storage-${problem}`}
    >
      <p className={styles.storageNoticeText}>
        {problem === 'quota' ? (
          <CircleAlert size={16} aria-hidden="true" />
        ) : (
          <HardDrive size={16} aria-hidden="true" />
        )}
        <span>{text}</span>
      </p>
      {onDownload || (problem === 'quota' && onSeeDesigns) ? (
        <div className={styles.row}>
          {onDownload ? (
            <button type="button" className={styles.btn} onClick={onDownload}>
              <Download size={16} aria-hidden="true" /> {C['menu.download']}
            </button>
          ) : null}
          {problem === 'quota' && onSeeDesigns ? (
            <button type="button" className={styles.btn} onClick={onSeeDesigns}>
              {C['save.see_designs']}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
