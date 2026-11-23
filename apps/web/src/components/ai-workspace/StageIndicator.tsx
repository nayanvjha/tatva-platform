'use client';

/*
 * Stage indicator (02-SCREEN-SPECS 4.1, 05-DESIGN-SYSTEM 9): one line over the canvas, driven only by
 * `WorkspaceRun.stage`, `concept` and `of` (for example "Making concept 2 of 3"), announced politely.
 * No percentage, no timer, no time-based animation: the line changes only when the server's stage
 * does. The dot row is static: one dot per concept asked, filled for each concept that arrived.
 */

import type { WorkspaceRun } from '@tatva/contracts';
import { askedConcepts, madeConcepts, stageLine } from './workspace-model';
import styles from './workspace.module.css';

export function StageIndicator({ run, note }: { run: WorkspaceRun; note?: string | null }) {
  const made = madeConcepts(run).length;
  const asked = askedConcepts(run);
  return (
    <div className={styles.stagePanel} role="status" aria-live="polite" data-stage={run.stage}>
      <p>{stageLine(run)}</p>
      {note ? <p className={styles.meta}>{note}</p> : null}
      {asked > 1 ? (
        <ul className={styles.dots} aria-hidden="true">
          {Array.from({ length: asked }, (_, i) => (
            <li key={i} className={`${styles.dot} ${i < made ? styles.dotDone : ''}`} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
