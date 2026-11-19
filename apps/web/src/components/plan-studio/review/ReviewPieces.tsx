'use client';

import type { PlanReviewSummary, ReviewCandidate, ReviewScope } from '@tatva/contracts';
import { REVIEW_COPY, reviewDate, simpleReviewLine, simpleReviewState } from '@tatva/design';
import { type ReactNode, useCallback, useEffect, useId, useState } from 'react';
import { z } from 'zod';
import { memberFetch } from '@/lib/member-api';
import { Modal } from '../Modal';
import styles from '../studio.module.css';
import {
  askForReview,
  DEFAULT_SCOPE,
  reviewCandidates,
  reviewForOwner,
  reviewList,
  SCOPE_WORDS,
  withdrawReview,
} from './review-client';

/**
 * BF-141 section 7 items 1 to 6: professional review in beginner words. Simple mode shows one line
 * ("Professional review" and its value), never the status ladder. Every state change is announced
 * in a live region. All of it sits behind `PLAN_STUDIO_SIMPLE` and the server's own switch
 * (`features.plan_review`, off until counsel reads the wording).
 */

export interface ReviewState {
  reviews: readonly PlanReviewSummary[];
  /** The account plan's current version (null until read). */
  currentVersion: number | null;
  /** "{name} says: ..." per finding key, from the review that counts now (item 6). */
  notes: ReadonlyMap<string, string[]>;
  refresh: () => void;
}

/** The owner's reviews of an account plan, and the comments of the one that counts. */
export function useReviews(accountPlanId: string | null, tick = 0): ReviewState {
  const [reviews, setReviews] = useState<readonly PlanReviewSummary[]>([]);
  const [notes, setNotes] = useState<ReadonlyMap<string, string[]>>(new Map());
  const [currentVersion, setCurrentVersion] = useState<number | null>(null);
  const [n, setN] = useState(0);
  const refresh = useCallback(() => setN((x) => x + 1), []);
  useEffect(() => {
    if (!accountPlanId) return;
    let live = true;
    void (async () => {
      const head = await memberFetch(
        `/plans/${accountPlanId}`,
        z.object({ current_version: z.number().int() }),
        {},
      );
      if (live && head.ok) setCurrentVersion(head.data.current_version);
      const list = await reviewList(accountPlanId);
      if (!live || !list.ok) return;
      setReviews(list.data.items);
      const counting = list.data.items.find((r) => r.status === 'submitted' && r.counts_now);
      if (!counting) return setNotes(new Map());
      const detail = await reviewForOwner(accountPlanId, counting.id);
      if (!live || !detail.ok) return;
      const map = new Map<string, string[]>();
      for (const c of detail.data.comments)
        if (c.finding_key)
          map.set(c.finding_key, [
            ...(map.get(c.finding_key) ?? []),
            REVIEW_COPY.reviewerSays(counting.reviewer_name, c.body),
          ]);
      setNotes(map);
    })();
    return () => {
      live = false;
    };
  }, [accountPlanId, tick, n]);
  return { reviews, currentVersion, notes, refresh };
}

/**
 * Item 1: the one Simple line, with the "what a review is" sentence (item 2, D-BF-1410), the
 * registration line only when Tatva checked it (item 3), and, when the review lapsed, why in one
 * line and "Ask for a new review" (section 8).
 */
export function ReviewLine({
  reviews,
  currentVersion,
  onAsk,
}: {
  reviews: readonly PlanReviewSummary[];
  currentVersion: number;
  onAsk?: () => void;
}) {
  const state = simpleReviewState(reviews, currentVersion);
  const counting = reviews.find((r) => r.status === 'submitted' && r.counts_now);
  return (
    <section className={styles.reviewLine} aria-label={REVIEW_COPY.label} data-testid="review-line">
      <p>
        <strong>{REVIEW_COPY.label}:</strong>{' '}
        <span role="status" data-testid="review-line-value">
          {simpleReviewLine(state)}
        </span>
      </p>
      {counting?.registration ? (
        <p className={styles.muted}>
          {REVIEW_COPY.registration(reviewDate(counting.registration.checked_at))}
        </p>
      ) : null}
      {state.kind === 'lapsed' ? <p className={styles.muted}>{REVIEW_COPY.lapsedWhy}</p> : null}
      <p className={styles.muted}>{REVIEW_COPY.whatItIs}</p>
      {onAsk && (state.kind === 'not_asked' || state.kind === 'lapsed') ? (
        <button type="button" className={styles.btn} onClick={onAsk}>
          {state.kind === 'lapsed' ? REVIEW_COPY.askAgain : REVIEW_COPY.ask}
        </button>
      ) : null}
    </section>
  );
}

type AskStatus =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'sent'; first: string }
  | { kind: 'error'; text: string };

/**
 * Item 4: "Ask an architect to review". Needs an account plan and a verified architect already in
 * a conversation or on the plan; otherwise it explains what to do first. A change not yet in the
 * account asks "Save this version first" with a Save button (section 14).
 */
export function AskReviewDialog({
  open,
  onClose,
  accountPlanId,
  currentVersion,
  unsaved,
  onSaveNow,
  onSaveToAccount,
  onSent,
}: {
  open: boolean;
  onClose: () => void;
  accountPlanId: string | null;
  currentVersion: number | null;
  unsaved: boolean;
  onSaveNow: () => void;
  onSaveToAccount: () => void;
  onSent: () => void;
}) {
  const id = useId();
  const [candidates, setCandidates] = useState<readonly ReviewCandidate[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [pick, setPick] = useState<string | null>(null);
  const [scope, setScope] = useState<ReviewScope[]>(DEFAULT_SCOPE);
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<AskStatus>({ kind: 'idle' });
  useEffect(() => {
    if (!open || !accountPlanId) return;
    let live = true;
    void reviewCandidates(accountPlanId).then((r) => {
      if (!live) return;
      if (!r.ok) return setStatus({ kind: 'error', text: REVIEW_COPY.sendFailed });
      setEnabled(r.data.enabled);
      setCandidates(r.data.items);
      setPick(r.data.items[0]?.professional_id ?? null);
    });
    return () => {
      live = false;
    };
  }, [open, accountPlanId]);

  const send = async () => {
    if (!accountPlanId || !pick || !currentVersion) return;
    setStatus({ kind: 'sending' });
    const res = await askForReview(accountPlanId, {
      professional_id: pick,
      version: currentVersion,
      scope,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    if (res.ok) {
      setStatus({ kind: 'sent', first: res.data.reviewer_first_name });
      onSent();
    } else
      setStatus({
        kind: 'error',
        text:
          res.code === 'PLAN_REVIEW_NOT_ELIGIBLE'
            ? REVIEW_COPY.notEligible
            : res.status === 404
              ? REVIEW_COPY.switchedOff
              : REVIEW_COPY.sendFailed,
      });
  };

  let body: ReactNode;
  if (!accountPlanId)
    body = (
      <>
        <p>{REVIEW_COPY.askNeedsAccount}</p>
        <button type="button" className={styles.btn} onClick={onSaveToAccount}>
          Save to my account
        </button>
      </>
    );
  else if (unsaved)
    body = (
      <>
        <p>{REVIEW_COPY.saveFirst}</p>
        <button type="button" className={styles.btn} onClick={onSaveNow}>
          Save
        </button>
      </>
    );
  else if (!enabled) body = <p>{REVIEW_COPY.switchedOff}</p>;
  else if (candidates && candidates.length === 0) body = <p>{REVIEW_COPY.askNeedsPerson}</p>;
  else if (candidates)
    body = (
      <>
        <fieldset className={styles.shareChoices}>
          <legend>Choose the architect</legend>
          {candidates.map((c) => (
            <label key={c.professional_id} className={styles.shareChoice}>
              <input
                type="radio"
                name={`${id}-pro`}
                checked={pick === c.professional_id}
                onChange={() => setPick(c.professional_id)}
              />{' '}
              {c.name}
              {c.registration_checked_at ? (
                <span className={styles.muted}>
                  {' '}
                  {REVIEW_COPY.registration(reviewDate(c.registration_checked_at))}
                </span>
              ) : null}
            </label>
          ))}
        </fieldset>
        <fieldset className={styles.shareChoices}>
          <legend>What to look at</legend>
          {(Object.keys(SCOPE_WORDS) as ReviewScope[]).map((s) => (
            <label key={s} className={styles.shareChoice}>
              <input
                type="checkbox"
                checked={scope.includes(s)}
                onChange={(e) =>
                  setScope((cur) => (e.target.checked ? [...cur, s] : cur.filter((x) => x !== s)))
                }
              />{' '}
              {SCOPE_WORDS[s]}
            </label>
          ))}
        </fieldset>
        <label className={styles.field} htmlFor={`${id}-note`}>
          <span>A note for the architect (optional)</span>
          <textarea
            id={`${id}-note`}
            className={styles.input}
            maxLength={500}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <div className={styles.shareRow}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={!pick || scope.length === 0 || status.kind === 'sending'}
            onClick={() => void send()}
            data-testid="review-send"
          >
            {status.kind === 'sending' ? REVIEW_COPY.sending : 'Send the request'}
          </button>
        </div>
      </>
    );
  else body = <p className={styles.muted}>{REVIEW_COPY.sending}</p>;

  return (
    <Modal
      open={open}
      onClose={() => {
        setStatus({ kind: 'idle' });
        onClose();
      }}
      title={REVIEW_COPY.ask}
      sheet
    >
      <div className={styles.reviewDialog} data-testid="review-dialog">
        <p className={styles.muted}>{REVIEW_COPY.whatItIs}</p>
        {body}
        <p
          role={status.kind === 'error' ? 'alert' : 'status'}
          className={status.kind === 'error' ? styles.notice : styles.muted}
        >
          {status.kind === 'sent'
            ? REVIEW_COPY.sent(status.first)
            : status.kind === 'error'
              ? status.text
              : ''}
        </p>
      </div>
    </Modal>
  );
}

/** The owner's open requests with "Withdraw the request" (section 14: says what happens). */
export function OpenRequests({
  planId,
  reviews,
  onChanged,
}: {
  planId: string;
  reviews: readonly PlanReviewSummary[];
  onChanged: () => void;
}) {
  const open = reviews.filter((r) => r.status === 'requested' || r.status === 'accepted');
  if (!open.length) return null;
  return (
    <ul className={styles.shareList} aria-label="Open review requests">
      {open.map((r) => (
        <li key={r.id} className={styles.shareRow}>
          <span>{REVIEW_COPY.waiting(r.reviewer_first_name)}</span>
          <button
            type="button"
            className={styles.btn}
            title={REVIEW_COPY.withdrawSays}
            onClick={() => void withdrawReview(planId, r.id).then(onChanged)}
          >
            {REVIEW_COPY.withdraw}
          </button>
          <span className={styles.muted}>{REVIEW_COPY.withdrawSays}</span>
        </li>
      ))}
    </ul>
  );
}
