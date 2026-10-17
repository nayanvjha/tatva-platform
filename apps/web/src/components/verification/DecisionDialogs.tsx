'use client';

import { VERIFICATION_LIMITS, type VerificationReasonCode } from '@tatva/contracts';
import { useState } from 'react';
import { Dialog } from '../ui/Dialog';
import { SelectField, TextAreaField } from '../ui/Field';
import { Banner } from '../ui/Status';
import {
  ADD_NOTE,
  ADD_REASON,
  ADD_TEN,
  AUDIT_HELP,
  AUDIT_HELP_C2,
  CASE_REASONS,
  CHOOSE_REASON,
  DECISION_FAILED,
  REASON_LABEL,
} from './copy';
import { Quote } from './Parts';
import styles from './verification.module.css';

/** Typed text kept when the session ends mid-review, restored when the dialog opens again. */
export interface DialogText {
  code: VerificationReasonCode | '';
  note: string;
  reason: string;
}

/** What went wrong with the last attempt: the save, or a rule the server named (422). */
export type DialogFailure = { kind: 'save' } | { kind: 'rule'; message: string } | null;

const NOTE_MAX = VERIFICATION_LIMITS.decision_note_max;
const count = (n: number) => `${n.toLocaleString('en-IN')} / ${NOTE_MAX.toLocaleString('en-IN')}`;

function failureBanner(f: DialogFailure) {
  if (!f) return null;
  return <Banner tone="danger" urgent title={f.kind === 'save' ? DECISION_FAILED : f.message} />;
}

/** Keeps typed text across a failed save; clears it each time the dialog opens. */
function useFresh<T>(open: boolean, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState(initial);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setValue(initial);
  }
  return [value, setValue];
}

function CaseReasonSelect({
  value,
  onChange,
  error,
  disabled,
}: {
  value: VerificationReasonCode | '';
  onChange: (v: VerificationReasonCode | '') => void;
  error: string | null;
  disabled: boolean;
}) {
  return (
    <SelectField
      label="Case reason (required)"
      value={value}
      disabled={disabled}
      error={error}
      onChange={(e) => onChange(e.target.value as VerificationReasonCode | '')}
    >
      <option value="">Choose</option>
      {CASE_REASONS.map((c) => (
        <option key={c} value={c}>
          {REASON_LABEL[c]}
        </option>
      ))}
    </SelectField>
  );
}

/**
 * Verify (level C1, ADM-24): the read-only summary of what was checked, then "Reason", never
 * pre-typed. The re-review variant names the public value that is replaced. A failed save or a
 * rule the server names (422) shows above the title and keeps the typed reason.
 */
export function VerifyDialog({
  open,
  name,
  body = 'Their profile becomes public and they can receive enquiries straight away. They will be notified.',
  summary,
  submitting,
  failure,
  draft,
  onDraft,
  onConfirm,
  onClose,
}: {
  open: boolean;
  name: string;
  body?: string;
  summary: string[];
  submitting: boolean;
  failure: DialogFailure;
  draft?: DialogText | null;
  onDraft?: (t: DialogText) => void;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useFresh(open, draft?.reason ?? '');
  const [shown, setShown] = useFresh(open, false);
  const missing = !reason.trim();
  return (
    <Dialog
      open={open}
      title={`Verify ${name}?`}
      body={body}
      notice={failureBanner(failure)}
      confirmLabel="Verify professional"
      confirmLoadingLabel="Verifying"
      submitting={submitting}
      confirmDisabled={missing}
      onConfirmBlocked={() => setShown(true)}
      onConfirm={() => onConfirm(reason.trim())}
      onClose={onClose}
    >
      <ul className={styles.sum}>
        {summary.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      <TextAreaField
        label="Reason"
        value={reason}
        maxLength={500}
        rows={3}
        readOnly={submitting}
        error={shown && missing ? ADD_REASON : null}
        helper={AUDIT_HELP}
        onChange={(e) => {
          setReason(e.target.value);
          onDraft?.({ code: '', note: '', reason: e.target.value });
        }}
      />
    </Dialog>
  );
}

/**
 * Request more (level C1): each item with the sentence the professional will read, the case
 * reason (required) and "Reason" for the audit log.
 */
export function RequestMoreDialog({
  open,
  name,
  items,
  submitting,
  failure,
  draft,
  onDraft,
  onConfirm,
  onClose,
}: {
  open: boolean;
  name: string;
  items: { label: string; sentence: string }[];
  submitting: boolean;
  failure: DialogFailure;
  draft?: DialogText | null;
  onDraft?: (t: DialogText) => void;
  onConfirm: (v: { reason_code: VerificationReasonCode; reason: string }) => void;
  onClose: () => void;
}) {
  const [code, setCodeState] = useFresh<VerificationReasonCode | ''>(open, draft?.code ?? '');
  const [reason, setReasonState] = useFresh(open, draft?.reason ?? '');
  const setCode = (v: VerificationReasonCode | '') => {
    setCodeState(v);
    onDraft?.({ code: v, note: '', reason });
  };
  const setReason = (v: string) => {
    setReasonState(v);
    onDraft?.({ code, note: '', reason: v });
  };
  const [shown, setShown] = useFresh(open, false);
  const missing = !code || !reason.trim();
  return (
    <Dialog
      open={open}
      title={`Ask ${name} for more?`}
      body="They will be asked to replace only these items. Everything already accepted stays accepted."
      notice={failureBanner(failure)}
      confirmLabel="Send request"
      confirmLoadingLabel="Sending request"
      submitting={submitting}
      confirmDisabled={missing}
      onConfirmBlocked={() => setShown(true)}
      onConfirm={() => code && onConfirm({ reason_code: code, reason: reason.trim() })}
      onClose={onClose}
    >
      <ul className={styles.sum}>
        {items.map((i) => (
          <li key={i.label}>
            <Quote label={i.label}>{i.sentence}</Quote>
          </li>
        ))}
      </ul>
      <CaseReasonSelect
        value={code}
        onChange={setCode}
        disabled={submitting}
        error={shown && !code ? CHOOSE_REASON : null}
      />
      <TextAreaField
        label="Reason"
        value={reason}
        maxLength={500}
        rows={3}
        readOnly={submitting}
        error={shown && !reason.trim() ? ADD_REASON : null}
        helper={AUDIT_HELP}
        onChange={(e) => setReason(e.target.value)}
      />
    </Dialog>
  );
}

/**
 * Reject (level C2, an alertdialog with the first focus on Cancel): the case reason, the note
 * the professional reads (required, counted to 1,000) and, kept apart, the reason for the audit
 * log (at least 10 characters). Enter in the reason field never confirms (it is a text area).
 */
export function RejectDialog({
  open,
  name,
  submitting,
  failure,
  draft,
  onDraft,
  onConfirm,
  onClose,
}: {
  open: boolean;
  name: string;
  submitting: boolean;
  failure: DialogFailure;
  draft?: DialogText | null;
  onDraft?: (t: DialogText) => void;
  onConfirm: (v: { reason_code: VerificationReasonCode; note: string; reason: string }) => void;
  onClose: () => void;
}) {
  const [code, setCodeState] = useFresh<VerificationReasonCode | ''>(open, draft?.code ?? '');
  const [note, setNoteState] = useFresh(open, draft?.note ?? '');
  const [reason, setReasonState] = useFresh(open, draft?.reason ?? '');
  const setCode = (v: VerificationReasonCode | '') => {
    setCodeState(v);
    onDraft?.({ code: v, note, reason });
  };
  const setNote = (v: string) => {
    setNoteState(v);
    onDraft?.({ code, note: v, reason });
  };
  const setReason = (v: string) => {
    setReasonState(v);
    onDraft?.({ code, note, reason: v });
  };
  const [shown, setShown] = useFresh(open, false);
  const short = reason.trim().length < 10;
  const missing = !code || !note.trim() || short;
  return (
    <Dialog
      open={open}
      destructive
      title="Reject this application?"
      body={`${name} will not be public. They can submit again. They will be notified with the reason below.`}
      notice={failureBanner(failure)}
      confirmLabel="Reject application"
      confirmLoadingLabel="Rejecting"
      submitting={submitting}
      confirmDisabled={missing}
      onConfirmBlocked={() => setShown(true)}
      onConfirm={() =>
        code && onConfirm({ reason_code: code, note: note.trim(), reason: reason.trim() })
      }
      onClose={onClose}
    >
      <CaseReasonSelect
        value={code}
        onChange={setCode}
        disabled={submitting}
        error={shown && !code ? CHOOSE_REASON : null}
      />
      <div>
        <TextAreaField
          label="Note: the professional will read this (required)"
          value={note}
          maxLength={NOTE_MAX}
          rows={3}
          readOnly={submitting}
          error={shown && !note.trim() ? ADD_NOTE : null}
          onChange={(e) => setNote(e.target.value)}
        />
        <p className={styles.count} aria-live="polite">
          {count(note.length)}
        </p>
      </div>
      <TextAreaField
        label="Reason for the audit log"
        value={reason}
        maxLength={500}
        rows={2}
        readOnly={submitting}
        error={shown && short ? ADD_TEN : null}
        helper={AUDIT_HELP_C2}
        onChange={(e) => setReason(e.target.value)}
      />
    </Dialog>
  );
}
