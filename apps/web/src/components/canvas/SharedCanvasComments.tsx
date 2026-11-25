'use client';

import { CanvasThread } from '@tatva/contracts';
import { useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from '@/components/sharing/design-share.module.css';

/** Runs an async handler from a JSX event attribute without returning its promise. */
const fire =
  <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) =>
  (...a: A): void => {
    void fn(...a);
  };

/**
 * G-15: the threads on a comment link. A signed-in member may add a general comment or reply; a
 * visitor who is not signed in reads only (the API answers 401 and the page says to sign in).
 */
export function SharedCanvasComments({
  token,
  threads: first,
}: {
  token: string;
  threads: CanvasThread[];
}) {
  const [threads, setThreads] = useState(first);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const base = `/shared/canvas/${encodeURIComponent(token)}`;
  const done = (r: { ok: boolean; status: number; data?: CanvasThread }) => {
    if (r.ok && r.data) {
      const t = r.data;
      setThreads((all) => [t, ...all.filter((x) => x.id !== t.id)]);
      setDraft('');
      setNote('Comment added.');
    } else
      setNote(
        r.status === 401 ? 'Sign in to Tatva to comment.' : 'That did not go through. Try again.',
      );
  };
  return (
    <section aria-labelledby="canvas-comments">
      <h2 id="canvas-comments" className="t-title-3">
        Comments
      </h2>
      <form
        onSubmit={fire(async (e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          done(
            await memberFetch(`${base}/threads`, CanvasThread, {
              method: 'POST',
              body: { anchor: { kind: 'point', x: 0, y: 0 }, body: draft.trim() },
            }),
          );
        })}
      >
        <label htmlFor="shared-comment" className={styles.meta}>
          Add a comment
        </label>
        <textarea
          id="shared-comment"
          value={draft}
          maxLength={2000}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" disabled={!draft.trim()}>
          Post
        </button>
      </form>
      <p role="status" className={styles.meta}>
        {note}
      </p>
      {threads.length === 0 ? <p className={styles.meta}>No comments yet.</p> : null}
      <ol>
        {threads.map((t) => (
          <li key={t.id}>
            {t.resolved_at ? <p className={styles.meta}>Resolved</p> : null}
            <ul>
              {t.comments.map((c) => (
                <li key={c.id}>
                  <strong>{c.author_name ?? 'Former member'}</strong>{' '}
                  {c.body ?? <em>Comment removed</em>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}
