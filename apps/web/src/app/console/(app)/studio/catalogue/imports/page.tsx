import { AdminCatalogueIngestJobList, AdminCatalogueSourceList } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '../catalogue.module.css';
import { CatalogueLinks } from '../CatalogueLinks';
import { IngestForm } from './IngestForm';
import { PageHeader } from '@/components/admin/PageHeader';
import { adminGet } from '@/lib/admin-api';
import { shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  CATALOGUE_IMPORTS_PATH,
  importPath,
  INGEST_STATUS_LABEL,
  ingestCounts,
} from '@/lib/catalogue-model';

export const metadata: Metadata = { title: 'Catalogue imports' };

/**
 * EC-A-04 (EC-005, D-EC-05): start a supplier sheet or feed import, and the import history with
 * each import's source, state, rows and photos. Imported products wait in the review queue.
 */
export default async function CatalogueImportsPage() {
  const me = await requireStaff();
  const [res, src] = await Promise.all([
    adminGet('/studio/catalogue/ingest', AdminCatalogueIngestJobList),
    adminGet('/studio/catalogue/sources', AdminCatalogueSourceList),
  ]);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const jobs = res.ok ? res.data.data : [];
  const sources = (src.ok ? src.data.data : [])
    .filter((s) => s.kind !== 'tatva_own')
    .map((s) => ({
      id: s.id,
      name: s.name,
      permission_on_file: s.permission_on_file,
      fetch_base_url: s.fetch_base_url,
    }));
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue"
        title="Imports"
        description={<CatalogueLinks here={CATALOGUE_IMPORTS_PATH} />}
      />
      <IngestForm canAct={me.role !== 'support'} sources={sources} />
      <h2>Import history</h2>
      {!res.ok ? <p role="alert">We couldn&apos;t load the imports. Reload to try again.</p> : null}
      {res.ok && jobs.length === 0 ? <p>No imports yet.</p> : null}
      {jobs.length ? (
        <table className={styles.table} aria-label="Import history">
          <thead>
            <tr>
              <th scope="col">Started</th>
              <th scope="col">Source</th>
              <th scope="col">What</th>
              <th scope="col">State</th>
              <th scope="col">Rows</th>
              <th scope="col">Photos</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id}>
                <td>
                  <Link href={importPath(j.id)}>{shortDate(j.created_at)}</Link>
                </td>
                <td>{j.source_name}</td>
                <td>
                  {j.kind === 'sheet' ? (j.file_name ?? 'Sheet') : 'Feed'}
                  {j.dry_run ? ' (check only)' : ''}
                </td>
                <td>{INGEST_STATUS_LABEL[j.status]}</td>
                <td>{ingestCounts(j)}</td>
                <td>
                  {j.images_stored} stored, {j.images_pending} waiting, {j.images_refused} not
                  fetched, {j.images_failed} failed
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
