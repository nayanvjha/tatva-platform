'use client';

import {
  EXECUTION_APPROVAL_BUTTON,
  ExecutionApprovalState,
  type ExecutionApprovalState as ApprovalState,
} from '@tatva/contracts';
import { REVIEW_COPY, reviewDate } from '@tatva/design';
import { useCallback, useEffect, useId, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from '../studio.module.css';

/**
 * BF-141 item 8 (DS-055 item 11, SD-11 option B): approval for execution is a separate full screen,
 * never a one-tap action from Simple mode. It shows the version, both people and the fixed wording
 * (a draft for counsel, marked `[COUNSEL]`), needs a deliberate tick, and has one button, "I
 * approve this version for execution". Each person acts from their own session; the server records
 * both. While `features.plan_execution_approval` is off it says so and offers nothing to press.
 */
export type ApprovalParty =
  { kind: 'owner'; planId: string } | { kind: 'reviewer'; reviewId: string };

const base = (p: ApprovalParty) =>
  p.kind === 'owner'
    ? `/plans/${p.planId}/execution-approval`
    : `/plan-reviews/${p.reviewId}/execution-approval`;

export function ApprovalScreen({ party }: { party: ApprovalParty }) {
  const id = useId();
  const [state, setState] = useState<ApprovalState | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(false);
  const [said, setSaid] = useState('');
  const load = useCallback(() => {
    void memberFetch(base(party), ExecutionApprovalState, {}).then((r) => {
      if (r.ok) setState(r.data);
      else setFailed(true);
    });
  }, [party]);
  useEffect(load, [load]);

  if (failed)
    return (
      <p role="alert" className={styles.notice}>
        This approval could not be opened.
      </p>
    );
  if (!state) return <p role="status">Opening the approval</p>;
  const mine = party.kind === 'owner' ? state.owner : state.reviewer;
  const act = async (what: 'approve' | 'withdraw') => {
    const res = await memberFetch(`${base(party)}/${what}`, ExecutionApprovalState, {
      method: 'POST',
      body:
        what === 'approve' ? { version: state.version, confirm: true } : { version: state.version },
    });
    if (res.ok) {
      setState(res.data);
      setSaid(
        what === 'withdraw'
          ? 'You withdrew your approval. Nothing is approved for this version until you both approve.'
          : res.data.completed_at
            ? 'Both of you approved this version.'
            : 'Your approval is recorded. The other person still needs to approve.',
      );
    } else setSaid('This could not be sent. Try again.');
  };
  const line = (who: string, p: ApprovalState['owner'] | null) =>
    p
      ? `${who}: ${p.approved_at ? `approved on ${reviewDate(p.approved_at)}` : 'waiting'}`
      : `${who}: not known yet`;

  return (
    <article
      className={styles.approvalScreen}
      data-testid="approval-screen"
      aria-labelledby={`${id}-h`}
    >
      <h1 id={`${id}-h`} className={styles.h3}>
        Approve version {state.version} for execution
      </h1>
      <p className={styles.muted}>{REVIEW_COPY.whatItIs}</p>
      <ul>
        <li>{line('Homeowner', state.owner)}</li>
        <li>
          {line(state.reviewer ? `Reviewer, ${state.reviewer.name}` : 'Reviewer', state.reviewer)}
        </li>
      </ul>
      <blockquote className={styles.approvalWording} data-testid="approval-wording">
        {state.wording}
      </blockquote>
      {!state.enabled ? (
        <p role="status">{REVIEW_COPY.approvalOff}</p>
      ) : !state.ready ? (
        <p role="status">Approval opens once every wall of this version is measured on site.</p>
      ) : state.completed_at ? (
        <p role="status">
          Both of you approved this version. It is locked; a new version needs a new approval.
        </p>
      ) : mine?.approved_at ? (
        <button type="button" className={styles.btn} onClick={() => void act('withdraw')}>
          Withdraw my approval
        </button>
      ) : (
        <>
          <label className={styles.shareChoice}>
            <input type="checkbox" checked={tick} onChange={(e) => setTick(e.target.checked)} /> I
            have read the wording above and I approve this exact version.
          </label>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={!tick}
            onClick={() => void act('approve')}
            data-testid="approval-approve"
          >
            {EXECUTION_APPROVAL_BUTTON}
          </button>
        </>
      )}
      <p role="status">{said}</p>
    </article>
  );
}
