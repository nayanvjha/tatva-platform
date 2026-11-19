'use client';

import type { PlanReviewDetail, ReviewOutcome } from '@tatva/contracts';
import { REVIEW_COPY } from '@tatva/design';
import { useCallback, useEffect, useId, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { ReviewComment, PlanReviewSummary } from '@tatva/contracts';
import { Modal } from '../Modal';
import styles from '../studio.module.css';
import { reviewerDetail } from './review-client';
import { ValidationReport } from './ValidationReport';

/**
 * DS-054 item 7 (BF-141): the reviewer's web workspace for one request. The named version only:
 * the check report with the finding cards, a comment box on each finding, and "Submit review",
 * which repeats the version, the scope, the outcome and the confirmation sentence first. An
 * ineligible or other person sees "This request is for verified architects only." (section 14).
 * The server checks every rule; this page only shows what it answers. AI writes nothing here.
 */
const OUTCOME_WORDS: Record<ReviewOutcome, string> = {
  no_concerns: 'No concerns',
  minor_concerns: 'Minor concerns',
  major_concerns: 'Major concerns',
};
export const CONFIRM_SENTENCE =
  'This review is my own professional opinion of the version and the parts named above. [COUNSEL] Draft wording for counsel, not final.';

type Load =
  | { kind: 'loading' }
  | { kind: 'refused'; text: string }
  | { kind: 'ready'; detail: PlanReviewDetail };

export function ReviewerWorkspace({ reviewId }: { reviewId: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [status, setStatus] = useState('');
  const [submitOpen, setSubmitOpen] = useState(false);
  const refresh = useCallback(() => {
    void reviewerDetail(reviewId).then((r) => {
      if (r.ok) setLoad({ kind: 'ready', detail: r.data });
      else
        setLoad({
          kind: 'refused',
          text: r.status === 410 ? 'This review request has expired.' : REVIEW_COPY.notEligible,
        });
    });
  }, [reviewId]);
  useEffect(refresh, [refresh]);

  if (load.kind === 'loading') return <p role="status">Opening the plan</p>;
  if (load.kind === 'refused')
    return (
      <p role="alert" className={styles.notice} data-testid="reviewer-refused">
        {load.text}
      </p>
    );
  const { detail } = load;
  const locked = detail.review.status === 'submitted';
  const notes = new Map<string, string[]>();
  for (const c of detail.comments)
    if (c.finding_key)
      notes.set(c.finding_key, [
        ...(notes.get(c.finding_key) ?? []),
        REVIEW_COPY.reviewerSays('You', c.body),
      ]);

  const send = async (key: string) => {
    const body = drafts[key]?.trim();
    if (!body) return;
    const res = await memberFetch(`/plan-reviews/${reviewId}/comments`, ReviewComment, {
      method: 'POST',
      body: { finding_key: key, body },
    });
    if (res.ok) {
      setDrafts((d) => ({ ...d, [key]: '' }));
      setStatus('Comment saved.');
      refresh();
    } else setStatus('Not sent: try again');
  };

  return (
    <div className={styles.reviewerWorkspace} data-testid="reviewer-workspace">
      <header>
        <h1 className={styles.h3}>
          Review of {detail.plan_title}, version {detail.review.version}
        </h1>
        <p className={styles.muted}>
          Asked by {detail.owner_first_name}. {REVIEW_COPY.whatItIs}
        </p>
        <p role="status">{status}</p>
      </header>
      <ValidationReport report={detail.report} scene={detail.scene} reviewNotes={notes} />
      {locked ? null : (
        <section aria-label="Comments on findings" className={styles.reviewComments}>
          <h2 className={styles.h3}>Your comments</h2>
          <ul>
            {detail.report.sections.flatMap((s) =>
              s.findings.map((f) => (
                <li key={f.key}>
                  <label className={styles.field}>
                    <span>{f.message}</span>
                    <textarea
                      className={styles.input}
                      rows={2}
                      maxLength={1000}
                      value={drafts[f.key] ?? ''}
                      onChange={(e) => setDrafts((d) => ({ ...d, [f.key]: e.target.value }))}
                    />
                  </label>
                  <button type="button" className={styles.btn} onClick={() => void send(f.key)}>
                    Save the comment
                  </button>
                </li>
              )),
            )}
          </ul>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => setSubmitOpen(true)}
            data-testid="review-submit-open"
          >
            Submit review
          </button>
        </section>
      )}
      <SubmitDialog
        open={submitOpen}
        onClose={() => setSubmitOpen(false)}
        detail={detail}
        onDone={() => {
          setSubmitOpen(false);
          setStatus('Review sent.');
          refresh();
        }}
      />
    </div>
  );
}

function SubmitDialog({
  open,
  onClose,
  detail,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  detail: PlanReviewDetail;
  onDone: () => void;
}) {
  const id = useId();
  const [outcome, setOutcome] = useState<ReviewOutcome>('no_concerns');
  const [summary, setSummary] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    const res = await memberFetch(`/plan-reviews/${detail.review.id}/submit`, PlanReviewSummary, {
      method: 'POST',
      body: { outcome, summary: summary.trim(), confirm: true },
    });
    if (res.ok) onDone();
    else
      setError(
        res.code === 'PLAN_REVIEW_NOT_ELIGIBLE' ? REVIEW_COPY.notEligible : 'Not sent: try again',
      );
  };
  return (
    <Modal open={open} onClose={onClose} title="Submit review">
      <p>
        Version {detail.review.version}. Parts: {detail.review.scope.join(', ')}.
      </p>
      <fieldset className={styles.shareChoices}>
        <legend>Outcome</legend>
        {(Object.keys(OUTCOME_WORDS) as ReviewOutcome[]).map((o) => (
          <label key={o} className={styles.shareChoice}>
            <input
              type="radio"
              name={`${id}-outcome`}
              checked={outcome === o}
              onChange={() => setOutcome(o)}
            />{' '}
            {OUTCOME_WORDS[o]}
          </label>
        ))}
      </fieldset>
      <label className={styles.field}>
        <span>Summary</span>
        <textarea
          className={styles.input}
          rows={3}
          maxLength={2000}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
        />
      </label>
      <label className={styles.shareChoice}>
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />{' '}
        {CONFIRM_SENTENCE}
      </label>
      {error ? (
        <p role="alert" className={styles.notice}>
          {error}
        </p>
      ) : null}
      <button
        type="button"
        className={`${styles.btn} ${styles.btnPrimary}`}
        disabled={!confirm || !summary.trim()}
        onClick={() => void submit()}
      >
        Submit review
      </button>
    </Modal>
  );
}
