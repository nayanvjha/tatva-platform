import { AdminCatalogueRights } from '@tatva/contracts';
import type { Metadata } from 'next';
import styles from '../catalogue.module.css';
import { CatalogueLinks } from '../CatalogueLinks';
import { CatalogueWrite } from '../CatalogueWrite';
import { PageHeader } from '@/components/admin/PageHeader';
import { adminGet } from '@/lib/admin-api';
import { shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { CATALOGUE_RIGHTS_PATH, RIGHTS_STATE_LABEL } from '@/lib/catalogue-model';

export const metadata: Metadata = { title: 'Catalogue rights' };

/**
 * EC-A-05 (EC-005, D-EC-05): every written permission with its end date, what depends on it
 * (products, approved products, photos) and its removal terms. Products leave members at once when
 * a permission ends (checked on every read); photos held under an ended or revoked permission are
 * removed here.
 */
export default async function CatalogueRightsPage() {
  const me = await requireStaff();
  const res = await adminGet('/studio/catalogue/rights', AdminCatalogueRights);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  const canAct = me.role !== 'support';
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue"
        title="Rights and end dates"
        description={<CatalogueLinks here={CATALOGUE_RIGHTS_PATH} />}
      />
      <p className={styles.help}>
        A permission &quot;ends soon&quot; within {res.ok ? res.data.expiring_within_days : 30} days
        of its end date. When it ends or is revoked, its products stop showing to members at once.
      </p>
      {!res.ok ? (
        <p role="alert">We couldn&apos;t load the permissions. Reload to try again.</p>
      ) : null}
      {res.ok && rows.length === 0 ? (
        <p>Not set up yet: no written permission is on file. Record one on the Sources page.</p>
      ) : null}
      {rows.length ? (
        <table className={styles.table} aria-label="Permissions">
          <thead>
            <tr>
              <th scope="col">Source</th>
              <th scope="col">State</th>
              <th scope="col">Given and ends</th>
              <th scope="col">Products</th>
              <th scope="col">Photos</th>
              <th scope="col">Removal terms</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.permission_id}>
                <td>
                  {r.source_name}
                  {r.supplier_name ? `, ${r.supplier_name}` : ''}
                </td>
                <td>
                  {RIGHTS_STATE_LABEL[r.state]}
                  {r.state === 'expiring' && r.days_left !== null
                    ? ` (${r.days_left} ${r.days_left === 1 ? 'day' : 'days'} left)`
                    : ''}
                </td>
                <td>
                  {shortDate(r.granted_on)}
                  {r.expires_on ? ` to ${shortDate(r.expires_on)}` : ', no end date'}
                </td>
                <td>
                  {r.products} ({r.approved_products} approved)
                </td>
                <td>{r.images}</td>
                <td>{r.removal_terms ?? 'None recorded'}</td>
                <td>
                  {(r.state === 'expired' || r.state === 'revoked') && r.images > 0 ? (
                    <CatalogueWrite
                      canAct={canAct}
                      label="Remove photos"
                      title="Remove the photos held under this permission"
                      body="They leave every product at once. The files are kept for the audit trail."
                      method="POST"
                      path={`/studio/catalogue/permissions/${r.permission_id}/remove-images`}
                      response="imagesRemoved"
                      destructive
                    />
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
