import { LibraryLicenceList, LibrarySourceList } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader } from '@/components/admin/PageHeader';
import styles from '@/components/admin/console.module.css';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { LIBRARY_PATH, licencesText, SOURCES_PATH, sourcesText } from '@/lib/library-model';
import { licenceColumns, sourceColumns } from '../columns';
import { AddLicence, AddSource, EditLicence, StartImport } from '../LibraryDialogs';

export const metadata: Metadata = { title: 'Sources and licences' };

/**
 * ADM-32 Sources and licences (TC3.5; D-TC-55): two tables with their create forms. A licence's
 * terms never change once saved; only its end date (earlier), review date and takedown contact
 * may be edited (D-TC-41). The import form is for Super admins (J-36, D-TC-51).
 */
export default async function LibrarySourcesPage() {
  const me = await requireStaff();
  const canAct = me.role !== 'support';
  const [sources, licences] = await Promise.all([
    adminGet('/studio/library/sources', LibrarySourceList),
    adminGet('/studio/library/licences', LibraryLicenceList),
  ]);
  if (!sources.ok && sources.status === 401) await signInAgain(sources.ended ?? null);
  const sourceRows = sources.ok ? sources.data.data : [];
  const licenceRows = licences.ok ? licences.data.data : [];
  const byId = new Map(sourceRows.map((s) => [s.id, s]));

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            Platform / <Link href={LIBRARY_PATH}>Library</Link>
          </>
        }
        title="Sources and licences"
        actions={
          <StartImport
            canImport={me.role === 'super_admin'}
            sources={sourceRows}
            licences={licenceRows}
          />
        }
      />
      <div className={styles.stack}>
        <section className={styles.stack} aria-labelledby="sources-title">
          <div className={styles.regionHead}>
            <h2 id="sources-title" className="t-title-3">
              Sources
            </h2>
            <AddSource canAct={canAct} />
          </div>
          <DataTable
            caption="Library sources"
            columns={sourceColumns(null)}
            rows={sourceRows}
            rowKey={(s) => s.id}
            state={sources.ok ? 'ready' : 'error'}
            resultCount={sources.ok ? sourcesText(sourceRows.length) : null}
            empty={{ kind: 'cleared', title: 'No sources yet.', line: 'Add the first one.' }}
            error={loadFailed("We couldn't load the sources.", SOURCES_PATH)}
          />
        </section>
        <section className={styles.stack} aria-labelledby="licences-title">
          <div className={styles.regionHead}>
            <h2 id="licences-title" className="t-title-3">
              Licences
            </h2>
            <AddLicence canAct={canAct} sources={sourceRows} />
          </div>
          <DataTable
            caption="Library licences"
            columns={licenceColumns(
              byId,
              canAct ? (l) => <EditLicence licence={l} canAct /> : null,
            )}
            rows={licenceRows}
            rowKey={(l) => l.id}
            state={licences.ok ? 'ready' : 'error'}
            resultCount={licences.ok ? licencesText(licenceRows.length) : null}
            empty={{
              kind: 'cleared',
              title: 'No licences yet.',
              line: 'Add a source first, then its licence.',
            }}
            error={loadFailed("We couldn't load the licences.", SOURCES_PATH)}
          />
        </section>
      </div>
    </>
  );
}
