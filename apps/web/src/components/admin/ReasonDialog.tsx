'use client';

import { useState, type ReactNode } from 'react';
import { Dialog } from '../ui/Dialog';
import { TextAreaField } from '../ui/Field';

/** Reason levels (08 §4.1.4): R any reason, C1 confirm with reason, C2 at least 10 characters. */
export type ReasonLevel = 'R' | 'C1' | 'C2';

export const reasonMin = (level: ReasonLevel) => (level === 'C2' ? 10 : 1);

/**
 * A confirmation that asks why (12 §6.1). The reason is written to the audit log with the change;
 * the confirm button stays inactive until the reason meets its level.
 */
export function ReasonDialog({
  open,
  title,
  body,
  confirmLabel,
  level,
  destructive,
  submitting,
  error,
  confirmDisabled = false,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  level: ReasonLevel;
  destructive?: boolean;
  submitting: boolean;
  error: string | null;
  confirmDisabled?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  // A fresh reason each time the dialog opens (adjusting state during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setReason('');
  }
  const trimmed = reason.trim();
  const min = reasonMin(level);
  return (
    <Dialog
      open={open}
      title={title}
      body={body}
      confirmLabel={confirmLabel}
      destructive={destructive}
      submitting={submitting}
      confirmDisabled={confirmDisabled || trimmed.length < min}
      error={error}
      onConfirm={() => onConfirm(trimmed)}
      onClose={onClose}
    >
      {children}
      <TextAreaField
        label="Reason"
        value={reason}
        maxLength={500}
        onChange={(e) => setReason(e.target.value)}
        helper={
          min > 1
            ? `At least ${min} characters. Recorded in the audit log.`
            : 'Recorded in the audit log with this change.'
        }
      />
    </Dialog>
  );
}
