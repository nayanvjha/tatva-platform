'use client';

import {
  AdminReportDecisionResult,
  AdminRestoreResult,
  ReportDecidedDetails,
  SuspensionReasonCode,
  type AdminReportCase,
  type ReportDecisionAction,
} from '@tatva/contracts';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { WhatHappens } from '@/components/admin/Operations';
import { REASON_GUIDE, ReasonDialog } from '@/components/admin/ReasonDialog';
import { RoleLocked } from '@/components/admin/RoleLocked';
import consoleStyles from '@/components/admin/console.module.css';
import styles from '@/components/admin/operations.module.css';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SelectField, TextAreaField } from '@/components/ui/Field';
import { Banner } from '@/components/ui/Status';
import { useOnline } from '@/components/ui/useOnline';
import { AdminApiError, adminSend, isSignedOut } from '@/lib/admin-client';
import { timeOfDay } from '@/lib/admin-list';
import {
  ACTION_LABEL,
  ACTION_MEANING,
  ACTION_REASONS,
  CASE_COPY,
  CODE_WORD,
  DECISION_FAILED,
  DISMISS_REASONS,
  NOTE_HELP,
  outcomeLine,
  RESTORE_REASONS,
  STANDING_LINE,
  TARGET_NOUN,
  unavailableLine,
  whoIsTold,
} from '@/lib/moderation';
import { dateTime, personName, SUSPENSION_WORD } from '@/lib/operations';
import panel from '../reports.module.css';

const ACTIONS: ReportDecisionAction[] = ['dismiss', 'hide', 'warn', 'suspend'];
const NOTE_MIN = 10;

/** The target id the restore route takes for this case. */
function restoreTarget(c: AdminReportCase): { type: string; id: string } | null {
  const t = c.target;
  if (t.type === 'message') return { type: 'message', id: t.message_id };
  if (t.type === 'portfolio_project') return { type: 'portfolio_project', id: t.project_id };
  if (t.type === 'portfolio_image') return { type: 'portfolio_image', id: t.image_id };
  return null;
}

function whatHappens(action: ReportDecisionAction, c: AdminReportCase): string[] {
  if (action === 'dismiss') {
    return [
      'No action is taken. The report is closed.',
      ...(c.report.auto_hidden_at ? ['The item becomes visible again.'] : []),
    ];
  }
  if (action === 'hide') {
    if (c.target.type === 'library_design') {
      return [
        'Its photo is removed from the Studio, from search and from every board straight away.',
        'Follow up with the source through Removal requests.',
      ];
    }
    return c.target.type === 'ai_output'
      ? [
          "It is removed from the person's AI designs and from any board or conversation it was saved to, straight away.",
        ]
      : ['It is hidden from everyone except Tatva straight away.'];
  }
  if (action === 'warn') return ['A warning is recorded on their account. Nothing else changes.'];
  return [
    'They are signed out of every device straight away.',
    'Their profile and published projects leave every public surface.',
    'Open conversations stay readable for the other person. They can read but not send.',
    'They cannot start or receive new enquiries.',
  ];
}

/**
 * The ADM-26 decision panel (mod sheet "Decision"): four actions with their meaning, the reason
 * list for the chosen action, a note and the optional severity. "Save decision" always opens the
 * confirm dialog (36.3), which says what happens and who is told before anything is saved. A
 * decided case shows the read-only outcome instead, with "Restore content" after a hide.
 */
export function DecisionPanel({
  record: c,
  role,
  onDecided,
  onConflict,
  onRestored,
}: {
  record: AdminReportCase;
  role: 'ops' | 'support' | 'super_admin';
  onDecided: (result: AdminReportDecisionResult, action: ReportDecisionAction) => void;
  onConflict: (line: string) => void;
  onRestored: () => void;
}) {
  const online = useOnline();
  const [action, setAction] = useState<ReportDecisionAction | null>(null);
  const [reasonIndex, setReasonIndex] = useState('');
  const [note, setNote] = useState('');
  const [suspendCode, setSuspendCode] = useState<'' | SuspensionReasonCode>('');
  const [shown, setShown] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreReason, setRestoreReason] = useState('');
  const [restoreSaving, setRestoreSaving] = useState(false);

  const subjectName = c.subject ? personName(c.subject.name) : null;
  const reasons = action === 'dismiss' ? DISMISS_REASONS : ACTION_REASONS;
  const reason = reasonIndex === '' ? null : reasons[Number(reasonIndex)]!;
  const noteOk = note.trim().length >= NOTE_MIN;
  const ready = action !== null && reason !== null && noteOk;

  if (c.decision) {
    const d = c.decision;
    const decidedAt = dateTime(d.decided_at);
    const restore = restoreTarget(c);
    const restored = c.subject_history.prior_actions.find(
      (p) => p.action === 'restore' && p.created_at > d.decided_at,
    );
    const canRestore = d.action === 'hide' && restore && !restored;
    const restoreButton = (describedBy?: string) => (
      <Button
        variant="secondary"
        size="sm"
        disabled={!online || role === 'support'}
        aria-describedby={describedBy}
        onClick={() => setRestoring(true)}
      >
        Restore content
      </Button>
    );
    return (
      <section className={styles.region} aria-label="Outcome" id="decision" tabIndex={-1}>
        <div className={styles.regionHead}>
          <h2>Outcome</h2>
        </div>
        <div className={styles.regionBody}>
          <p className={styles.label}>{outcomeLine(d, decidedAt)}</p>
          <WhatHappens
            title="Who was told"
            items={whoIsTold(d.action as ReportDecisionAction, subjectName)}
          />
          {restored ? (
            <p className={styles.caption}>
              Restored · {CODE_WORD[restored.reason_code] ?? restored.reason_code} ·{' '}
              {dateTime(restored.created_at)}
            </p>
          ) : null}
          {canRestore ? (
            role === 'support' ? (
              <RoleLocked line="Requires Ops role">{(dd) => restoreButton(dd)}</RoleLocked>
            ) : (
              <span>{restoreButton()}</span>
            )
          ) : null}
        </div>
        <ReasonDialog
          open={restoring}
          title={`Restore this ${TARGET_NOUN[c.target.type]}?`}
          body="It returns to where it was visible before, when nothing else holds it."
          level="C1"
          reasonLabel="Note"
          guide
          confirmLabel="Restore content"
          confirmLoadingLabel="Restoring"
          submitting={restoreSaving}
          error={restoreError}
          confirmDisabled={restoreReason === ''}
          onConfirm={(text) => {
            if (!restore) return;
            setRestoreSaving(true);
            setRestoreError(null);
            adminSend(
              'POST',
              '/moderation/restore',
              {
                target_type: restore.type,
                target_id: restore.id,
                report_id: c.report.id,
                reason_code: RESTORE_REASONS[Number(restoreReason)]!.code,
                note: text,
              },
              AdminRestoreResult,
              text,
            )
              .then(() => {
                setRestoring(false);
                onRestored();
              })
              .catch((err: unknown) => {
                if (!isSignedOut(err)) setRestoreError(CASE_COPY.restoreFailed);
              })
              .finally(() => setRestoreSaving(false));
          }}
          onClose={() => setRestoring(false)}
        >
          <SelectField
            label="Reason"
            value={restoreReason}
            onChange={(e) => setRestoreReason(e.target.value)}
          >
            <option value="" disabled>
              Choose a reason
            </option>
            {RESTORE_REASONS.map((r, i) => (
              <option key={r.label} value={i}>
                {r.label}
              </option>
            ))}
          </SelectField>
        </ReasonDialog>
      </section>
    );
  }

  async function save() {
    if (!action || !reason) return;
    setSaving(true);
    setError(null);
    try {
      const result = await adminSend(
        'POST',
        `/reports/${c.report.id}/decision`,
        {
          action,
          reason_code: reason.code,
          note: note.trim(),
          ...(action === 'suspend' ? { suspension_reason_code: suspendCode } : {}),
        },
        AdminReportDecisionResult,
        note.trim(),
      );
      setConfirming(false);
      onDecided(result, action);
    } catch (err) {
      if (isSignedOut(err)) return;
      if (err instanceof AdminApiError && err.status === 409) {
        const decided = ReportDecidedDetails.safeParse(err.details);
        setConfirming(false);
        if (decided.success) {
          const d = decided.data.decision;
          onConflict(
            `${d.decided_by?.name ?? 'Someone'} decided this report at ${timeOfDay(d.decided_at)}: ${(
              ACTION_LABEL[d.action as ReportDecisionAction] ?? d.action
            ).toLowerCase()}.`,
          );
        } else onConflict('This report was already decided. Reload to see the decision.');
        return;
      }
      setError(DECISION_FAILED);
    } finally {
      setSaving(false);
    }
  }

  const disabled = !online;
  const illegal = reason?.label === 'Possibly illegal';
  const info =
    action === 'hide' && reason?.code === 'copyright' && c.target.type !== 'ai_output'
      ? CASE_COPY.copyrightRule
      : action === 'dismiss' && c.report.auto_hidden_at
        ? CASE_COPY.dismissRestores
        : null;
  const titles: Record<ReportDecisionAction, string> = {
    dismiss: 'Dismiss this report?',
    hide: `Hide this ${TARGET_NOUN[c.target.type]}?`,
    warn: `Warn ${subjectName ?? 'this person'}?`,
    suspend: `Suspend ${subjectName ?? 'this person'}?`,
  };
  const confirmWords: Record<ReportDecisionAction, [string, string]> = {
    dismiss: ['Dismiss report', 'Dismissing'],
    hide: ['Hide content', 'Hiding'],
    warn: ['Send warning', 'Sending warning'],
    suspend: ['Suspend account', 'Suspending'],
  };

  return (
    <section className={styles.region} aria-label="Decision" id="decision" tabIndex={-1}>
      <div className={styles.regionHead}>
        <h2>Decision</h2>
      </div>
      <div className={styles.regionBody}>
        <fieldset className={panel.options}>
          <legend className="visually-hidden">Action</legend>
          {ACTIONS.map((a) => {
            const why = unavailableLine(a, c, role);
            const id = `action-${a}`;
            return (
              <label key={a} className={panel.option} data-disabled={Boolean(why) || disabled}>
                <input
                  type="radio"
                  name="action"
                  value={a}
                  checked={action === a}
                  disabled={Boolean(why) || disabled}
                  aria-describedby={`${id}-line`}
                  onChange={() => {
                    setAction(a);
                    setReasonIndex('');
                  }}
                />
                <span className={styles.label}>{ACTION_LABEL[a]}</span>
                <span />
                <span id={`${id}-line`} className={styles.caption}>
                  {why ?? ACTION_MEANING[a]}
                </span>
              </label>
            );
          })}
          {role === 'support' ? <p className={styles.caption}>{CASE_COPY.supportHelp}</p> : null}
        </fieldset>
        <SelectField
          label="Reason"
          value={reasonIndex}
          disabled={disabled || !action}
          error={
            shown && action && reasonIndex === ''
              ? 'Add a reason. It is saved in the audit log.'
              : null
          }
          onChange={(e) => setReasonIndex(e.target.value)}
        >
          <option value="" disabled>
            {action ? 'Choose a reason' : 'Choose an action first'}
          </option>
          {reasons.map((r, i) => (
            <option key={r.label} value={i}>
              {r.label}
            </option>
          ))}
        </SelectField>
        {info ? (
          <p className={styles.notice}>
            <Info size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            <span>{info}</span>
          </p>
        ) : null}
        <TextAreaField
          label="Note"
          value={note}
          maxLength={500}
          disabled={disabled}
          helper={NOTE_HELP}
          error={shown && !noteOk ? 'Add a note of at least 10 characters.' : null}
          onChange={(e) => setNote(e.target.value)}
        />
        {illegal ? <Banner tone="danger" title={CASE_COPY.illegal} /> : null}
        <Button
          full
          disabled={!ready || disabled}
          loading={saving}
          loadingLabel="Saving decision"
          onInactiveClick={() => setShown(true)}
          onClick={() => {
            setError(null);
            setConfirming(true);
          }}
        >
          Save decision
        </Button>
        {!ready && !disabled ? <p className={styles.caption}>{CASE_COPY.choose}</p> : null}
      </div>
      {action ? (
        <Dialog
          open={confirming}
          title={titles[action]}
          body={action === 'suspend' ? 'This also closes the report.' : undefined}
          destructive={action === 'suspend'}
          confirmLabel={confirmWords[action][0]}
          confirmLoadingLabel={confirmWords[action][1]}
          submitting={saving}
          error={error}
          confirmDisabled={action === 'suspend' && suspendCode === ''}
          onConfirm={() => void save()}
          onClose={() => setConfirming(false)}
          footnote={STANDING_LINE}
        >
          <WhatHappens title="What happens" items={whatHappens(action, c)} />
          <WhatHappens title="Who is told" items={whoIsTold(action, subjectName)} />
          {action === 'suspend' ? (
            <SelectField
              label="Suspension reason"
              value={suspendCode}
              onChange={(e) => setSuspendCode(e.target.value as SuspensionReasonCode)}
            >
              <option value="" disabled>
                Choose a reason
              </option>
              {SuspensionReasonCode.options.map((s) => (
                <option key={s} value={s}>
                  {SUSPENSION_WORD[s]}
                </option>
              ))}
            </SelectField>
          ) : null}
          <div className={panel.ctx}>
            <p className={styles.caption}>
              Reason, from the decision panel{' '}
              <button
                type="button"
                className={consoleStyles.linkButton}
                onClick={() => {
                  setConfirming(false);
                  document.getElementById('decision')?.focus();
                }}
              >
                Edit
              </button>
            </p>
            <p className={panel.quote}>
              <span className={styles.label}>{reason?.label}</span>
              {'\n'}
              {note.trim()}
            </p>
          </div>
          {action === 'suspend' ? <p className="t-caption t-tertiary">{REASON_GUIDE}</p> : null}
        </Dialog>
      ) : null}
    </section>
  );
}
