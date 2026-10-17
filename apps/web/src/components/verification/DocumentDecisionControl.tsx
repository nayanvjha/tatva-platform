'use client';

import {
  AADHAAR_UNMASKED_NOTE,
  VERIFICATION_LIMITS,
  type VerificationDocType,
} from '@tatva/contracts';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../ui/Button';
import { SelectField, TextAreaField } from '../ui/Field';
import { Banner } from '../ui/Status';
import {
  ADD_NOTE,
  BLOCKED_NOTE,
  CHOOSE_REASON,
  documentDecisionRequest,
  documentReasons,
  professionalSentence,
  REASON_LABEL,
  SAVE_FAILED,
  type DocumentOutcome,
  type ReasonChoice,
} from './copy';
import { Quote, RadioRow } from './Parts';
import styles from './verification.module.css';

export type FileState = 'scanning' | 'ready' | 'blocked' | 'deleted';

const OPTIONS: { value: DocumentOutcome; label: string; sub: string }[] = [
  { value: 'accepted', label: 'Accept', sub: 'This document is fine.' },
  {
    value: 'needs_more',
    label: 'Needs a new copy',
    sub: 'Fixable. The professional is asked to replace it.',
  },
  { value: 'rejected', label: 'Not accepted', sub: 'Not fixable. Counts against the application.' },
];

const AADHAAR_INFO = "An Aadhaar image showing the full number can't be accepted yet.";
const AADHAAR_HELP = 'Keep this instruction so the professional knows what to upload.';
const ALTERED_HELP = 'Keep the note factual. Consider rejecting the case.';
export const WAIT_FOR_CHECK = 'Wait for the file check to finish.';
export const READ_ONLY = 'Read-only. Reload to see the decision.';
const MAX = VERIFICATION_LIMITS.decision_note_max;

/** "Saved 11:48 am. You can change this until the case is decided." (accept), "Saved 11:52 am." */
export function savedLine(outcome: DocumentOutcome, time: string): string {
  return outcome === 'accepted'
    ? `Saved ${time}. You can change this until the case is decided.`
    : `Saved ${time}.`;
}

const count = (n: number) => `${n.toLocaleString('en-IN')} / ${MAX.toLocaleString('en-IN')}`;

/**
 * The per-document decision control (ADM-24 x-ctl, prompt 35.2): "Accept", "Needs a new copy",
 * "Not accepted", each with its one-line meaning; for the two negative outcomes the Reason
 * (required) picks the sentence the professional reads, shown as a quote before saving, and an
 * optional note (required for "Other") with a live count up to 1,000. "Save" sends the decision
 * with the reason built from the outcome and the label (D-P7-34); there is no separate dialog.
 * The pill on the row changes only after the server confirms (the host owns it). A file still
 * being checked locks the control; a blocked file allows only "Needs a new copy" with the
 * preset reason; the photo ID offers "Aadhaar not masked" first, which fixes the outcome and the
 * note (D-P7-04). A failed save keeps every selection.
 */
export function DocumentDecisionControl({
  name,
  docType,
  fileState,
  initial = null,
  offline = false,
  readOnly = false,
  onDraft,
  onSave,
}: {
  name: string;
  docType: VerificationDocType;
  fileState: FileState;
  /** A decision already saved on this case (selections shown again). */
  initial?: { outcome: DocumentOutcome; choice: ReasonChoice | null; note: string } | null;
  offline?: boolean;
  /** A colleague decided the case first: the choices stay visible, nothing can be saved. */
  readOnly?: boolean;
  /** Told of every change, so the page can keep a draft when the session ends. */
  onDraft?: (d: {
    outcome: DocumentOutcome | null;
    choice: ReasonChoice | null;
    note: string;
  }) => void;
  /** Sends route 9; resolves to the saved time ("11:48 am"). */
  onSave: (req: ReturnType<typeof documentDecisionRequest>) => Promise<string>;
}) {
  const blocked = fileState === 'blocked' || fileState === 'deleted';
  const scanning = fileState === 'scanning';
  const [pick, setPickState] = useState<DocumentOutcome | null>(
    initial?.outcome ?? (blocked ? 'needs_more' : null),
  );
  const [choice, setChoiceState] = useState<ReasonChoice | null>(
    initial ? initial.choice : blocked ? 'file_blocked' : null,
  );
  const [note, setNoteState] = useState(initial ? initial.note : blocked ? BLOCKED_NOTE : '');
  // Each change is also handed to the page's draft (kept if the session ends mid-review).
  const draft = { outcome: pick, choice, note };
  const setPick = (v: DocumentOutcome | null) => {
    setPickState(v);
    onDraft?.({ ...draft, outcome: v });
  };
  const setNote = (v: string) => {
    setNoteState(v);
    onDraft?.({ ...draft, note: v });
  };
  const [errors, setErrors] = useState<{ reason?: string; note?: string }>({});
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const negative = pick === 'needs_more' || pick === 'rejected';
  const reasons = documentReasons(docType, blocked ? 'blocked' : fileState);
  const sentence = choice ? professionalSentence(choice, docType) : null;
  const quote = sentence ?? (choice === 'other' && note.trim() ? note.trim() : null);
  const locked = scanning || saving || readOnly;

  function choose(next: ReasonChoice | null) {
    setChoiceState(next);
    setErrors((e) => ({ ...e, reason: undefined }));
    if (next === 'aadhaar_unmasked') {
      setPickState('needs_more');
      setNoteState(AADHAAR_UNMASKED_NOTE);
      onDraft?.({ outcome: 'needs_more', choice: next, note: AADHAAR_UNMASKED_NOTE });
    } else {
      onDraft?.({ ...draft, choice: next });
    }
  }

  async function save() {
    const problems: typeof errors = {};
    if (negative && !choice) problems.reason = CHOOSE_REASON;
    if (negative && choice === 'other' && !note.trim()) problems.note = ADD_NOTE;
    setErrors(problems);
    if (!pick || problems.reason || problems.note) return;
    setSaving(true);
    setFailed(false);
    try {
      const time = await onSave(documentDecisionRequest(pick, negative ? choice : null, note));
      setSaved(savedLine(pick, time));
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset className={styles.ctl} aria-label={`${name} decision`}>
      {failed ? <Banner tone="danger" urgent title={SAVE_FAILED} /> : null}
      {OPTIONS.map((o) => (
        <div key={o.value} className={styles.stretch}>
          <RadioRow
            name={`${name}-outcome`}
            value={o.value}
            label={o.label}
            sub={o.sub}
            checked={pick === o.value}
            disabled={
              locked ||
              offline ||
              (blocked && o.value !== 'needs_more') ||
              (choice === 'aadhaar_unmasked' && o.value === 'rejected')
            }
            onChange={() => {
              setPick(o.value);
              setSaved(null);
              if (o.value === 'accepted') setErrors({});
            }}
          />
          {o.value === 'accepted' && choice === 'aadhaar_unmasked' ? (
            <p className={styles.info}>
              <Info size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
              <span>{AADHAAR_INFO}</span>
            </p>
          ) : null}
        </div>
      ))}
      {negative ? (
        <>
          <div className={styles.stretch}>
            <SelectField
              label="Reason (required)"
              value={choice ?? ''}
              disabled={blocked || offline || locked}
              error={errors.reason}
              onChange={(e) => choose((e.target.value || null) as ReasonChoice | null)}
            >
              <option value="">Choose</option>
              {reasons.first.map((r) => (
                <option key={r} value={r}>
                  {REASON_LABEL[r]}
                </option>
              ))}
              {reasons.first.length ? <option disabled value="-" aria-hidden="true" /> : null}
              {reasons.rest.map((r) => (
                <option key={r} value={r}>
                  {REASON_LABEL[r]}
                </option>
              ))}
            </SelectField>
          </div>
          {quote ? (
            <div className={styles.stretch}>
              <Quote>{quote}</Quote>
            </div>
          ) : null}
          <div className={styles.stretch}>
            <TextAreaField
              label="Note: the professional will read this"
              value={note}
              maxLength={MAX}
              rows={3}
              placeholder={choice === 'other' ? 'Required for "Other"' : 'Optional'}
              readOnly={locked}
              disabled={offline}
              error={errors.note}
              helper={
                choice === 'aadhaar_unmasked'
                  ? AADHAAR_HELP
                  : choice === 'other' && pick === 'rejected'
                    ? ALTERED_HELP
                    : undefined
              }
              onChange={(e) => {
                setNote(e.target.value);
                if (e.target.value.trim()) setErrors((x) => ({ ...x, note: undefined }));
              }}
            />
            <p className={styles.count} aria-live="polite">
              {count(note.length)}
            </p>
          </div>
        </>
      ) : null}
      {scanning ? <p className={styles.reasonLine}>{WAIT_FOR_CHECK}</p> : null}
      {readOnly ? <p className={styles.reasonLine}>{READ_ONLY}</p> : null}
      {saved && !saving ? (
        <p className={styles.reasonLine} role="status">
          {saved}
        </p>
      ) : null}
      {readOnly ? null : (
        <Button
          variant="secondary"
          size="sm"
          loading={saving}
          loadingLabel="Saving"
          disabled={offline || scanning || !pick}
          onClick={() => void save()}
        >
          Save
        </Button>
      )}
    </fieldset>
  );
}
