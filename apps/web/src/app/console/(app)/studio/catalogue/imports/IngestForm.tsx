'use client';

import {
  AdminCatalogueIngestJob,
  CATALOGUE_INGEST_FIELDS,
  CatalogueSheetPreview,
  type CatalogueIngestField,
  type CatalogueIngestMapping,
} from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState, type ChangeEvent } from 'react';
import styles from '../catalogue.module.css';
import { ingestRefusal } from '../CatalogueWrite';
import { Button } from '@/components/ui/Button';
import { CheckboxField, Field, SelectField } from '@/components/ui/Field';
import { useOnline } from '@/components/ui/useOnline';
import { AdminApiError, adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';
import { FIELD_LABEL, importPath, INGEST_TEMPLATE_CSV } from '@/lib/catalogue-model';

/** A source the form may offer: not Tatva's own, with whether a permission is on file. */
export interface IngestSourceOption {
  id: string;
  name: string;
  permission_on_file: boolean;
  fetch_base_url: string | null;
}

/** The file's bytes as base64, read in this browser (the server never opens a link in it). */
export async function fileBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function failure(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.code === 'CATALOGUE_INGEST_NOT_PERMITTED') return ingestRefusal(err.details.reason);
    if (err.code === 'CATALOGUE_INGEST_FILE')
      return err.details.reason === 'format'
        ? 'Choose a CSV or Excel (.xlsx) file.'
        : typeof err.details.message === 'string'
          ? err.details.message
          : 'The file could not be read.';
    if (err.code === 'FILE_TOO_LARGE') return 'The file is larger than one import takes.';
    if (err.code === 'RATE_LIMITED') return 'Too many imports this hour. Try again later.';
    if (err.code === 'VALIDATION_FAILED' && err.details.reason === 'column_not_in_sheet')
      return 'A chosen column is not in the sheet. Read the columns again.';
  }
  return writeError(err);
}

/**
 * EC-A-04 start (EC-005, D-EC-05): choose a source with a written permission on file, then either
 * a supplier sheet (CSV or Excel: read the columns, check the suggested mapping, start) or a feed
 * under the source's fetch address. A check (the default) reads and reports every row and writes
 * nothing. Every imported product lands in the review queue.
 */
export function IngestForm({
  canAct,
  sources,
}: {
  canAct: boolean;
  sources: readonly IngestSourceOption[];
}) {
  const router = useRouter();
  const online = useOnline();
  const [mode, setMode] = useState<'sheet' | 'feed'>('sheet');
  const [sourceId, setSourceId] = useState('');
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [preview, setPreview] = useState<CatalogueSheetPreview | null>(null);
  const [mapping, setMapping] = useState<CatalogueIngestMapping>({});
  const [feedUrl, setFeedUrl] = useState('');
  const [city, setCity] = useState('');
  const [observedOn, setObservedOn] = useState('');
  const [dryRun, setDryRun] = useState(true);
  const [reason, setReason] = useState('');
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!canAct)
    return <p>Operations and Super admins start imports. You can read the import history.</p>;
  const permitted = sources.filter((s) => s.permission_on_file);
  const source = sources.find((s) => s.id === sourceId);
  const reasonMissing = reason.trim().length === 0;
  const busy = stage !== null;

  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    setPreview(null);
    setMapping({});
    if (!f) return setFile(null);
    setStage('Reading file');
    setFile({ name: f.name, base64: await fileBase64(f) });
    setStage(null);
  };
  const readColumns = async () => {
    if (!file) return;
    setError(null);
    setStage('Reading the columns');
    try {
      const p = await adminSend(
        'POST',
        '/studio/catalogue/ingest/preview',
        { file_name: file.name, content_base64: file.base64 },
        CatalogueSheetPreview,
        reason.trim(),
      );
      setPreview(p);
      setMapping(p.suggested_mapping);
    } catch (err) {
      setError(failure(err));
    } finally {
      setStage(null);
    }
  };
  const start = async () => {
    setError(null);
    setStage('Starting the import');
    const common = {
      source_id: sourceId,
      dry_run: dryRun,
      ...(city.trim() ? { price_city: city.trim() } : {}),
      ...(observedOn ? { price_observed_on: observedOn } : {}),
    };
    try {
      const job = await adminSend(
        'POST',
        mode === 'sheet' ? '/studio/catalogue/ingest/sheet' : '/studio/catalogue/ingest/feed',
        mode === 'sheet'
          ? { ...common, file_name: file!.name, content_base64: file!.base64, mapping }
          : { ...common, feed_url: feedUrl.trim() },
        AdminCatalogueIngestJob,
        reason.trim(),
      );
      router.push(importPath(job.id));
    } catch (err) {
      setError(failure(err));
      setStage(null);
    }
  };
  const setColumn = (f: CatalogueIngestField, col: string) =>
    setMapping((m) => {
      const next = { ...m };
      if (col) next[f] = col;
      else delete next[f];
      return next;
    });

  const ready =
    !!source?.permission_on_file &&
    !reasonMissing &&
    (mode === 'sheet' ? !!file && !!preview : feedUrl.trim().startsWith('https://'));
  const why = !online
    ? OFFLINE_LINE
    : !source
      ? 'Choose a source first'
      : !source.permission_on_file
        ? 'This source has no written permission on file'
        : reasonMissing
          ? 'Add a reason first'
          : mode === 'sheet' && !preview
            ? 'Read the columns first'
            : '';

  return (
    <section aria-label="Start an import" className={styles.form}>
      <p className={styles.help}>
        Only from a source whose written permission is on file. Nothing is copied from a website.
        Imported products wait in the review queue; nothing is published by an import.{' '}
        <a
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(INGEST_TEMPLATE_CSV)}`}
          download="tatva-catalogue-template.csv"
        >
          Download the sheet template
        </a>
      </p>
      <SelectField label="Source" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
        <option value="">Choose a source</option>
        {sources.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.permission_on_file ? '' : ' (no written permission on file)'}
          </option>
        ))}
      </SelectField>
      {permitted.length === 0 ? (
        <p className={styles.help}>
          Not set up yet: no source has a written permission on file. Record one on the Sources
          page.
        </p>
      ) : null}
      <SelectField
        label="What to import"
        value={mode}
        onChange={(e) => setMode(e.target.value as 'sheet' | 'feed')}
      >
        <option value="sheet">A supplier sheet (CSV or Excel)</option>
        <option value="feed">The supplier&apos;s feed (from their web address)</option>
      </SelectField>
      {mode === 'sheet' ? (
        <>
          <Field
            label="Choose the sheet"
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => void choose(e)}
            helper="Read in this browser and sent to Tatva. Links inside it are never opened by the server, except photo addresses under the supplier's own fetch address when their permission allows."
          />
          <Button
            variant="secondary"
            disabled={!online || busy || !file || reasonMissing}
            onClick={() => void readColumns()}
          >
            Read the columns
          </Button>
        </>
      ) : (
        <Field
          label="Feed address"
          value={feedUrl}
          onChange={(e) => setFeedUrl(e.target.value)}
          helper={
            source?.fetch_base_url
              ? `Must start with ${source.fetch_base_url}`
              : 'The source needs a fetch address and a permission that allows fetching.'
          }
        />
      )}
      {preview ? (
        <section aria-label="Columns and fields" className={styles.form}>
          <p className={styles.help}>
            {preview.rows_total} {preview.rows_total === 1 ? 'row' : 'rows'} found. Check which
            column holds each field.
            {preview.missing.length
              ? ` Still needed: ${preview.missing.map((m) => FIELD_LABEL[m] ?? m).join(', ')}.`
              : ''}
          </p>
          <table className={styles.table} aria-label="First rows of the sheet">
            <thead>
              <tr>
                {preview.headers.map((h, i) => (
                  <th scope="col" key={`${h}-${i}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.sample.map((r, i) => (
                <tr key={i}>
                  {preview.headers.map((_, j) => (
                    <td key={j}>{r[j] ?? ''}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {CATALOGUE_INGEST_FIELDS.map((f) => (
            <SelectField
              key={f}
              label={FIELD_LABEL[f] ?? f}
              value={mapping[f] ?? ''}
              onChange={(e) => setColumn(f, e.target.value)}
            >
              <option value="">No column</option>
              {preview.headers.map((h, i) => (
                <option key={`${h}-${i}`} value={h}>
                  {h}
                </option>
              ))}
            </SelectField>
          ))}
        </section>
      ) : null}
      <Field
        label="Price city (when the sheet has no city column)"
        value={city}
        onChange={(e) => setCity(e.target.value)}
        helper="A city slug, for example bengaluru. A price without its city and date is left out."
      />
      <Field
        label="Prices hold on (when the sheet has no date column)"
        type="date"
        value={observedOn}
        onChange={(e) => setObservedOn(e.target.value)}
      />
      <CheckboxField
        label="Check only: read and report every row, write nothing"
        checked={dryRun}
        onChange={(e) => setDryRun(e.target.checked)}
      />
      <Field
        label="Reason (required)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        helper="Recorded in the audit log with this import."
      />
      <div className={styles.actions}>
        <Button
          disabled={!online || busy || !ready}
          onClick={() => void start()}
          aria-describedby="ingest-why"
        >
          {dryRun ? 'Start the check' : 'Start the import'}
        </Button>
        <span id="ingest-why" className={styles.help}>
          {why}
        </span>
      </div>
      <p role="status" aria-live="polite">
        {stage ?? ''}
      </p>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
