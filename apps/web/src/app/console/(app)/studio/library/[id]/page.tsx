import { AdminStudioCategoryList, LibraryAssetDetail, LibraryLicenceList } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import styles from '@/components/admin/console.module.css';
import { DataTable } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { assetHref, KIND_LABEL, LIBRARY_PATH } from '@/lib/library-model';
import { Facts, ReferenceText, RightsPanel } from '../AssetParts';
import { assetTitle, eventColumns, LibraryStatusPill } from '../columns';
import {
  AssetImage,
  AssetMoves,
  ClearDuplicate,
  EditDetails,
  Relink,
  UploadPhoto,
} from '../LibraryDialogs';

export const metadata: Metadata = { title: 'Library asset' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * ADM-31 Library asset (TC3.5; D-TC-55): the photo at display size behind an audited signed link,
 * or a research reference's link as plain text (never loaded, never an image, D-TC-57); the rights
 * panel; the details form; the upload; the moves the graph allows, with refusals item by item;
 * the duplicate mark; and the history.
 */
export default async function LibraryAssetPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireStaff();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const canAct = me.role !== 'support';
  const [res, cats, licences] = await Promise.all([
    adminGet(`/studio/library/assets/${id}`, LibraryAssetDetail),
    adminGet('/studio/categories', AdminStudioCategoryList),
    adminGet('/studio/library/licences', LibraryLicenceList),
  ]);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok && res.status === 404) {
    return (
      <PageState
        eyebrow="Platform / Library"
        title="Asset not found"
        link={{ href: LIBRARY_PATH, label: 'Back to the library' }}
        code="LIBRARY_ASSET_NOT_FOUND"
      >
        This asset does not exist. It may have been typed wrong.
      </PageState>
    );
  }
  if (!res.ok) {
    return (
      <PageState
        eyebrow="Platform / Library"
        title="We couldn't load this asset"
        action={{ href: assetHref(id), label: 'Try again' }}
        code={String(res.status)}
      >
        Try again. If it keeps failing, tell the developer the time it happened.
      </PageState>
    );
  }
  const { asset, source, licence, file, events } = res.data;
  const categories = cats.ok ? cats.data.data : [];
  const title = assetTitle(asset);
  const marked = asset.quality !== null && 'duplicate_of' in asset.quality;

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            Platform / <Link href={LIBRARY_PATH}>Library</Link>
          </>
        }
        title={title}
        description={<LibraryStatusPill status={asset.status} />}
        ruled
      />
      <div className={styles.cols}>
        <div className={styles.stack}>
          <section className={styles.region} aria-labelledby="photo-title">
            <h2 id="photo-title" className="t-title-3">
              Photo
            </h2>
            {file ? (
              <AssetImage fileId={file.id} title={title} />
            ) : asset.reference_url ? (
              <ReferenceText url={asset.reference_url} />
            ) : (
              <p className="t-body t-secondary">No photo yet.</p>
            )}
            <span className={styles.actions}>
              <UploadPhoto asset={asset} canAct={canAct} />
            </span>
          </section>
          <section className={styles.region} aria-labelledby="details-title">
            <div className={styles.regionHead}>
              <h2 id="details-title" className="t-title-3">
                Details
              </h2>
              <EditDetails asset={asset} categories={categories} canAct={canAct} />
            </div>
            <Facts
              rows={[
                ['Title', asset.title ?? 'Not set'],
                ['Summary', asset.summary ?? 'Not set'],
                ['Category', categories.find((c) => c.id === asset.category_id)?.name ?? 'Not set'],
                ['Kind', KIND_LABEL[asset.content_kind]],
                ['Creator', asset.original_creator ?? 'Not recorded'],
                ['Published', asset.published_at ? shortDate(asset.published_at) : 'Not yet'],
              ]}
            />
            {asset.research_notes ? <p className="t-body">{asset.research_notes}</p> : null}
          </section>
          <section className={styles.region} aria-labelledby="history-title">
            <h2 id="history-title" className="t-title-3">
              History
            </h2>
            <DataTable
              caption="Asset history"
              columns={eventColumns()}
              rows={events}
              rowKey={(e) => String(e.id)}
              empty={{ kind: 'filtered', title: 'No history yet.' }}
            />
          </section>
        </div>
        <div className={styles.stack}>
          <section className={styles.region} aria-labelledby="moves-title">
            <h2 id="moves-title" className="t-title-3">
              Status
            </h2>
            <AssetMoves asset={asset} canAct={canAct} />
            <Relink
              asset={asset}
              licences={licences.ok ? licences.data.data : []}
              canAct={canAct}
            />
            {marked ? (
              <div>
                <p className="t-body">
                  Marked as a possible duplicate. Approval waits until staff clear the mark.
                </p>
                <ClearDuplicate asset={asset} canAct={canAct} />
              </div>
            ) : null}
          </section>
          <RightsPanel source={source} licence={licence} file={file} />
        </div>
      </div>
    </>
  );
}
