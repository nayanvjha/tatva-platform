'use client';

import {
  EstimateStaleness,
  IssueList,
  MilestoneList,
  Project,
  type Milestone,
  type ProjectIssue,
} from '@tatva/contracts';
import { MILESTONE_CONFIRM_WORDING_VERSION, milestoneConfirmWording } from '@tatva/core';
import { buttonClass } from '@tatva/ui-web';
import { ApprovalSheet } from '@tatva/ui-web/kit/ApprovalSheet';
import { Dialog } from '@tatva/ui-web/ui/Dialog';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  JOB_COPY as C,
  firstName,
  openDecisions,
  REOPEN_REASON_MIN,
  type Decision,
} from '@/lib/job-decisions';
import { ESTIMATE_COPY } from '@/lib/job-estimate';
import { memberFetch } from '@/lib/member-api';
import { signInFor } from '@/lib/member-shell';
import { inr } from '@/lib/project-record-admin';
import { JobEstimate } from './JobEstimate';
import styles from './spine.module.css';

type State =
  | { kind: 'loading' }
  | {
      kind: 'ready';
      project: Project;
      milestones: Milestone[];
      issues: ProjectIssue[];
      /** MVP-T28: has the plan changed since the waiting version was filled from it? */
      planStale: EstimateStaleness | null;
    }
  | { kind: 'gone' }
  | { kind: 'failed' };

type Sheet =
  | { kind: 'estimate-accept' | 'estimate-decline'; version: number; total: number }
  | { kind: 'milestone'; milestone: Milestone }
  | { kind: 'issue-accept' | 'issue-reopen'; issue: ProjectIssue };

/**
 * MVP-T16: `/projects/[id]/jobs/[jobId]`, the homeowner's decisions on one job (a project record)
 * on the web: accept or decline the sent estimate, confirm a submitted milestone, accept or reopen a
 * fixed snag. Each goes through the same confirmation the phone shows (the approval sheet with the
 * same words) and the same route, so the phone sees the result. A job the person cannot use reads
 * "not available" (the API's 404).
 */
export function JobDecisions({ projectId, jobId }: { projectId: string; jobId: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const back = `/projects/${projectId}`;
  const base = `/projects/${jobId}`;

  /** Reads the job, its milestones and its issues; null after sending a signed-out person away. */
  const fetchJob = useCallback(async (): Promise<State | null> => {
    const p = await memberFetch(base, Project);
    if (p.status === 401) {
      window.location.assign(signInFor(`${back}/jobs/${jobId}`));
      return null;
    }
    if (p.status === 404) return { kind: 'gone' };
    if (!p.ok) return { kind: 'failed' };
    const sent = p.data.current_estimate?.status === 'sent' ? p.data.current_estimate : null;
    const [m, i, st] = await Promise.all([
      memberFetch(`${base}/milestones`, MilestoneList),
      memberFetch(`${base}/issues`, IssueList),
      // As the phone: a version whose plan changed cannot be accepted (the API refuses it too).
      sent ? memberFetch(`${base}/estimates/${sent.version}/staleness`, EstimateStaleness) : null,
    ]);
    return {
      kind: 'ready',
      project: p.data,
      milestones: m.ok ? m.data.data : [],
      issues: i.ok ? i.data.data : [],
      planStale: st?.ok ? st.data : null,
    };
  }, [back, base, jobId]);
  const load = async () => {
    const next = await fetchJob();
    if (next) setState(next);
    setRefresh((n) => n + 1);
  };

  useEffect(() => {
    let live = true;
    void fetchJob().then((next) => {
      if (live && next) setState(next);
    });
    return () => {
      live = false;
    };
  }, [fetchJob]);

  const close = () => {
    setSheet(null);
    setError(null);
    setReason('');
  };

  /** A decision: the answer is not read (the page reloads the job), only whether it went through. */
  const act = async (path: string, body: object, done: string) => {
    setBusy(true);
    setError(null);
    const r = await memberFetch(path, null, { method: 'POST', body });
    setBusy(false);
    if (r.ok) {
      close();
      setNotice(done);
      await load();
      return;
    }
    if (r.code === 'ESTIMATE_STALE' && state.kind === 'ready') {
      close();
      const who = firstName(state.project.professional_name);
      setNotice(
        r.details.reason === 'plan_changed'
          ? ESTIMATE_COPY.planChangedBody(who)
          : C.estimate.stale(who),
      );
      await load();
      return;
    }
    if (
      r.code === 'PROJECT_STATE' &&
      r.details.reason === 'professional_not_verified' &&
      state.kind === 'ready'
    ) {
      setError(ESTIMATE_COPY.notVerified(firstName(state.project.professional_name)));
      return;
    }
    setError(C.error);
  };

  if (state.kind === 'loading')
    return (
      <p className={styles.muted} role="status">
        {C.loading}
      </p>
    );
  if (state.kind !== 'ready')
    return (
      <div role="alert" className={styles.page}>
        <p>{state.kind === 'gone' ? C.gone : C.failed}</p>
        <Link href={back} className={buttonClass('secondary')}>
          {C.back}
        </Link>
      </div>
    );

  const { project } = state;
  const first = firstName(project.professional_name);
  const open = openDecisions(project, state.milestones, state.issues);
  const approver = project.homeowner.display_name;
  const planStale = state.planStale?.stale ? state.planStale : null;

  const row = (d: Decision) => {
    if (d.kind === 'estimate')
      return (
        <li key="estimate" className={styles.person} data-testid="decision-estimate">
          <span>
            {C.estimate.title(d.version)}, {inr(d.total_paise)}
          </span>
          <span className={styles.chips}>
            <a href="#estimate" className={buttonClass('tertiary')}>
              {ESTIMATE_COPY.readIt}
            </a>
            <button
              type="button"
              className={buttonClass('primary')}
              disabled={!!planStale}
              aria-disabled={planStale ? true : undefined}
              aria-describedby={planStale ? 'plan-stale-reason' : undefined}
              onClick={() =>
                setSheet({ kind: 'estimate-accept', version: d.version, total: d.total_paise })
              }
            >
              {C.estimate.accept}
            </button>
            <button
              type="button"
              className={buttonClass('secondary')}
              disabled={!!planStale}
              aria-disabled={planStale ? true : undefined}
              aria-describedby={planStale ? 'plan-stale-reason' : undefined}
              onClick={() =>
                setSheet({ kind: 'estimate-decline', version: d.version, total: d.total_paise })
              }
            >
              {C.estimate.decline}
            </button>
          </span>
        </li>
      );
    if (d.kind === 'milestone')
      return (
        <li key={d.milestone.id} className={styles.person} data-testid="decision-milestone">
          <span>{C.milestone.title(d.milestone.title)}</span>
          <span className={styles.muted}>{d.milestone.agreed_condition}</span>
          <button
            type="button"
            className={buttonClass('primary')}
            onClick={() => setSheet({ kind: 'milestone', milestone: d.milestone })}
          >
            {C.milestone.confirm}
          </button>
        </li>
      );
    return (
      <li key={d.issue.id} className={styles.person} data-testid="decision-issue">
        <span>{C.issue.title(d.issue.title)}</span>
        {d.issue.resolution_note ? (
          <span className={styles.muted}>{d.issue.resolution_note}</span>
        ) : null}
        <span className={styles.chips}>
          <button
            type="button"
            className={buttonClass('primary')}
            onClick={() => setSheet({ kind: 'issue-accept', issue: d.issue })}
          >
            {C.issue.accept}
          </button>
          <button
            type="button"
            className={buttonClass('secondary')}
            onClick={() => setSheet({ kind: 'issue-reopen', issue: d.issue })}
          >
            {C.issue.reopen}
          </button>
        </span>
      </li>
    );
  };

  const reasonOk = reason.trim().length >= REOPEN_REASON_MIN;

  return (
    <article className={styles.page} aria-labelledby="job-title">
      <div className={styles.head}>
        <h1 id="job-title" className="t-title-1">
          {project.title}
        </h1>
        <p className={styles.muted}>{project.professional_name ?? first}</p>
        <Link href={back} className={buttonClass('secondary')}>
          {C.back}
        </Link>
      </div>
      {notice ? (
        <p role="status" className={styles.muted}>
          {notice}
        </p>
      ) : null}
      <section className={styles.section} aria-labelledby="decisions-title">
        <h2 id="decisions-title" className="t-title-3">
          {C.heading}
        </h2>
        {project.frozen ? (
          <p className={styles.muted}>{C.frozen}</p>
        ) : open.length === 0 ? (
          <p className={styles.muted}>{C.none}</p>
        ) : (
          <ul className={styles.people}>{open.map(row)}</ul>
        )}
        {planStale ? (
          <p id="plan-stale-reason" className={styles.muted} data-testid="decision-plan-stale">
            {ESTIMATE_COPY.planChangedBody(first)}
          </p>
        ) : null}
      </section>
      <JobEstimate project={project} planStale={state.planStale} refresh={refresh} />

      <ApprovalSheet
        open={sheet?.kind === 'estimate-accept'}
        title={C.estimate.acceptTitle}
        subject={C.estimate.subject(project.title)}
        version={sheet?.kind === 'estimate-accept' ? sheet.version : 1}
        scope="commercial"
        approverName={approver}
        confirmLabel={C.estimate.accept}
        confirmLoadingLabel={C.estimate.accepting}
        submitting={busy}
        error={error}
        onClose={close}
        onConfirm={() => {
          if (sheet?.kind !== 'estimate-accept') return;
          void act(
            `${base}/estimates/${sheet.version}/accept`,
            { version: sheet.version, total_paise: sheet.total },
            C.estimate.accepted,
          );
        }}
      />
      <Dialog
        open={sheet?.kind === 'estimate-decline'}
        title={sheet?.kind === 'estimate-decline' ? C.estimate.declineTitle(sheet.version) : ''}
        body={C.estimate.declineBody(first)}
        confirmLabel={C.estimate.declineConfirm}
        confirmLoadingLabel={C.estimate.declining}
        destructive
        submitting={busy}
        error={error}
        onClose={close}
        onConfirm={() => {
          if (sheet?.kind !== 'estimate-decline') return;
          void act(
            `${base}/estimates/${sheet.version}/decline`,
            { version: sheet.version, total_paise: sheet.total },
            C.estimate.declined,
          );
        }}
      />
      <ApprovalSheet
        open={sheet?.kind === 'milestone'}
        title={C.milestone.confirmTitle}
        subject={sheet?.kind === 'milestone' ? C.milestone.title(sheet.milestone.title) : ''}
        version={sheet?.kind === 'milestone' ? sheet.milestone.estimate_version : 1}
        scope="execution"
        approverName={approver}
        wording={
          sheet?.kind === 'milestone' ? milestoneConfirmWording(sheet.milestone.title) : null
        }
        confirmLabel={C.milestone.confirm}
        confirmLoadingLabel={C.milestone.confirming}
        submitting={busy}
        error={error}
        onClose={close}
        onConfirm={() => {
          if (sheet?.kind !== 'milestone') return;
          void act(
            `${base}/milestones/${sheet.milestone.id}/confirm`,
            { wording_version: MILESTONE_CONFIRM_WORDING_VERSION },
            C.milestone.confirmed,
          );
        }}
      />
      <Dialog
        open={sheet?.kind === 'issue-accept'}
        title={C.issue.acceptTitle}
        body={C.issue.acceptBody}
        confirmLabel={C.issue.accept}
        confirmLoadingLabel={C.issue.accepting}
        submitting={busy}
        error={error}
        onClose={close}
        onConfirm={() => {
          if (sheet?.kind !== 'issue-accept') return;
          void act(`${base}/issues/${sheet.issue.id}/accept`, {}, C.issue.accepted);
        }}
      />
      <Dialog
        open={sheet?.kind === 'issue-reopen'}
        title={C.issue.reopenTitle}
        body={C.issue.reopenBody(first)}
        confirmLabel={C.issue.reopen}
        confirmLoadingLabel={C.issue.reopening}
        confirmDisabled={!reasonOk}
        submitting={busy}
        error={error}
        onClose={close}
        onConfirm={() => {
          if (sheet?.kind !== 'issue-reopen' || !reasonOk) return;
          void act(
            `${base}/issues/${sheet.issue.id}/reopen`,
            { reason: reason.trim() },
            C.issue.reopened,
          );
        }}
      >
        <label className={styles.form}>
          <span>{C.issue.reason}</span>
          <textarea
            value={reason}
            rows={3}
            maxLength={300}
            aria-describedby="reopen-help"
            onChange={(e) => setReason(e.target.value)}
          />
          <span id="reopen-help" className={styles.muted}>
            {reason.length > 0 && !reasonOk ? C.issue.reasonShort : C.issue.reasonHelp}
          </span>
        </label>
      </Dialog>
    </article>
  );
}
