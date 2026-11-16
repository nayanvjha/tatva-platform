'use client';

import {
  CATALOGUE_IMPORT_COLUMNS,
  CatalogueImportResult,
  type CatalogueImportKind,
  type CatalogueImportRowError,
} from '@tatva/contracts';
import { useState, type ChangeEvent } from 'react';
import styles from '../catalogue.module.css';
import { Button } from '@/components/ui/Button';
import { Field, SelectField, TextAreaField } from '@/components/ui/Field';
import { useOnline } from '@/components/ui/useOnline';
import { AdminApiError, adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';
import { cellText, IMPORT_COPY, IMPORT_STAGES, importGate, sha256Hex } from '@/lib/catalogue-model';

type Stage = keyof typeof IMPORT_STAGES | null;

/** The table of rows with problems: row, column, value (60 characters) and a plain message. */
export function ImportErrors({ errors }: { errors: readonly CatalogueImportRowError[] }) {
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

export function ImportForm({ canAct }: { canAct: boolean }) {
  const online = useOnline();
  const [kind, setKind] = useState<CatalogueImportKind>('products');
  const [csv, setCsv] = useState('');
  const [sha, setSha] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [stage, setStage] = useState<Stage>(null);
  const [check, setCheck] = useState<CatalogueImportResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<CatalogueImportRowError[]>([]);

  const setText = async (text: string) => {
    setCsv(text);
    setSha(text ? await sha256Hex(text) : null);
  };
  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStage('reading');
    await setText(await file.text());
    setStage(null);
  };
  const gate = importGate(check, sha, kind);
  const busy = stage !== null;
  const send = async (dry: boolean) => {
    setError(null);
    setMessage(null);
    setStage(dry ? 'checking' : 'writing');
    try {
      const out = await adminSend(
        'POST',
        '/studio/catalogue/import',
        { kind, csv, dry_run: dry },
        CatalogueImportResult,
        reason.trim(),
      );
      setRows(out.errors);
      if (dry) {
        setCheck(out);
        setMessage(
          out.errors.length
            ? IMPORT_COPY.problems(out.rows_failed || 1)
            : IMPORT_COPY.clean(out.rows_total),
        );
      } else {
        setCheck(null);
        setMessage(IMPORT_COPY.written(out.rows_ok));
      }
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'CATALOGUE_IMPORT_INVALID') {
        const list = (err.details.rows ?? []) as CatalogueImportRowError[];
        setRows(list);
        setCheck(null);
        setMessage(IMPORT_COPY.problems(list.length));
      } else setError(writeError(err));
    } finally {
      setStage(null);
    }
  };

  if (!canAct)
    return <p>Operations and Super admins import catalogue files. You can read the catalogue.</p>;
  const reasonMissing = reason.trim().length === 0;
  return (
    <section aria-label="Import a file" className={styles.form}>
      <SelectField
        label="File kind"
        value={kind}
        onChange={(e) => {
          setKind(e.target.value as CatalogueImportKind);
          setCheck(null);
        }}
      >
        <option value="products">Products and sizes</option>
        <option value="prices">Prices (staff only; members see no price before SD-12)</option>
      </SelectField>
      <p className={styles.help}>First row: {CATALOGUE_IMPORT_COLUMNS[kind].join(',')}</p>
      <Field
        label="Choose a CSV file"
        type="file"
        accept=".csv,text/csv"
        onChange={(e) => void choose(e)}
      />
      <TextAreaField
        label="Or paste the file"
        rows={10}
        value={csv}
        onChange={(e) => void setText(e.target.value)}
        helper="The file is read in this browser and sent as text. The server never opens a link in it."
      />
      <Field
        label="Reason (required)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        helper="Recorded in the audit log with this import."
      />
      <div className={styles.actions}>
        <Button
          variant="secondary"
          disabled={!online || busy || !csv || reasonMissing}
          onClick={() => void send(true)}
        >
          {IMPORT_COPY.check}
        </Button>
        <Button
          disabled={!online || busy || !gate.ready || reasonMissing}
          onClick={() => void send(false)}
          aria-describedby="import-why"
        >
          {IMPORT_COPY.import}
        </Button>
        <span id="import-why" className={styles.help}>
          {!online ? OFFLINE_LINE : reasonMissing ? 'Add a reason first' : (gate.why ?? '')}
        </span>
      </div>
      <p role="status" aria-live="polite">
        {stage ? IMPORT_STAGES[stage] : (message ?? '')}
      </p>
      {error ? <p role="alert">{error}</p> : null}
      <ImportErrors errors={rows} />
    </section>
  );
}
