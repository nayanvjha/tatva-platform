'use client';

import type { CoaCheck, CoaCheckResult } from '@tatva/contracts';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { longDate } from '@/lib/admin-list';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { Banner } from '../ui/Status';
import { SAVE_FAILED } from './copy';
import { Fact, RadioRow } from './Parts';
import styles from './verification.module.css';

/** The Council of Architecture's public site (the register search lives there; D-P7-88 REVIEW). */
export const COA_REGISTER_URL = 'https://www.coa.gov.in/';

export const COA_LABEL: Readonly<Record<CoaCheckResult, string>> = {
  match: 'Match',
  not_found: 'Not found',
  name_mismatch: 'Name mismatch',
};

/** Today in India time as YYYY-MM-DD (the "Checked on" default and its latest allowed day). */
export function todayIst(now = Date.now()): string {
  return new Date(now + 330 * 60_000).toISOString().slice(0, 10);
}

/** "Checked Sat 3 Oct 2026: match". */
export function coaSavedLine(result: CoaCheckResult, checkedOn: string): string {
  return `Checked ${longDate(`${checkedOn}T06:30:00Z`)}: ${COA_LABEL[result].toLowerCase()}`;
}

/**
 * The COA group (ADM-24 "Council of Architecture", architects only, MVP-D-059): the number from
 * the profile, "Open COA register" (new tab), the result as Match, Not found or Name mismatch,
 * "Checked on" (never a future day) and "Record check". Once recorded it reads as one line.
 */
export function CoaCheckGroup({
  number,
  saved,
  offline = false,
  onRecord,
}: {
  number: string | null;
  saved: { result: CoaCheckResult; checked_on: string } | null;
  offline?: boolean;
  onRecord: (body: CoaCheck, reason: string) => Promise<void>;
}) {
  const [result, setResult] = useState<CoaCheckResult | null>(null);
  const [day, setDay] = useState(todayIst());
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const today = todayIst();

  async function record() {
    if (!result || !day || day > today) return;
    setSaving(true);
    setFailed(false);
    try {
      await onRecord({ result, checked_on: day }, `COA check: ${COA_LABEL[result]}`);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.ctl}>
      <Fact label="Registration number">{number ?? 'Not added on the profile'}</Fact>
      <a
        className={styles.link}
        href={COA_REGISTER_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Open COA register, opens in a new tab"
      >
        Open COA register
        <ExternalLink size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      </a>
      {saved ? (
        <span className={styles.small}>{coaSavedLine(saved.result, saved.checked_on)}</span>
      ) : (
        <>
          {failed ? <Banner tone="danger" urgent title={SAVE_FAILED} /> : null}
          <fieldset className={styles.ctl} aria-label="COA result">
            {(Object.keys(COA_LABEL) as CoaCheckResult[]).map((r) => (
              <RadioRow
                key={r}
                name="coa-result"
                value={r}
                label={COA_LABEL[r]}
                checked={result === r}
                disabled={offline || saving}
                onChange={() => setResult(r)}
              />
            ))}
          </fieldset>
          <Field
            label="Checked on"
            type="date"
            value={day}
            max={today}
            disabled={offline}
            readOnly={saving}
            onChange={(e) => setDay(e.target.value)}
          />
          <Button
            variant="secondary"
            size="sm"
            loading={saving}
            loadingLabel="Saving"
            disabled={offline || !result || !day || day > today}
            onClick={() => void record()}
          >
            Record check
          </Button>
        </>
      )}
    </div>
  );
}
