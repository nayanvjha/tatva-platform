'use client';

import type { PlanScene } from '@tatva/contracts';
import { Download, FolderOpen } from 'lucide-react';
import { type RefObject, useId, useRef, useState } from 'react';
import { importProject, downloadProject, readProjectFile } from './project-file';
import { SAVE_COPY } from './SaveNotice';
import styles from './studio.module.css';

/** A design opened from a file: always a new id (BF-080 item 10). */
export interface OpenedProject {
  id: string;
  scene: PlanScene;
  underlayUrl: string | null;
  notes: string[];
}

const C = SAVE_COPY;

/**
 * BF-080 item 10: "Open a project file". Takes `.tatva-project.json` and the older
 * `.tatva-plan.json`; checks size, then the contract, then each image's bytes, and keeps the
 * file as a new design. `asButton` shows a button that opens the file picker; otherwise the
 * labelled file field shows. BF-060: with `inputRef` the field is hidden and the caller (the
 * project menu's "Open a project file") opens the picker through it.
 */
export function OpenProjectFile({
  onOpened,
  asButton = false,
  label = C['menu.open_file'],
  inputRef,
}: {
  onOpened: (p: OpenedProject) => void;
  asButton?: boolean;
  label?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const own = useRef<HTMLInputElement>(null);
  const input = inputRef ?? own;
  const errorId = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      {asButton ? (
        <button
          type="button"
          className={styles.btn}
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <FolderOpen size={16} aria-hidden="true" /> {label}
        </button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        aria-label={label}
        aria-describedby={error ? errorId : undefined}
        hidden={asButton || !!inputRef}
        onChange={(e) =>
          void (async () => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setError(null);
            setBusy(true);
            try {
              const read = await readProjectFile(f);
              if (!read.ok) {
                setError(read.reason);
                return;
              }
              const opened = await importProject(read.project);
              onOpened({ ...opened, notes: [...read.notes, ...opened.notes] });
            } catch {
              setError('That file could not be read.');
            } finally {
              setBusy(false);
            }
          })()
        }
      />
      {busy ? (
        <p className={styles.muted} role="status">
          {C['save.opening']}
        </p>
      ) : null}
      {error ? (
        <p className={styles.error} id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/**
 * BF-080 item 11: the two project entries, in the Export dialog of the Advanced (PS-1) editor. In
 * the simple workspace they are entries of the project menu instead (BF-060, `ProjectMenu.tsx`).
 */
export function ProjectFileActions({
  planId,
  plan,
  onOpened,
}: {
  planId: string;
  plan: PlanScene;
  onOpened?: (p: OpenedProject) => void;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className={styles.row} role="group" aria-label="Your project">
      <button
        type="button"
        className={styles.btn}
        onClick={() =>
          void downloadProject(planId, plan).then(
            () => setMsg('Project file downloaded.'),
            () => setMsg('The project file could not be made. Try again.'),
          )
        }
      >
        <Download size={16} aria-hidden="true" /> {C['menu.download']}
      </button>
      {onOpened ? <OpenProjectFile asButton onOpened={onOpened} /> : null}
      {msg ? (
        <p className={styles.muted} role="status">
          {msg}
        </p>
      ) : null}
    </div>
  );
}
