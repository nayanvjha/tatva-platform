import { AdminDesignAssetList } from '@tatva/contracts';
import type { Metadata } from 'next';
import styles from '../catalogue.module.css';
import { CatalogueLinks } from '../CatalogueLinks';
import { CatalogueWrite } from '../CatalogueWrite';
import { DesignAssetUpload } from './DesignAssetUpload';
import { RightsPanel } from './RightsPanel';
import { PageHeader } from '@/components/admin/PageHeader';
import { adminGet } from '@/lib/admin-api';
import { shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  DESIGN_ASSETS_PATH,
  DESIGN_ASSET_KIND_LABEL,
  DESIGN_ASSET_STATUS_LABEL,
  VALIDATION_LABEL,
} from '@/lib/design-assets-model';

export const metadata: Metadata = { title: 'Design assets' };

const STATUS_CHOICES = [
  { value: 'under_review', label: 'Under review' },
  { value: 'published', label: 'Published' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'removed', label: 'Retired' },
] as const;

/**
 * Scenario 2 W0.06 (AD-S2-07): every design asset (3D models, materials, environments, plan
 * references) with its lifecycle state, the model check and one rights panel read from
 * `asset_rights_v`. Staff publish only what a licence or permission allows to be displayed; the
 * database refuses the rest.
 */
export default async function DesignAssetsPage() {
  const me = await requireStaff();
  const res = await adminGet('/design-assets', AdminDesignAssetList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  const canAct = me.role !== 'support';
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue"
        title="Design assets"
        description={<CatalogueLinks here={DESIGN_ASSETS_PATH} />}
      />
      <DesignAssetUpload canAct={canAct} />
      {!res.ok ? (
        <p role="alert">We couldn&apos;t load the design assets. Reload to try again.</p>
      ) : null}
      {res.ok && rows.length === 0 ? <p>No design asset yet. Upload one above.</p> : null}
      {rows.length ? (
        <table className={styles.table} aria-label="Design assets">
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col">State</th>
              <th scope="col">Check</th>
              <th scope="col">Rights</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td>
                  {a.title}
                  <br />
                  {DESIGN_ASSET_KIND_LABEL[a.kind]},{' '}
                  {a.owner_kind === 'supplier' ? 'supplier' : 'Tatva'}
                  {a.bbox_mm
                    ? `, ${a.bbox_mm.width_mm} x ${a.bbox_mm.depth_mm} x ${a.bbox_mm.height_mm} mm`
                    : ''}
                </td>
                <td>
                  {DESIGN_ASSET_STATUS_LABEL[a.status]}
                  {a.published_at ? `, ${shortDate(a.published_at)}` : ''}
                </td>
                <td>
                  {VALIDATION_LABEL[a.validation]}
                  {a.validation_reasons?.length ? (
                    <ul aria-label="Why the model was rejected">
                      {a.validation_reasons.map((r) => (
                        <li key={r.code}>{r.message}</li>
                      ))}
                    </ul>
                  ) : null}
                </td>
                <td>
                  <RightsPanel rights={a.rights} title={a.title} />
                </td>
                <td>
                  <CatalogueWrite
                    canAct={canAct}
                    label="Change state"
                    title="Review, publish, reject or retire"
                    body="Publishing needs a licence or permission that allows display and is in force."
                    method="PATCH"
                    path={`/design-assets/${a.id}`}
                    response="designAsset"
                    fields={[
                      {
                        name: 'status',
                        label: 'New state',
                        kind: 'select',
                        options: STATUS_CHOICES,
                        required: true,
                      },
                    ]}
                  />
                  {a.permission_id ? null : (
                    <CatalogueWrite
                      canAct={canAct}
                      label="Attach licence"
                      title="Attach a licence"
                      body="A changed licence is a new licence row; the old one stays on record."
                      method="PATCH"
                      path={`/design-assets/${a.id}`}
                      response="designAsset"
                      fields={[
                        {
                          name: 'source_id',
                          label: 'Content source id',
                          kind: 'text',
                          required: true,
                        },
                        { name: 'licence_id', label: 'Licence id', kind: 'text', required: true },
                      ]}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
