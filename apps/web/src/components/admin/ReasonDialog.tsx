'use client';

import { useState, type ReactNode } from 'react';
import { Dialog } from '../ui/Dialog';
import { TextAreaField } from '../ui/Field';

/** Reason levels (08 §4.1.4): R any reason, C1 confirm with reason, C2 at least 10 characters. */
export type ReasonLevel = 'R' | 'C1' | 'C2';

export const reasonMin = (level: ReasonLevel) => (level === 'C2' ? 10 : 1);

/** The reason's helper line by level (admin shell ReasonDialogs). */
export const reasonHelp = (level: ReasonLevel) =>
  level === 'C2'
    ? 'At least 10 characters. Recorded in the audit log.'
    : 'Recorded in the audit log with this change.';

export const REASON_MISSING = 'Add a reason. It is saved in the audit log.';
export const REASON_SHORT = 'Add at least 10 characters.';
/** The kit's placeholder for the reason field (K.reason). */
export const REASON_PLACEHOLDER = 'Write what you found and what is needed';

/** The line under an empty or short reason, or null when it is long enough. */
export function reasonProblem(reason: string, level: ReasonLevel): string | null {
  const n = reason.trim().length;
  if (n === 0) return REASON_MISSING;
  if (n < reasonMin(level)) return REASON_SHORT;
  return null;
}

/**
 * A confirmation that asks why (12 §6.1, kit K.reason): the title is the question, the body says
 * what happens, then any fields, then "Reason (required)". The confirm stays inactive until the
 * reason meets its level; pressing it early, or leaving the field empty, shows the line under
 * the field. "Add a reason to continue" sits under the buttons while the reason is empty. The
 * typed reason is kept when the save fails; it is cleared each time the dialog opens.
 */
export function ReasonDialog({
  open,
  title,
  body,
  confirmLabel,
  confirmLoadingLabel,
  level,
  destructive,
  submitting,
  error,
  confirmDisabled = false,
  onConfirmBlocked,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  /** The participle while saving: "Publishing", "Saving", "Deactivating". */
  confirmLoadingLabel: string;
  level: ReasonLevel;
  destructive?: boolean;
  submitting: boolean;
  error: string | null;
  confirmDisabled?: boolean;
  /** Pressed while another field inside is not ready (e.g. the replacement category). */
  onConfirmBlocked?: () => void;
  onConfirm: (reason: string) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [shown, setShown] = useState(false);
  // A fresh reason each time the dialog opens (adjusting state during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReason('');
      setShown(false);
    }
  }
  const problem = reasonProblem(reason, level);
  return (
    <Dialog
      open={open}
      title={title}
      body={body}
      confirmLabel={confirmLabel}
      confirmLoadingLabel={confirmLoadingLabel}
      destructive={destructive}
      submitting={submitting}
      confirmDisabled={confirmDisabled || problem !== null}
      onConfirmBlocked={() => {
        if (problem) setShown(true);
        onConfirmBlocked?.();
      }}
      error={error}
      onConfirm={() => onConfirm(reason.trim())}
      onClose={onClose}
      footnote={reason.trim() ? null : 'Add a reason to continue'}
    >
      {children}
      <TextAreaField
        label="Reason (required)"
        value={reason}
        maxLength={500}
        placeholder={REASON_PLACEHOLDER}
        readOnly={submitting}
        onChange={(e) => setReason(e.target.value)}
        onBlur={() => setShown(reason.length > 0 || shown)}
        error={shown ? problem : null}
        helper={reasonHelp(level)}
      />
    </Dialog>
  );
}
