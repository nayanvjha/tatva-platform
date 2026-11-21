import { AdminCatalogueIngestReport } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import styles from '../../catalogue.module.css';
import { CatalogueWrite } from '../../CatalogueWrite';
import { PageHeader } from '@/components/admin/PageHeader';
import { adminGet } from '@/lib/admin-api';
import { shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  CATALOGUE_IMPORTS_PATH,
  FIELD_LABEL,
  IMAGE_REASON_LABEL,
  IMAGE_STATUS_LABEL,
  INGEST_ERROR_LABEL,
  INGEST_STATUS_LABEL,
  ingestCounts,
  ingestErrorCsv,
  productPath,
  ROW_OUTCOME_LABEL,
} from '@/lib/catalogue-model';

export const metadata: Metadata = { title: 'Catalogue import' };

/**
 * EC-A-04 report (EC-005): one import with its state, counts, every row (OK, with notes, not
 * imported, already in the catalogue) with the field and the fix, every photo and why it was or
 * was not fetched, the error report to download, and "Run again" or "Cancel". Photo addresses are
 * shown as text and never linked.
 */
export default async function CatalogueImportPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireStaff();
  const { id } = await params;
  const res = await adminGet(
    `/studio/catalogue/ingest/${encodeURIComponent(id)}`,
    AdminCatalogueIngestReport,
  );
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok && res.status === 404) notFound();
  if (!res.ok) return <p role="alert">We couldn&apos;t load this import. Reload to try again.</p>;
  const { job, rows, images } = res.data;
  const canAct = me.role !== 'support';
  const problems = rows.filter((r) => r.messages.length > 0);
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue / Imports"
        title={job.kind === 'sheet' ? (job.file_name ?? 'Sheet import') : 'Feed import'}
        description={<Link href={CATALOGUE_IMPORTS_PATH}>Back to imports</Link>}
      />
      <section aria-label="Summary" className={styles.form}>
        <p>
          <strong>{INGEST_STATUS_LABEL[job.status]}</strong>
          {job.dry_run ? '. A check: nothing is written.' : '.'} Source: {job.source_name}
          {job.supplier_name ? ` (${job.supplier_name})` : ''}. Started {shortDate(job.created_at)},
          attempt {job.attempts}.
        </p>
        {job.feed_url ? <p className={styles.help}>Feed address: {job.feed_url}</p> : null}
        {job.error_code ? (
          <p role="alert">
            {INGEST_ERROR_LABEL[job.error_code]}
            {job.error_detail ? ` ${job.error_detail}` : ''}
          </p>
        ) : null}
        <p>{ingestCounts(job)}.</p>
        <p className={styles.help}>
          {job.dry_run ? 'Would create' : 'Created'} {job.products_created}{' '}
          {job.products_created === 1 ? 'product' : 'products'} with {job.variants_created}{' '}
          {job.variants_created === 1 ? 'size' : 'sizes'} and {job.prices_added}{' '}
          {job.prices_added === 1 ? 'price' : 'prices'}, all waiting in the review queue. Photos:{' '}
          {job.images_stored} stored, {job.images_pending} waiting, {job.images_refused} not
          fetched, {job.images_failed} failed.
        </p>
        <div className={styles.actions}>
          {job.can_retry ? (
            <CatalogueWrite
              canAct={canAct}
              label={job.dry_run && job.status === 'completed' ? 'Run it for real' : 'Run again'}
              title="Run this import again"
              body="The row report is replaced. Products already written stay in review and are reported as already in the catalogue."
              method="POST"
              path={`/studio/catalogue/ingest/${job.id}/retry`}
              response="ingestJob"
              variant="primary"
              fixed={job.dry_run && job.status === 'completed' ? { dry_run: false } : {}}
            />
          ) : null}
          {job.can_cancel ? (
            <CatalogueWrite
              canAct={canAct}
              label="Cancel"
              title="Cancel this import"
              body="It stops before the next product or photo. Products already written stay in review."
              method="POST"
              path={`/studio/catalogue/ingest/${job.id}/cancel`}
              response="ingestJob"
              destructive
            />
          ) : null}
          {problems.length ? (
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(ingestErrorCsv(problems))}`}
              download={`import-${job.id.slice(0, 8)}-report.csv`}
            >
              Download the error report
            </a>
          ) : null}
        </div>
      </section>
      <h2>Rows</h2>
      {rows.length === 0 ? <p>No rows read yet.</p> : null}
      {rows.length ? (
        <table className={styles.table} aria-label="Rows">
          <thead>
            <tr>
              <th scope="col">Row</th>
              <th scope="col">Result</th>
              <th scope="col">Product</th>
              <th scope="col">Notes and fixes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.row}>
                <td>{r.row}</td>
                <td>{ROW_OUTCOME_LABEL[r.outcome]}</td>
                <td>
                  {r.product_id ? (
                    <Link href={productPath(r.product_id)}>{r.product_name ?? 'Product'}</Link>
                  ) : (
                    (r.product_name ?? '')
                  )}
                  {r.matched_product_id ? (
                    <>
                      {' '}
                      (<Link href={productPath(r.matched_product_id)}>the matching product</Link>)
                    </>
                  ) : null}
                </td>
                <td>
                  {r.messages.map((m, i) => (
                    <div key={i}>
                      {m.severity === 'error' ? 'Problem' : 'Note'},{' '}
                      {FIELD_LABEL[m.field] ?? m.field}: {m.message}
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <h2>Photos</h2>
      {images.length === 0 ? <p>No photo addresses in this import.</p> : null}
      {images.length ? (
        <table className={styles.table} aria-label="Photos">
          <thead>
            <tr>
              <th scope="col">Row</th>
              <th scope="col">Address</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {images.map((i) => (
              <tr key={i.id}>
                <td>{i.row}</td>
                <td>{i.url}</td>
                <td>
                  {IMAGE_STATUS_LABEL[i.status]}
                  {i.reason ? `: ${IMAGE_REASON_LABEL[i.reason]}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
