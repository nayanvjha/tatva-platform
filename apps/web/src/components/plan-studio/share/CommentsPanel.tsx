'use client';

import {
  PlanThread,
  PlanThreadList,
  type PlanCommentAnchor,
  type PlanThread as Thread,
} from '@tatva/contracts';
import { useCallback, useEffect, useId, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from '../studio.module.css';

/** BF-140 section 7 items 7 and 8 with DS-060: the comment words. */
export const COMMENT_COPY = {
  menu: 'Comments',
  menu_count: (n: number) => `Comments (${n} new)`,
  title: 'Comments',
  box: 'Comment for people on this plan',
  on_room: (name: string) => `Comment on ${name}`,
  whole_plan: 'Comment on the whole plan',
  tap_room: 'Tap a room to comment on it',
  post: 'Post comment',
  posting: 'Posting',
  reply: 'Reply',
  resolve: 'Resolve',
  reopen: 'Reopen',
  remove: 'Delete',
  removed: 'Comment removed',
  hidden: 'Hidden after reports',
  report: 'Report',
  reported: 'Thanks. Our team will review it.',
  show_resolved: 'Show resolved',
  hide_resolved: 'Hide resolved',
  empty: 'No comments yet.',
  loading: 'Loading comments',
  failed: 'The comments could not be loaded. Try again.',
  not_sent: 'Not sent: try again',
  blocked_text: 'Remove phone numbers and links, then post again.',
  orphan: (n: number) => `On a part that was removed in version ${n}`,
  on_plan: 'On the whole plan',
  on_point: 'On a point on the plan',
  show: 'Show on plan',
  edited: 'edited',
  viewer: 'Comments are for people this plan is shared with as editor or commenter.',
  try_again: 'Try again',
} as const;

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * The comment text box is its own control, never the conversation with Tatva (section 7 item 7):
 * the text goes to `POST /plans/:id/threads` only. Nothing here imports the conversation store,
 * the rule-based reader or the AI gateway (a unit test checks).
 */
export async function postComment(
  planId: string,
  anchor: PlanCommentAnchor,
  body: string,
  threadId?: string,
) {
  return threadId
    ? memberFetch(`/plans/${planId}/threads/${threadId}/comments`, PlanThread, {
        method: 'POST',
        body: { body },
      })
    : memberFetch(`/plans/${planId}/threads`, PlanThread, {
        method: 'POST',
        body: { anchor, body },
      });
}

/** The unread count for the "Comments" menu item; null when comments are not open to this person. */
export function useCommentCount(planId: string | null, tick = 0): number | null {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    if (!planId) return;
    let live = true;
    void memberFetch(`/plans/${planId}/threads?status=open`, PlanThreadList).then((r) => {
      if (live) setN(r.ok ? r.data.unread_count : null);
    });
    return () => {
      live = false;
    };
  }, [planId, tick]);
  return planId ? n : null;
}

/**
 * DS-060 comments for an account plan, Simple first (section 7 item 8): "Tap a room to comment on
 * it" or "Comment on the whole plan". On a phone it sits in a full-height sheet (the Modal's phone
 * style; BF-062's conversation sheet stays the conversation's). Resolved threads are hidden until
 * "Show resolved". Unsent text stays in the box after a network error.
 */
export function CommentsPanel({
  planId,
  selectedRoom,
  onShowOnPlan,
  onRead,
}: {
  planId: string;
  /** The room selected on the plan, if any: the new comment goes on it. */
  selectedRoom: { id: string; name: string; level_id?: string } | null;
  onShowOnPlan?: (elementId: string) => void;
  /** Called after the panel marks comments read (the menu count refreshes). */
  onRead?: () => void;
}) {
  const boxId = useId();
  const [list, setList] = useState<PlanThreadList | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'not_allowed'>('loading');
  const [resolved, setResolved] = useState(false);
  const [text, setText] = useState('');
  const [onRoom, setOnRoom] = useState(Boolean(selectedRoom));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');

  const load = useCallback(async () => {
    const r = await memberFetch(`/plans/${planId}/threads`, PlanThreadList);
    if (r.ok) {
      setList(r.data);
      setState('ready');
      await memberFetch(`/plans/${planId}/threads/read`, null, {
        method: 'POST',
        body: { at: new Date().toISOString() },
      });
      onRead?.();
    } else setState(r.status === 404 ? 'not_allowed' : 'failed');
  }, [planId, onRead]);
  useEffect(() => {
    // After the first paint (the load sets state once its answer is in).
    void Promise.resolve().then(load);
  }, [load]);

  const anchor: PlanCommentAnchor =
    onRoom && selectedRoom
      ? {
          kind: 'element',
          element_kind: 'room',
          element_id: selectedRoom.id,
          ...(selectedRoom.level_id ? { level_id: selectedRoom.level_id } : {}),
        }
      : { kind: 'plan' };

  const post = async (threadId?: string) => {
    const body = (threadId ? replyText : text).trim();
    if (!body) return;
    setBusy(true);
    setError(null);
    const r = await postComment(planId, anchor, body, threadId);
    setBusy(false);
    if (!r.ok) {
      const msg = r.code === 'BLOCKED_TEXT' ? COMMENT_COPY.blocked_text : COMMENT_COPY.not_sent;
      setError(msg);
      setSaid(msg);
      return;
    }
    if (threadId) {
      setReplyText('');
      setReplyTo(null);
    } else setText('');
    setSaid(COMMENT_COPY.post);
    await load();
  };

  const act = async (path: string, method = 'POST') => {
    const r = await memberFetch(`/plans/${planId}${path}`, null, { method });
    if (r.ok) await load();
  };

  const report = async (commentId: string) => {
    const r = await memberFetch('/reports', null, {
      method: 'POST',
      body: { target_type: 'plan_comment', target_id: commentId, reason: 'inappropriate' },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    if (r.ok) setSaid(COMMENT_COPY.reported);
  };

  if (state === 'not_allowed') return <p className={styles.muted}>{COMMENT_COPY.viewer}</p>;
  const items = (list?.items ?? []).filter((t) => resolved || !t.resolved);
  const where = (t: Thread) =>
    t.orphaned_in_version
      ? COMMENT_COPY.orphan(t.orphaned_in_version)
      : t.anchor.kind === 'plan'
        ? COMMENT_COPY.on_plan
        : t.anchor.kind === 'point'
          ? COMMENT_COPY.on_point
          : null;

  return (
    <div className={styles.commentsPanel} data-testid="comments-panel">
      <div className={styles.commentNew}>
        <p className={styles.muted}>
          {selectedRoom ? COMMENT_COPY.on_room(selectedRoom.name) : COMMENT_COPY.tap_room}
        </p>
        {selectedRoom ? (
          <div className={styles.shareChoices} role="radiogroup" aria-label={COMMENT_COPY.box}>
            <label className={styles.shareChoice}>
              <input type="radio" checked={onRoom} onChange={() => setOnRoom(true)} />{' '}
              {COMMENT_COPY.on_room(selectedRoom.name)}
            </label>
            <label className={styles.shareChoice}>
              <input type="radio" checked={!onRoom} onChange={() => setOnRoom(false)} />{' '}
              {COMMENT_COPY.whole_plan}
            </label>
          </div>
        ) : null}
        <label className={styles.field} htmlFor={boxId}>
          <span>{COMMENT_COPY.box}</span>
          <textarea
            id={boxId}
            className={styles.input}
            rows={3}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            data-testid="comment-box"
          />
        </label>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={busy || !text.trim()}
          onClick={() => void post()}
        >
          {busy
            ? COMMENT_COPY.posting
            : selectedRoom && onRoom
              ? COMMENT_COPY.post
              : COMMENT_COPY.whole_plan}
        </button>
        {error ? (
          <p className={styles.notice} role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {state === 'loading' ? <p className={styles.muted}>{COMMENT_COPY.loading}</p> : null}
      {state === 'failed' ? (
        <p className={styles.notice} role="alert">
          {COMMENT_COPY.failed}{' '}
          <button type="button" className={styles.linkBtn} onClick={() => void load()}>
            {COMMENT_COPY.try_again}
          </button>
        </p>
      ) : null}
      {state === 'ready' && items.length === 0 ? (
        <p className={styles.muted}>{COMMENT_COPY.empty}</p>
      ) : null}
      <button type="button" className={styles.linkBtn} onClick={() => setResolved((r) => !r)}>
        {resolved ? COMMENT_COPY.hide_resolved : COMMENT_COPY.show_resolved}
      </button>
      <ul className={styles.threadList} aria-label={COMMENT_COPY.title}>
        {items.map((t) => (
          <li key={t.id} className={styles.thread} data-testid="comment-thread">
            <p className={styles.muted}>
              {t.unread ? <span className={styles.unreadDot} aria-label="New" role="img" /> : null}
              {where(t)}
              {t.anchor.kind === 'element' && !t.orphaned_in_version && onShowOnPlan ? (
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={() => t.anchor.kind === 'element' && onShowOnPlan(t.anchor.element_id)}
                >
                  {COMMENT_COPY.show}
                </button>
              ) : null}
            </p>
            <ul className={styles.commentList}>
              {t.comments.map((c) => (
                <li key={c.id} className={styles.comment}>
                  <span className={styles.commentAuthor}>
                    {c.author.first_name ?? 'Former member'}
                  </span>{' '}
                  <span className={styles.muted}>
                    {when(c.created_at)}
                    {c.edited_at ? ` (${COMMENT_COPY.edited})` : ''}
                  </span>
                  <p className={styles.commentBody}>
                    {c.state === 'removed'
                      ? COMMENT_COPY.removed
                      : c.state === 'hidden'
                        ? COMMENT_COPY.hidden
                        : c.body}
                  </p>
                  {c.can_delete ? (
                    <button
                      type="button"
                      className={styles.linkBtn}
                      onClick={() => void act(`/comments/${c.id}`, 'DELETE')}
                    >
                      {COMMENT_COPY.remove}
                    </button>
                  ) : null}
                  {c.can_report ? (
                    <button
                      type="button"
                      className={styles.linkBtn}
                      onClick={() => void report(c.id)}
                    >
                      {COMMENT_COPY.report}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className={styles.shareRow}>
              <button type="button" className={styles.btn} onClick={() => setReplyTo(t.id)}>
                {COMMENT_COPY.reply}
              </button>
              <button
                type="button"
                className={styles.btn}
                onClick={() => void act(`/threads/${t.id}/${t.resolved ? 'reopen' : 'resolve'}`)}
              >
                {t.resolved ? COMMENT_COPY.reopen : COMMENT_COPY.resolve}
              </button>
            </div>
            {replyTo === t.id ? (
              <div className={styles.shareRow}>
                <textarea
                  className={styles.input}
                  rows={2}
                  maxLength={2000}
                  aria-label={COMMENT_COPY.reply}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                />
                <button
                  type="button"
                  className={styles.btn}
                  disabled={busy || !replyText.trim()}
                  onClick={() => void post(t.id)}
                >
                  {COMMENT_COPY.reply}
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <p className={styles.srOnly} role="status" aria-live="polite">
        {said}
      </p>
    </div>
  );
}
