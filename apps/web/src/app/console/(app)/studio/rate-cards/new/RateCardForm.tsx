'use client';

import { AdminRateCard, RATE_CARD_CSV_COLUMNS, type RateCardRowError } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState, type ChangeEvent } from 'react';
import styles from '../../catalogue/catalogue.module.css';
import { Button } from '@/components/ui/Button';
import { Field, TextAreaField } from '@/components/ui/Field';
import { useOnline } from '@/components/ui/useOnline';
import { AdminApiError, adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';
import { cellText } from '@/lib/catalogue-model';
import { RATE_CARD_COPY, rateCardPath } from '@/lib/rate-card-model';

/** The rows a refused file had, with row, column, value (60 characters) and a plain message. */
export function RateCardErrors({ errors }: { errors: readonly RateCardRowError[] }) {
  if (errors.length === 0) return null;
  return (
    <table className={styles.table} aria-label="Rows with problems">
      <thead>
        <tr>
          <th scope="col">Row</th>
          <th scope="col">Column</th>
          <th scope="col">Value</th>
          <th scope="col">Problem</th>
        </tr>
      </thead>
      <tbody>
        {errors.map((e, i) => (
          <tr key={`${e.row}-${e.column}-${i}`}>
            <td>{e.row}</td>
            <td>{e.column}</td>
            <td>{cellText(e.value)}</td>
            <td>{e.message}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const FIELDS = [
  ['title', 'Card title', 'For example the schedule name, edition and city.'],
  ['source_name', 'Source', 'Who publishes the rates.'],
  ['source_url', 'Source link (https)', 'Where staff read the rates. The server never opens it.'],
  ['edition', 'Edition', 'The edition and any correction slips.'],
  ['city_slug', 'City', 'A listed city slug, for example gurugram.'],
  ['effective_date', 'Rates apply from', 'YYYY-MM-DD'],
  ['retrieved_on', 'Read by staff on', 'YYYY-MM-DD, not in the future.'],
  ['review_by', 'Check the source again by', 'YYYY-MM-DD'],
  [
    'band_method',
    'How the low and high rates were set',
    'In words; a second staff member checks it.',
  ],
  [
    'licence_note',
    'Licence and permission',
    'What the source allows; members see nothing until written permission is recorded.',
  ],
] as const;
type Key = (typeof FIELDS)[number][0];

export function RateCardForm({ canAct }: { canAct: boolean }) {
  const router = useRouter();
  const online = useOnline();
  const [values, setValues] = useState<Record<Key, string>>(
    Object.fromEntries(FIELDS.map(([k]) => [k, k === 'city_slug' ? 'gurugram' : ''])) as Record<
      Key,
      string
    >,
  );
  const [csv, setCsv] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<RateCardRowError[]>([]);

  if (!canAct) return <p>{RATE_CARD_COPY.readOnly}</p>;
  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) setCsv(await file.text());
  };
  const missing = FIELDS.some(([k]) => !values[k].trim()) || !csv.trim() || !reason.trim();
  const save = async () => {
    setBusy(true);
    setError(null);
    setRows([]);
    try {
      const out = await adminSend(
        'POST',
        '/studio/rate-cards',
        { ...values, source_kind: 'public_works_schedule', csv },
        AdminRateCard,
        reason.trim(),
      );
      router.push(rateCardPath(out.id));
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'RATE_CARD_INVALID')
        setRows((err.details.rows ?? []) as RateCardRowError[]);
      else setError(writeError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Enter a rate card" className={styles.form}>
      <p className={styles.help}>{RATE_CARD_COPY.members}</p>
      {FIELDS.map(([k, label, helper]) => (
        <Field
          key={k}
          label={label}
          value={values[k]}
          helper={helper}
          onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
        />
      ))}
      <p className={styles.help}>Items, first row: {RATE_CARD_CSV_COLUMNS.join(',')}</p>
      <Field
        label="Choose a CSV file"
        type="file"
        accept=".csv,text/csv"
        onChange={(e) => void choose(e)}
      />
      <TextAreaField
        label="Or paste the items"
        rows={10}
        value={csv}
        onChange={(e) => setCsv(e.target.value)}
        helper="Rates in rupees with up to two decimals. Leave budget_band empty when one rate fits every budget."
      />
      <Field
        label="Reason (required)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        helper="Recorded in the audit log with this card."
      />
      <div className={styles.actions}>
        <Button
          disabled={!online || busy || missing}
          onClick={() => void save()}
          aria-describedby="rate-card-why"
        >
          {busy ? RATE_CARD_COPY.saving : RATE_CARD_COPY.save}
        </Button>
        <span id="rate-card-why" className={styles.help}>
          {!online ? OFFLINE_LINE : missing ? 'Fill every field, the items and a reason first' : ''}
        </span>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      <RateCardErrors errors={rows} />
    </section>
  );
}
