'use client';

import type { ReferenceOutcomeUpdate } from '@tatva/contracts';
import { VERIFICATION_REASON_TEXT } from '@tatva/core';
import { useState } from 'react';
import { longDate, timeOfDay } from '@/lib/admin-list';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { Banner } from '../ui/Status';
import { RevealControl } from './AccessReason';
import { OUTCOME_FAILED } from './copy';
import { CheckRow, RadioRow } from './Parts';
import styles from './verification.module.css';

type Outcome = ReferenceOutcomeUpdate['outcome'];

export const OUTCOME_LABEL: Readonly<Record<Outcome, string>> = {
  confirmed: 'Confirmed',
  unreachable: 'Could not reach',
  not_confirmed: 'Did not confirm',
};

const OUTCOME_CODE = { unreachable: 'reference_unreachable', not_confirmed: 'reference_negative' };

/** "Confirmed · called Sat 3 Oct 2026, 11:20 am · Priya Nair". */
export function outcomeLine(outcome: Outcome, contacted: { name: string; at: string } | null) {
  const label = OUTCOME_LABEL[outcome];
  return contacted
    ? `${label} · called ${longDate(contacted.at)}, ${timeOfDay(contacted.at)} · ${contacted.name}`
    : label;
}

export interface ReferenceView {
  /** 0-based, as the API counts. */
  index: number;
  name: string | null;
  relation: string;
  phone_last4: string | null;
  outcome: 'pending' | Outcome;
  contacted: { name: string; at: string } | null;
  erased_at: string | null;
}

/**
 * One reference in Checks (ADM-24, prompt 35.4): name and relation, "Mobile ending 4410" with
 * "Show phone" (audited reveal), then the outcome. Open and not yet recorded: three outcomes,
 * an optional staff-only outcome note ("Outcome only, never what was said") and "Save". Saved:
 * the outcome as text with when and who, no pill; "Could not reach" and "Did not confirm" say
 * that "Request more" is now available and quote the sentence the professional will read. On a
 * case sent back a confirmed reference keeps its details; after a final decision only the
 * outcome and the erasure date remain. Offline every control is disabled.
 */
export function ReferenceOutcomeControl({
  reference: r,
  open = false,
  kept = false,
  offline = false,
  onSelect,
  reveal,
  onSave,
}: {
  reference: ReferenceView;
  open?: boolean;
  /** A case sent back for more: contact details stay until the final decision. */
  kept?: boolean;
  offline?: boolean;
  onSelect?: () => void;
  reveal: (reason: string) => Promise<string>;
  onSave: (body: ReferenceOutcomeUpdate, reason: string) => Promise<void>;
}) {
  const title = `Reference ${r.index + 1}`;
  const [pick, setPick] = useState<Outcome | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  if (r.erased_at) {
    const label = r.outcome === 'pending' ? 'Not recorded' : OUTCOME_LABEL[r.outcome];
    return (
      <CheckRow
        title={title}
        sub={`${label} · contact details erased on ${longDate(r.erased_at)}`}
      />
    );
  }

  const saved = r.outcome !== 'pending';
  const phone = r.phone_last4 ? (
    <RevealControl
      field="phone"
      masked={`Mobile ending ${r.phone_last4}`}
      disabled={offline}
      reveal={reveal}
    />
  ) : null;

  async function save() {
    if (!pick) return;
    setSaving(true);
    setFailed(false);
    try {
      const trimmed = note.trim();
      await onSave(
        { outcome: pick, ...(trimmed ? { outcome_note: trimmed } : {}) },
        `${title}: ${OUTCOME_LABEL[pick]}`,
      );
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  let body;
  if (saved) {
    const outcome = r.outcome as Outcome;
    const negative = outcome !== 'confirmed';
    body = (
      <>
        {negative || kept ? phone : null}
        <span className={styles.small}>{outcomeLine(outcome, r.contacted)}</span>
        {negative ? (
          <span className={styles.cap}>
            {`Makes "Request more" available. The professional reads: "${VERIFICATION_REASON_TEXT[OUTCOME_CODE[outcome]]}"`}
          </span>
        ) : kept ? (
          <span className={styles.cap}>Contact details are kept until the final decision.</span>
        ) : null}
      </>
    );
  } else if (open) {
    body = (
      <>
        {phone}
        <fieldset className={styles.ctl} aria-label={`${title} outcome`}>
          {failed ? <Banner tone="danger" urgent title={OUTCOME_FAILED} /> : null}
          {(Object.keys(OUTCOME_LABEL) as Outcome[]).map((o) => (
            <RadioRow
              key={o}
              name={`${title}-outcome`}
              value={o}
              label={OUTCOME_LABEL[o]}
              checked={pick === o}
              disabled={offline || saving}
              onChange={() => setPick(o)}
            />
          ))}
          <div className={styles.stretch}>
            <Field
              label="Outcome note (staff only, optional)"
              value={note}
              maxLength={500}
              placeholder="Outcome only, never what was said"
              disabled={offline}
              readOnly={saving}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={saving}
            loadingLabel="Saving"
            disabled={offline || !pick}
            onClick={() => void save()}
          >
            Save
          </Button>
        </fieldset>
      </>
    );
  } else {
    body = (
      <>
        {phone}
        <span className={styles.cap}>Outcome not recorded</span>
      </>
    );
  }

  return (
    <CheckRow
      title={title}
      sub={[r.name, r.relation].filter(Boolean).join(' · ')}
      selected={open}
      onSelect={onSelect}
    >
      {body}
    </CheckRow>
  );
}
