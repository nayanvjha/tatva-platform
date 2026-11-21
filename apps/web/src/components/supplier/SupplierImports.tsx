'use client';

import type {
  AdminCatalogueIngestJob,
  AdminCatalogueIngestJobList,
  AdminCatalogueIngestReport,
  AdminCatalogueIngestRow,
  CatalogueSheetPreview,
  SupplierSourceList,
} from '@tatva/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { CheckboxField, SelectField } from '@/components/ui/Field';
import {
  FIELD_LABEL,
  INGEST_ERROR_LABEL,
  INGEST_STATUS_LABEL,
  INGEST_TEMPLATE_CSV,
  ROW_OUTCOME_LABEL,
} from '@/lib/catalogue-model';
import { SUPPLIER_COPY as C } from './copy';
import { SUPPLIER_IMPORTS_PATH, supplierImportPath } from './paths';
import {
  fileBase64,
  previewSheet,
  runImport,
  startImport,
  supplierError,
  supplierImport,
  supplierImports,
  supplierSources,
} from './supplier-client';
import { LoadState, useSupplierRead } from './SupplierViews';
import styles from './supplier.module.css';

const shortDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const busyStatus = (s: AdminCatalogueIngestJob['status']) =>
  s === 'queued' || s === 'running' || s === 'waiting_rate_limit';

// EC-SU-03 upload --------------------------------------------------------------------------------

export function SupplierUploadView() {
  const router = useRouter();
  const [sources, reloadSources] = useSupplierRead(supplierSources);
  const [sourceId, setSourceId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [preview, setPreview] = useState<CatalogueSheetPreview | null>(null);
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const firstPermitted =
    sources.kind === 'ok' ? (sources.data.data.find((s) => s.permitted)?.id ?? '') : '';
  const chosenSource = sourceId || firstPermitted;

  const read = async () => {
    if (!file) return setError(C.upload.needFile);
    setBusy(C.upload.reading);
    setError(null);
    const b64 = await fileBase64(file);
    const r = await previewSheet({ file_name: file.name, content_base64: b64 });
    setBusy(null);
    if (!r.ok) return setError(supplierError(r));
    setContent(b64);
    setPreview(r.data);
  };

  const start = async () => {
    if (!file || !content || !preview) return setError(C.upload.needFile);
    if (!rights) return setError(C.upload.needRights);
    setBusy(C.upload.starting);
    setError(null);
    const r = await startImport({
      source_id: chosenSource,
      file_name: file.name,
      content_base64: content,
      dry_run: true,
      rights_confirmed: true,
    });
    setBusy(null);
    if (!r.ok) return setError(supplierError(r));
    router.push(supplierImportPath(r.data.id));
  };

  return (
    <>
      <header className={styles.header}>
        <h1 className="t-title-1">{C.upload.title}</h1>
        <p className={styles.lede}>{C.upload.lede}</p>
        <p>
          <a
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(INGEST_TEMPLATE_CSV)}`}
            download="tatva-product-sheet-template.csv"
          >
            {C.upload.template}
          </a>
        </p>
      </header>
      <LoadState state={sources} retry={reloadSources}>
        {(list: SupplierSourceList) => {
          const permitted = list.data.filter((s) => s.permitted);
          if (permitted.length === 0) return <p className={styles.help}>{C.upload.noSource}</p>;
          return (
            <div className={styles.form}>
              <SelectField
                label={C.upload.source}
                value={chosenSource}
                onChange={(e) => setSourceId(e.target.value)}
              >
                {permitted.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </SelectField>
              <label className={styles.section}>
                <span>{C.upload.file}</span>
                <input
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(e) => {
                    setFile(e.target.files?.[0] ?? null);
                    setPreview(null);
                    setContent(null);
                  }}
                />
              </label>
              <div className={styles.actions}>
                <Button
                  variant="secondary"
                  onClick={() => void read()}
                  loading={busy === C.upload.reading}
                  loadingLabel={C.upload.reading}
                >
                  {C.upload.read}
                </Button>
              </div>
              {preview ? (
                <section className={styles.section} aria-label={C.upload.columns}>
                  <p>{C.upload.rows(preview.rows_total)}</p>
                  <p className={styles.meta}>
                    {C.upload.columns}: {preview.headers.join(', ')}
                  </p>
                  {preview.missing.length ? (
                    <p role="alert">
                      {C.upload.missing(preview.missing.map((m) => FIELD_LABEL[m] ?? m).join(', '))}
                    </p>
                  ) : null}
                </section>
              ) : null}
              <CheckboxField
                label={C.upload.rights}
                helper={C.upload.rightsHelp}
                checked={rights}
                onChange={(e) => setRights(e.target.checked)}
              />
              <p className={styles.help}>{C.upload.checkHelp}</p>
              {error ? <p role="alert">{error}</p> : null}
              <div className={styles.actions}>
                <Button
                  disabled={!preview || !rights || preview.missing.length > 0}
                  onInactiveClick={() =>
                    setError(!preview ? C.upload.needFile : C.upload.needRights)
                  }
                  onClick={() => void start()}
                  loading={busy === C.upload.starting}
                  loadingLabel={C.upload.starting}
                >
                  {C.upload.start}
                </Button>
              </div>
            </div>
          );
        }}
      </LoadState>
    </>
  );
}

// Uploads list -----------------------------------------------------------------------------------

function JobLine({ j }: { j: AdminCatalogueIngestJob }) {
  return (
    <span className={styles.meta}>
      {j.dry_run ? C.imports.check : C.imports.real} · {shortDay(j.created_at)} ·{' '}
      {busyStatus(j.status) && j.rows_total
        ? C.imports.checking(
            j.rows_ok + j.rows_warned + j.rows_failed + j.rows_duplicate,
            j.rows_total,
          )
        : INGEST_STATUS_LABEL[j.status]}
    </span>
  );
}

export function SupplierImportsView() {
  const [state, reload] = useSupplierRead(supplierImports);
  return (
    <>
      <header className={styles.header}>
        <h1 className="t-title-1">{C.imports.title}</h1>
      </header>
      <LoadState state={state} retry={reload}>
        {(list: AdminCatalogueIngestJobList) =>
          list.data.length === 0 ? (
            <p>{C.imports.empty}</p>
          ) : (
            <ul className={styles.list}>
              {list.data.map((j) => (
                <li key={j.id} className={styles.row}>
                  <Link href={supplierImportPath(j.id)}>{j.file_name ?? C.imports.report}</Link>
                  <JobLine j={j} />
                </li>
              ))}
            </ul>
          )
        }
      </LoadState>
    </>
  );
}

// EC-SU-04 results -------------------------------------------------------------------------------

/** "Download the rows with problems" (spec 6.12): row, outcome, field and message. */
export function problemsCsv(rows: readonly AdminCatalogueIngestRow[]): string {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = ['Row,Outcome,Product,Field,Problem'];
  for (const r of rows.filter((x) => x.outcome !== 'ok'))
    for (const m of r.messages.length ? r.messages : [null])
      lines.push(
        [
          String(r.row),
          ROW_OUTCOME_LABEL[r.outcome],
          r.product_name ?? '',
          m ? (FIELD_LABEL[m.field] ?? m.field) : '',
          m ? m.message : '',
        ]
          .map(cell)
          .join(','),
      );
  return lines.join('\n');
}

export function SupplierImportView({ id }: { id: string }) {
  const read = useCallback(() => supplierImport(id), [id]);
  const [state, reload] = useSupplierRead(read);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = state.kind === 'ok' && busyStatus(state.data.job.status);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(reload, 3_000);
    return () => clearInterval(t);
  }, [running, reload]);

  const run = async () => {
    setBusy(true);
    setError(null);
    const r = await runImport(id);
    setBusy(false);
    if (!r.ok) return setError(supplierError(r));
    reload();
  };

  return (
    <>
      <p>
        <Link href={SUPPLIER_IMPORTS_PATH}>{C.imports.back}</Link>
      </p>
      <LoadState state={state} retry={reload}>
        {(rep: AdminCatalogueIngestReport) => {
          const j = rep.job;
          const problems = rep.rows.filter((r) => r.outcome !== 'ok');
          return (
            <>
              <header className={styles.header}>
                <h1 className="t-title-1">{j.file_name ?? C.imports.report}</h1>
                <JobLine j={j} />
                {j.error_code ? <p role="alert">{INGEST_ERROR_LABEL[j.error_code]}</p> : null}
              </header>
              <section className={styles.section} aria-label={C.imports.report}>
                <p role="status">
                  {[
                    C.imports.rowsOk(j.rows_ok),
                    C.imports.rowsWarned(j.rows_warned),
                    C.imports.rowsFailed(j.rows_failed),
                    C.imports.rowsDuplicate(j.rows_duplicate),
                  ].join(' · ')}
                </p>
                {!j.dry_run ? <p>{C.imports.created(j.products_created)}</p> : null}
                {j.can_retry ? (
                  <div className={styles.section}>
                    <p className={styles.help}>{C.imports.runHelp}</p>
                    {error ? <p role="alert">{error}</p> : null}
                    <div className={styles.actions}>
                      <Button
                        onClick={() => void run()}
                        loading={busy}
                        loadingLabel={C.imports.running}
                      >
                        {C.imports.run}
                      </Button>
                    </div>
                  </div>
                ) : null}
                {problems.length ? (
                  <p>
                    <a
                      href={`data:text/csv;charset=utf-8,${encodeURIComponent(problemsCsv(rep.rows))}`}
                      download="rows-with-problems.csv"
                    >
                      {C.imports.problemsCsv}
                    </a>
                  </p>
                ) : null}
              </section>
              {rep.rows.length === 0 ? (
                <p className={styles.meta}>{C.imports.noRows}</p>
              ) : (
                <ul className={styles.list}>
                  {rep.rows.map((r) => (
                    <li key={r.row} className={styles.row}>
                      <div className={styles.rowTop}>
                        <strong>
                          {C.imports.rowTitle(r.row)}
                          {r.product_name ? `: ${r.product_name}` : ''}
                        </strong>
                        <span className={styles.badge}>{ROW_OUTCOME_LABEL[r.outcome]}</span>
                      </div>
                      {r.messages.map((m, i) => (
                        <span key={i} className={styles.meta}>
                          {FIELD_LABEL[m.field] ?? m.field}: {m.message}
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </>
          );
        }}
      </LoadState>
    </>
  );
}
