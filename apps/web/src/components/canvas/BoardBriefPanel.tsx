'use client';

import { BOARD_BRIEF_KIND_LABELS, type BoardBrief, type BoardBriefField } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { interpretBoard, listBoardBriefs, patchBoardBrief } from './canvas-client';
import styles from './canvas.module.css';

/** Runs an async handler from a JSX event attribute without returning its promise. */
const fire =
  <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) =>
  (...a: A): void => {
    void fn(...a);
  };

export const BRIEF_WORDS = {
  title: 'Board brief',
  make: 'Make a brief',
  reading: 'Reading your board',
  draft: 'Tatva AI draft. Keep, edit or remove each line, then approve it.',
  approved: 'Approved. This brief is read only; make a new one to change it.',
  used: 'Added to your requirement list, marked From your board.',
  off: 'Not set up yet',
  failed: 'The brief could not be made. Try again.',
  stale: 'Someone changed this brief. It has been reloaded.',
  notInProject: 'Move this canvas into a project to make a brief.',
  wordsOnly: (n: number) =>
    `${n} picture${n === 1 ? '' : 's'} went as words only, because ${n === 1 ? 'its' : 'their'} rights do not allow Tatva AI use.`,
  none: 'No brief yet.',
} as const;

type Phase = 'idle' | 'reading' | 'off' | 'failed' | 'not_in_project';

/**
 * Scenario 2 W2.02: Make a brief from this canvas. Tatva AI reads the visible board once; each line
 * cites the items it came from (a source chip selects them on the canvas). The person keeps, edits
 * or removes lines, approves, then uses the brief: the kept lines become Open requirement rows.
 * A viewer reads approved briefs only.
 */
export function BoardBriefPanel({
  docId,
  canEdit,
  names,
  onHighlight,
  onClose,
}: {
  docId: string;
  canEdit: boolean;
  /** A short name for each board item, for the source chips. */
  names: ReadonlyMap<string, string>;
  onHighlight: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [brief, setBrief] = useState<BoardBrief | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');

  useEffect(() => {
    let live = true;
    void listBoardBriefs(docId).then((r) => {
      if (!live) return;
      setBrief(r.ok ? (r.data.items[0] ?? null) : null);
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [docId]);

  const make = async () => {
    setPhase('reading');
    setNote('');
    const r = await interpretBoard(docId);
    if (r.ok) {
      setBrief(r.data.brief);
      setPhase('idle');
      return;
    }
    setPhase(
      r.code === 'AI_DISABLED' && r.details.reason !== 'provider_unavailable'
        ? 'off'
        : r.code === 'CANVAS_NOT_IN_PROJECT'
          ? 'not_in_project'
          : 'failed',
    );
  };

  const change = async (body: {
    fields?: { id: string; text?: string; kept?: boolean }[];
    approve?: true;
    use?: true;
  }) => {
    if (!brief) return;
    const r = await patchBoardBrief(docId, brief.run_id, { ...body, version: brief.version });
    if (r.ok) {
      setBrief(r.data);
      setNote(body.use ? BRIEF_WORDS.used : '');
      return;
    }
    if (r.code === 'INVALID_STATE' || r.code === 'BRIEF_APPROVED') {
      const again = await listBoardBriefs(docId);
      if (again.ok) setBrief(again.data.items.find((b) => b.run_id === brief.run_id) ?? null);
      setNote(BRIEF_WORDS.stale);
      return;
    }
    setNote(BRIEF_WORDS.failed);
  };

  const approved = brief?.state === 'approved';
  const editable = canEdit && !!brief && !approved;
  const line = (f: BoardBriefField) => (
    <li key={f.id} className={styles.thread} data-kept={f.kept ? 'true' : 'false'}>
      <p className={styles.muted}>{BOARD_BRIEF_KIND_LABELS[f.kind]}</p>
      {editing === f.id ? (
        <form
          className={styles.commentForm}
          onSubmit={(e) => {
            e.preventDefault();
            setEditing(null);
            void change({ fields: [{ id: f.id, text }] });
          }}
        >
          <label className="visually-hidden" htmlFor={`brief-${f.id}`}>
            Edit {BOARD_BRIEF_KIND_LABELS[f.kind]}
          </label>
          <input
            id={`brief-${f.id}`}
            className={styles.commentInput}
            value={text}
            maxLength={200}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className={styles.primary}>
            Save
          </button>
        </form>
      ) : (
        <p style={f.kept ? undefined : { textDecoration: 'line-through' }}>
          {f.hex ? (
            <span
              aria-hidden="true"
              style={{
                display: 'inline-block',
                width: 12,
                height: 12,
                marginRight: 'var(--tv-space-4)',
                background: f.hex,
                border: '1px solid currentColor',
              }}
            />
          ) : null}
          {f.text}
        </p>
      )}
      <div>
        {f.source_ids.map((id) => (
          <button
            key={id}
            type="button"
            className={styles.textButton}
            onClick={() => onHighlight(f.source_ids)}
            aria-label={`Show the item it came from: ${names.get(id) ?? 'removed item'}`}
            data-testid="brief-source"
          >
            {names.get(id) ?? 'Removed item'}
          </button>
        ))}
      </div>
      {editable ? (
        <div>
          <button
            type="button"
            className={styles.textButton}
            onClick={fire(() => change({ fields: [{ id: f.id, kept: !f.kept }] }))}
          >
            {f.kept ? 'Remove' : 'Keep'}
          </button>
          <button
            type="button"
            className={styles.textButton}
            onClick={() => {
              setEditing(f.id);
              setText(f.text);
            }}
          >
            Edit
          </button>
        </div>
      ) : null}
    </li>
  );

  return (
    <aside className={styles.outline} aria-label={BRIEF_WORDS.title} data-testid="brief-panel">
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>{BRIEF_WORDS.title}</h2>
        <button type="button" className={styles.textButton} onClick={onClose}>
          Close
        </button>
      </div>
      {canEdit && (!brief || approved) ? (
        <button
          type="button"
          className={styles.primary}
          onClick={fire(make)}
          disabled={phase === 'reading'}
          data-testid="brief-make"
        >
          {BRIEF_WORDS.make}
        </button>
      ) : null}
      <p className={styles.muted} aria-live="polite">
        {phase === 'reading'
          ? BRIEF_WORDS.reading
          : phase === 'off'
            ? BRIEF_WORDS.off
            : phase === 'failed'
              ? BRIEF_WORDS.failed
              : phase === 'not_in_project'
                ? BRIEF_WORDS.notInProject
                : note}
      </p>
      {loaded && !brief && phase === 'idle' ? (
        <p className={styles.muted}>{BRIEF_WORDS.none}</p>
      ) : null}
      {brief ? (
        <>
          <p className={styles.muted}>{approved ? BRIEF_WORDS.approved : BRIEF_WORDS.draft}</p>
          {brief.words_only_ids.length > 0 ? (
            <p className={styles.muted}>{BRIEF_WORDS.wordsOnly(brief.words_only_ids.length)}</p>
          ) : null}
          <ol className={styles.threadList}>{brief.fields.map(line)}</ol>
          {editable ? (
            <button
              type="button"
              className={styles.primary}
              onClick={fire(() => change({ approve: true }))}
              disabled={!brief.fields.some((f) => f.kept)}
              data-testid="brief-approve"
            >
              Approve this brief
            </button>
          ) : null}
          {canEdit && approved && !brief.used ? (
            <button
              type="button"
              className={styles.primary}
              onClick={fire(() => change({ use: true }))}
              data-testid="brief-use"
            >
              Use this brief
            </button>
          ) : null}
          {brief.used ? <p className={styles.muted}>{BRIEF_WORDS.used}</p> : null}
        </>
      ) : null}
    </aside>
  );
}
