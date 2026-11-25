'use client';

import type { CanvasPerson, CanvasThread } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { webEvent } from '@/lib/web-events';
import {
  createThread,
  deleteComment,
  editComment,
  listPeople,
  markThreadsRead,
  replyThread,
  resolveThread,
} from './canvas-client';
import styles from './canvas.module.css';

/** Runs an async handler from a JSX event attribute without returning its promise. */
const fire =
  <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) =>
  (...a: A): void => {
    void fn(...a);
  };

/**
 * G-15 (09_CANVAS section 10): the comments panel. Threads open first, then resolved; each with its
 * replies, Reply, Resolve or Reopen; the author edits or removes their own comment, the owner removes
 * any. A new thread starts from a pin placed with the C tool (or "Comment" in the menu), anchored to
 * an element or a point. Mentions pick from the people on the canvas, first names only.
 */
export type Anchor =
  { kind: 'element'; element_id: string } | { kind: 'point'; x: number; y: number };

export function CommentsPanel({
  docId,
  threads,
  canComment,
  isOwner,
  pending,
  focus,
  onChanged,
  onClose,
}: {
  docId: string;
  threads: CanvasThread[];
  canComment: boolean;
  isOwner: boolean;
  pending: Anchor | null;
  focus: string | null;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [people, setPeople] = useState<CanvasPerson[]>([]);
  const [draft, setDraft] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [show, setShow] = useState<'open' | 'resolved'>('open');

  useEffect(() => {
    if (!canComment) return;
    void listPeople(docId).then((r) => r.ok && setPeople(r.data.data));
  }, [docId, canComment]);
  useEffect(() => {
    void markThreadsRead(docId);
  }, [docId, threads.length]);

  const after = (ok: boolean, words: string) => {
    setNote(ok ? words : 'That did not go through. Try again.');
    if (ok) onChanged();
  };
  const start = async () => {
    if (!pending || !draft.trim()) return;
    const r = await createThread(docId, {
      anchor: pending,
      body: draft.trim(),
      ...(mentions.length ? { mentions } : {}),
    });
    if (r.ok) {
      webEvent('canvas_comment_added', { kind: 'thread' });
      setDraft('');
      setMentions([]);
    }
    after(r.ok, 'Comment added.');
  };
  const shown = threads.filter((t) => (show === 'open' ? !t.resolved_at : !!t.resolved_at));

  return (
    <aside className={styles.outline} aria-label="Comments" data-testid="comments-panel">
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>Comments</h2>
        <button type="button" className={styles.textButton} onClick={onClose}>
          Close
        </button>
      </div>
      {pending && canComment ? (
        <form
          className={styles.commentForm}
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <label className={styles.muted} htmlFor="new-comment">
            {pending.kind === 'element' ? 'Comment on the selected item' : 'Comment on this spot'}
          </label>
          <textarea
            id="new-comment"
            className={styles.commentInput}
            value={draft}
            maxLength={2000}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
          />
          {people.length ? (
            <fieldset className={styles.mentions}>
              <legend className={styles.muted}>Mention</legend>
              {people.map((p) => (
                <label key={p.user_id} className={styles.mention}>
                  <input
                    type="checkbox"
                    checked={mentions.includes(p.user_id)}
                    onChange={(e) =>
                      setMentions((m) =>
                        e.target.checked ? [...m, p.user_id] : m.filter((x) => x !== p.user_id),
                      )
                    }
                  />
                  {p.name}
                </label>
              ))}
            </fieldset>
          ) : null}
          <button type="submit" className={styles.primary} disabled={!draft.trim()}>
            Post
          </button>
        </form>
      ) : canComment ? (
        <p className={styles.muted}>
          Press C, then click the canvas or an item, to start a comment.
        </p>
      ) : null}
      <div role="tablist" aria-label="Threads" className={styles.tabs}>
        <button
          type="button"
          role="tab"
          aria-selected={show === 'open'}
          className={styles.tab}
          onClick={() => setShow('open')}
        >
          Open ({threads.filter((t) => !t.resolved_at).length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={show === 'resolved'}
          className={styles.tab}
          onClick={() => setShow('resolved')}
        >
          Resolved ({threads.filter((t) => !!t.resolved_at).length})
        </button>
      </div>
      {shown.length === 0 ? (
        <p className={styles.muted}>
          {show === 'open' ? 'No open comments.' : 'Nothing resolved yet.'}
        </p>
      ) : null}
      <ol className={styles.threadList}>
        {shown.map((t, i) => (
          <ThreadItem
            key={t.id}
            thread={t}
            n={i + 1}
            canComment={canComment}
            isOwner={isOwner}
            focused={focus === t.id}
            after={after}
          />
        ))}
      </ol>
      <p className={styles.muted} role="status">
        {note}
      </p>
    </aside>
  );
}

function ThreadItem({
  thread: t,
  n,
  canComment,
  isOwner,
  focused,
  after,
}: {
  thread: CanvasThread;
  n: number;
  canComment: boolean;
  isOwner: boolean;
  focused: boolean;
  after: (ok: boolean, words: string) => void;
}) {
  const [reply, setReply] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  return (
    <li className={styles.thread} data-focused={focused || undefined} data-testid="thread">
      <p className={styles.muted}>
        Pin {n}
        {t.orphaned ? ' · the item was removed' : ''}
        {t.unread ? ' · new' : ''}
      </p>
      <ul className={styles.commentList}>
        {t.comments.map((c) => (
          <li key={c.id}>
            {editing?.id === c.id ? (
              <form
                onSubmit={fire(async (e) => {
                  e.preventDefault();
                  const r = await editComment(c.id, editing.body.trim());
                  setEditing(null);
                  after(r.ok, 'Comment changed.');
                })}
              >
                <textarea
                  className={styles.commentInput}
                  aria-label="Edit comment"
                  value={editing.body}
                  onChange={(e) => setEditing({ id: c.id, body: e.target.value })}
                />
                <button type="submit" className={styles.textButton}>
                  Save
                </button>
              </form>
            ) : (
              <>
                <strong>{c.author_name ?? 'Former member'}</strong>{' '}
                {c.body ?? <em className={styles.muted}>Comment removed</em>}
                {c.mentions.length ? (
                  <span className={styles.muted}>
                    {' '}
                    · for {c.mentions.map((m) => m.name).join(', ')}
                  </span>
                ) : null}
                {c.edited_at && c.body ? <span className={styles.muted}> · edited</span> : null}
                {c.body && c.mine ? (
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() => setEditing({ id: c.id, body: c.body ?? '' })}
                  >
                    Edit
                  </button>
                ) : null}
                {c.body && (c.mine || isOwner) ? (
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={fire(async () =>
                      after((await deleteComment(c.id)).ok, 'Comment removed.'),
                    )}
                  >
                    Remove
                  </button>
                ) : null}
              </>
            )}
          </li>
        ))}
      </ul>
      {canComment ? (
        <div className={styles.threadActions}>
          <form
            onSubmit={fire(async (e) => {
              e.preventDefault();
              if (!reply.trim()) return;
              const r = await replyThread(t.id, reply.trim());
              if (r.ok) {
                webEvent('canvas_comment_added', { kind: 'reply' });
                setReply('');
              }
              after(r.ok, 'Reply added.');
            })}
          >
            <input
              className={styles.commentInput}
              aria-label={`Reply to pin ${n}`}
              value={reply}
              maxLength={2000}
              onChange={(e) => setReply(e.target.value)}
              placeholder="Reply"
            />
          </form>
          <button
            type="button"
            className={styles.textButton}
            onClick={fire(async () =>
              after(
                (await resolveThread(t.id, !t.resolved_at)).ok,
                t.resolved_at ? 'Reopened.' : 'Resolved.',
              ),
            )}
          >
            {t.resolved_at ? 'Reopen' : 'Resolve'}
          </button>
        </div>
      ) : null}
    </li>
  );
}
