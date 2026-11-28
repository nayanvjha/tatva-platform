'use client';

import type { CanvasExport, CanvasExportCreate, CanvasExportFormat } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { webEvent } from '@/lib/web-events';
import { cancelExport, readExport, startExport } from './canvas-client';
import styles from './canvas.module.css';

/** Runs an async handler from a JSX event attribute without returning its promise. */
const fire =
  <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) =>
  (...a: A): void => {
    void fn(...a);
  };

/**
 * G-15 (09_CANVAS section 12): one export dialog for the canvas. Scope (the selection, chosen frames
 * or the whole canvas), format, sharpness, and "Save to project". The export runs on the server and
 * keeps every "Made with Tatva AI" mark, match label and credit; progress shows its stage; when ready the
 * download is a short private link. TD-36 (the two older dialogs) is not merged here (recorded).
 */
export const STAGE_WORDS: Record<string, string> = {
  queued: 'Waiting to start',
  preparing: 'Getting ready',
  pictures: 'Gathering pictures',
  drawing: 'Drawing',
  writing: 'Writing the file',
};
export const ERROR_WORDS: Record<string, string> = {
  too_large:
    'This area is too large to export. Export frames one at a time, or at normal sharpness.',
  file_too_large: 'The file would be too large. Try fewer frames or normal sharpness.',
  empty: 'There is nothing on this canvas to export.',
};

export function exportBody(o: {
  scope: 'selection' | 'frames' | 'board';
  selection: string[];
  frames: string[];
  format: CanvasExportFormat;
  scale: 1 | 2;
  save: boolean;
}): CanvasExportCreate | null {
  const scope =
    o.scope === 'board'
      ? { kind: 'board' as const }
      : o.scope === 'frames'
        ? o.frames.length
          ? { kind: 'frames' as const, ids: o.frames }
          : null
        : o.selection.length
          ? { kind: 'selection' as const, ids: o.selection }
          : null;
  return scope ? { format: o.format, scope, scale: o.scale, save_to_project: o.save } : null;
}

export function ExportDialog({
  docId,
  frames,
  selection,
  inProject,
  onClose,
}: {
  docId: string;
  frames: { id: string; name: string }[];
  selection: string[];
  inProject: boolean;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<'selection' | 'frames' | 'board'>(
    selection.length ? 'selection' : frames.length ? 'frames' : 'board',
  );
  const [chosen, setChosen] = useState<string[]>(frames.map((f) => f.id));
  const [format, setFormat] = useState<CanvasExportFormat>('pdf');
  const [scale, setScale] = useState<1 | 2>(1);
  const [save, setSave] = useState(false);
  const [job, setJob] = useState<CanvasExport | null>(null);
  const [note, setNote] = useState('');

  const busy = !!job && ['queued', 'preparing', 'rendering'].includes(job.status);
  useEffect(() => {
    if (!job || !busy) return;
    const t = setTimeout(() => {
      void readExport(job.id).then((r) => r.ok && setJob(r.data));
    }, 1500);
    return () => clearTimeout(t);
  }, [job, busy]);

  const go = async () => {
    const body = exportBody({ scope, selection, frames: chosen, format, scale, save });
    if (!body) return setNote('Choose what to export.');
    const r = await startExport(docId, body);
    if (!r.ok)
      return setNote(
        r.code === 'CANVAS_EXPORT_ACTIVE'
          ? 'Another export of this canvas is still running. Try again when it finishes.'
          : 'The export could not start. Try again.',
      );
    webEvent('canvas_exported', { format, scope: body.scope.kind });
    setNote('');
    setJob(r.data);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-title"
      className={styles.dialog}
      data-testid="export-dialog"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <h2 id="export-title">Export</h2>
      <fieldset className={styles.fields}>
        <legend>What</legend>
        <label>
          <input
            type="radio"
            name="scope"
            checked={scope === 'selection'}
            disabled={!selection.length}
            onChange={() => setScope('selection')}
          />{' '}
          The selection ({selection.length})
        </label>
        <label>
          <input
            type="radio"
            name="scope"
            checked={scope === 'frames'}
            disabled={!frames.length}
            onChange={() => setScope('frames')}
          />{' '}
          Frames
        </label>
        {scope === 'frames' ? (
          <div className={styles.frameChecks}>
            {frames.map((f) => (
              <label key={f.id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(f.id)}
                  onChange={(e) =>
                    setChosen((c) =>
                      e.target.checked ? [...c, f.id] : c.filter((x) => x !== f.id),
                    )
                  }
                />{' '}
                {f.name}
              </label>
            ))}
          </div>
        ) : null}
        <label>
          <input
            type="radio"
            name="scope"
            checked={scope === 'board'}
            onChange={() => setScope('board')}
          />{' '}
          The whole canvas
        </label>
      </fieldset>
      <fieldset className={styles.fields}>
        <legend>Format</legend>
        {(['pdf', 'png', 'jpg'] as const).map((f) => (
          <label key={f}>
            <input
              type="radio"
              name="format"
              checked={format === f}
              onChange={() => setFormat(f)}
            />{' '}
            {f.toUpperCase()}
          </label>
        ))}
        <label>
          <input
            type="checkbox"
            checked={scale === 2}
            onChange={(e) => setScale(e.target.checked ? 2 : 1)}
          />{' '}
          Extra sharp (twice the pixels)
        </label>
        {inProject ? (
          <label>
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />{' '}
            Save to project
          </label>
        ) : null}
      </fieldset>
      <p className={styles.muted}>
        Made with Tatva AI marks, match labels and credits stay on every page.
      </p>
      {job ? (
        <div role="status" className={styles.exportState}>
          {busy ? (
            <>
              <progress max={100} value={job.progress} aria-label="Export progress" />{' '}
              {STAGE_WORDS[job.stage ?? job.status] ?? 'Working'}
            </>
          ) : job.status === 'ready' && job.download_url ? (
            <a className={styles.primary} href={job.download_url} download>
              Download {job.format.toUpperCase()}
            </a>
          ) : job.status === 'failed' ? (
            <>{ERROR_WORDS[job.error_code ?? ''] ?? 'The export failed. Try again.'}</>
          ) : job.status === 'cancelled' ? (
            <>Export cancelled.</>
          ) : null}
        </div>
      ) : null}
      <p className={styles.muted} role="status">
        {note}
      </p>
      <div className={styles.dialogActions}>
        {busy ? (
          <button
            type="button"
            className={styles.textButton}
            onClick={fire(async () => {
              const r = await cancelExport(job.id);
              if (r.ok) setJob(r.data);
            })}
          >
            Cancel export
          </button>
        ) : null}
        <button type="button" className={styles.textButton} onClick={onClose}>
          Close
        </button>
        <button type="button" className={styles.primary} onClick={() => void go()} disabled={busy}>
          {job?.status === 'failed' ? 'Try again' : 'Export'}
        </button>
      </div>
    </div>
  );
}
