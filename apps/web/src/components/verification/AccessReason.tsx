'use client';

import { useState } from 'react';
import { AdminApiError } from '@/lib/admin-client';
import { Dialog } from '../ui/Dialog';
import { Field, SelectField } from '../ui/Field';
import { Button } from '../ui/Button';
import {
  ACCESS_PRESETS,
  accessReasonText,
  AI_OUTPUT_PRESETS,
  NO_ID_HERE,
  REVEAL_PRESETS,
} from './copy';
import styles from './verification.module.css';

export type AccessKind =
  | 'case'
  | 'phone'
  | 'number'
  | 'ai_output'
  | 'record'
  | 'phone_search'
  | 'person_phone'
  | 'report_message'
  | 'report'
  | 'held_image'
  | 'ai_params';

const RECORD_HELP = `This is recorded with your name each time you open private details. ${NO_ID_HERE}`;

const DIALOG: Record<
  AccessKind,
  {
    title: string;
    body?: string;
    confirm: string;
    presets: readonly string[];
    help: string;
    /** P14 (ops sheet 37.2): nothing is preselected; Support ticket and Incident need a reference. */
    startEmpty?: boolean;
  }
> = {
  case: {
    title: 'Why are you opening this case?',
    body: 'Opening a case shows private documents and reference details.',
    confirm: 'Open case',
    presets: ACCESS_PRESETS,
    help: `This is recorded with your name each time you open private details. ${NO_ID_HERE}`,
  },
  phone: {
    title: "Show this reference's phone number?",
    body: 'Use it only to call from a Tatva phone. Showing it is recorded with your name and reason.',
    confirm: 'Show phone',
    presets: REVEAL_PRESETS,
    help: NO_ID_HERE,
  },
  /** Not drawn: the number reveal reuses the phone dialog's pattern (D-P7-25, copy PROPOSED). */
  number: {
    title: 'Show this ID number?',
    body: 'Use it only to check the document. Showing it is recorded with your name and reason.',
    confirm: 'Show number',
    presets: ACCESS_PRESETS,
    help: NO_ID_HERE,
  },
  /** MB-8 (prompt 09 section 9): an AI output in ADM-26 or the AI runs list (copy PROPOSED). */
  ai_output: {
    title: 'Why are you opening this Tatva AI output?',
    body: "The output can show a member's room photo and what Tatva AI made from it.",
    confirm: 'Show output',
    presets: AI_OUTPUT_PRESETS,
    help: `This is recorded with your name each time you open a Tatva AI output. ${NO_ID_HERE}`,
  },
  /** ADM-25 "Access reason over a skeleton": asked before anything is read. */
  record: {
    title: 'Why are you opening this record?',
    confirm: 'Open record',
    presets: ACCESS_PRESETS,
    help: RECORD_HELP,
    startEmpty: true,
  },
  /** ADM-04 "Phone search, access reason": nothing is searched until it is confirmed. */
  phone_search: {
    title: 'Why are you searching by phone?',
    confirm: 'Search',
    presets: ACCESS_PRESETS,
    help: RECORD_HELP,
    startEmpty: true,
  },
  /** ADM-25 "Show phone, reason": its own short reason even inside an opened record. */
  person_phone: {
    title: 'Show this phone number?',
    confirm: 'Show phone',
    presets: ACCESS_PRESETS,
    help: RECORD_HELP,
    startEmpty: true,
  },
  /** ADM-26 "Access reason, message report" (mod sheet): "Report review" preselected. */
  report_message: {
    title: 'Why are you opening this conversation?',
    body: 'You will see the reported message and a few messages around it. Nothing else in the conversation is available.',
    confirm: 'Open report',
    presets: AI_OUTPUT_PRESETS,
    help: RECORD_HELP,
  },
  /** ADM-26 "Access reason, other targets". */
  report: {
    title: 'Why are you opening this report?',
    confirm: 'Open report',
    presets: AI_OUTPUT_PRESETS,
    help: RECORD_HELP,
  },
  /** ARD 13: the params of one AI run on the run detail page (can hold member text). */
  ai_params: {
    title: 'Why are you opening these run params?',
    body: "The params can hold the member's own words about their room.",
    confirm: 'Show params',
    presets: AI_OUTPUT_PRESETS,
    help: RECORD_HELP,
  },
  /** ADM-21 "Held image, access reason first". */
  held_image: {
    title: 'Why are you opening this image?',
    body: 'The image opens only through a recorded file read.',
    confirm: 'Open image',
    presets: AI_OUTPUT_PRESETS,
    help: RECORD_HELP,
  },
};

/** P14 (ops 37.2, PROPOSED): these presets make the reference required. */
const NEEDS_REFERENCE = new Set(['Support ticket', 'Incident']);
export const ACCESS_REASON_MISSING = 'Add a reason. It is saved in the audit log.';

export const REFERENCE_NEEDED = 'Add a ticket or case reference for this reason.';

/**
 * The access reason dialog (level AR, ADM-24 "Access reason"): a preset Reason and an optional
 * Reference, required when the reason is not the dialog's first preset (PROPOSED). The confirmed
 * text travels in `X-Access-Reason` and is recorded with the staff member's name. The reveal
 * variants ("Show phone", "Show number") are the same dialog with their own words.
 */
export function AccessReasonDialog({
  open,
  kind,
  submitting = false,
  error = null,
  onConfirm,
  onClose,
}: {
  open: boolean;
  kind: AccessKind;
  submitting?: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const d = DIALOG[kind];
  const first = d.startEmpty ? '' : d.presets[0]!;
  const [preset, setPreset] = useState<string>(first);
  const [reference, setReference] = useState('');
  const [shown, setShown] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPreset(first);
      setReference('');
      setShown(false);
    }
  }
  const noPreset = preset === '';
  const needsReference = d.startEmpty ? NEEDS_REFERENCE.has(preset) : preset !== d.presets[0];
  const missing = noPreset || (needsReference && !reference.trim());
  return (
    <Dialog
      open={open}
      title={d.title}
      body={d.body}
      confirmLabel={d.confirm}
      submitting={submitting}
      confirmDisabled={missing}
      onConfirmBlocked={() => setShown(true)}
      error={error}
      onConfirm={() => onConfirm(accessReasonText(preset, reference))}
      onClose={onClose}
    >
      <SelectField
        label="Reason"
        value={preset}
        onChange={(e) => setPreset(e.target.value)}
        error={shown && noPreset ? ACCESS_REASON_MISSING : null}
      >
        {d.startEmpty ? (
          <option value="" disabled>
            Choose a reason
          </option>
        ) : null}
        {d.presets.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </SelectField>
      <Field
        label={needsReference ? 'Reference' : 'Reference (optional)'}
        value={reference}
        placeholder="Ticket or case reference"
        maxLength={80}
        onChange={(e) => setReference(e.target.value)}
        error={shown && !noPreset && missing ? REFERENCE_NEEDED : null}
        helper={d.help}
      />
    </Dialog>
  );
}

/** "+91 98101 04410" from the E.164 value. */
export function formatRevealed(field: 'phone' | 'number', value: string): string {
  if (field === 'number') return value;
  const digits = value.replace(/\D/g, '').slice(-10);
  return digits.length === 10 ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : value;
}

/** What a refused reveal says (written for the build, D-P7-87). */
export function revealProblem(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.status === 404) return 'There is no number to show for this document.';
    if (err.status === 409) return 'These contact details were erased after the decision.';
    if (err.status === 429) return "You've shown 30 numbers in the last hour. Try again later.";
    if (err.code === 'NETWORK') return "You're offline. Try again when you reconnect.";
  }
  return "We couldn't show the number. Try again.";
}

/**
 * The reveal control (ADM-24 references and D-P7-25): the masked text with a tertiary "Show
 * phone" or "Show number", the reason dialog, then the value (selectable, no copy button, no
 * click-to-call) with "Hide". The value lives only in this component's state: "Hide", leaving
 * the page or collapsing the row (the host unmounts it) forgets it, and it is never logged.
 */
export function RevealControl({
  field,
  masked,
  disabled = false,
  reveal,
}: {
  field: 'phone' | 'number';
  /** "Mobile ending 4410", "GSTIN ending 01Z5". */
  masked: string;
  disabled?: boolean;
  /** Calls route 8 with the reason; resolves to the value. */
  reveal: (reason: string) => Promise<string>;
}) {
  const [value, setValue] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const label = field === 'phone' ? 'Show phone' : 'Show number';

  async function confirm(reason: string) {
    setBusy(true);
    setProblem(null);
    try {
      setValue(await reveal(reason));
      setAsking(false);
    } catch (err) {
      setProblem(revealProblem(err));
      setAsking(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.inline}>
      {value ? (
        <>
          <span className={styles.phone}>{formatRevealed(field, value)}</span>
          <Button variant="tertiary" size="sm" onClick={() => setValue(null)}>
            Hide
          </Button>
        </>
      ) : (
        <>
          <span className={styles.small}>{masked}</span>
          <Button variant="tertiary" size="sm" disabled={disabled} onClick={() => setAsking(true)}>
            {label}
          </Button>
        </>
      )}
      {problem ? (
        <span className={styles.reasonLine} role="alert">
          {problem}
        </span>
      ) : null}
      <AccessReasonDialog
        open={asking}
        kind={field}
        submitting={busy}
        onConfirm={(r) => void confirm(r)}
        onClose={() => setAsking(false)}
      />
    </div>
  );
}
