import {
  AdminCatalogueMakerList,
  AdminCatalogueSourceList,
  AdminCatalogueSupplierList,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import styles from '../catalogue.module.css';
import { CatalogueLinks } from '../CatalogueLinks';
import { CatalogueWrite, type WriteField } from '../CatalogueWrite';
import { PageHeader } from '@/components/admin/PageHeader';
import { adminGet } from '@/lib/admin-api';
import { shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  CATALOGUE_SOURCES_PATH,
  PERMISSION_STATE_LABEL,
  permittedUses,
  SOURCE_KIND_LABEL,
} from '@/lib/catalogue-model';

export const metadata: Metadata = { title: 'Catalogue sources' };

const PERMISSION_FIELDS: readonly WriteField[] = [
  { name: 'granted_by_name', label: 'Who gave permission', kind: 'text', required: true },
  { name: 'granted_by_role', label: 'Their role', kind: 'text' },
  { name: 'granted_on', label: 'Date given', kind: 'date', required: true },
  {
    name: 'evidence_ref',
    label: 'Where the signed letter or email is kept',
    kind: 'text',
    required: true,
    helper: 'For example "Signed letter, staff drive, Suppliers folder". Never paste a password.',
  },
  {
    name: 'allow_display',
    label: 'May show their products and photos',
    kind: 'checkbox',
    initial: true,
  },
  { name: 'allow_download', label: 'May let people download photos', kind: 'checkbox' },
  { name: 'allow_transform', label: 'May edit or crop photos', kind: 'checkbox' },
  { name: 'allow_commercial', label: 'May use commercially', kind: 'checkbox', initial: true },
  { name: 'allow_ai_training', label: 'May use to train AI', kind: 'checkbox' },
  {
    name: 'allow_server_fetch',
    label: "May let Tatva's server fetch their feed and photos from their web address",
    kind: 'checkbox',
    helper: 'Only when the letter says so. Photos also need "May let people download photos".',
  },
  { name: 'attribution_text', label: 'Credit line they asked for', kind: 'text' },
  { name: 'expires_on', label: 'Ends on', kind: 'date' },
  { name: 'removal_terms', label: 'Removal terms', kind: 'textarea' },
];

/**
 * EC-004 (D-EC-05): where catalogue records come from, and each source's written-permission
 * records. Products from a source reach members only while a permission is in force; revoking one
 * hides them at once. Tatva's own source needs none.
 */
export default async function CatalogueSourcesPage() {
  const me = await requireStaff();
  const canAct = me.role !== 'support';
  const [res, sup, mk] = await Promise.all([
    adminGet('/studio/catalogue/sources', AdminCatalogueSourceList),
    adminGet('/studio/catalogue/suppliers', AdminCatalogueSupplierList),
    adminGet('/studio/catalogue/makers', AdminCatalogueMakerList),
  ]);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const sources = res.ok ? res.data.data : [];
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue"
        title="Sources and permissions"
        description={<CatalogueLinks here={CATALOGUE_SOURCES_PATH} />}
      />
      <p className={styles.help}>
        Nothing is copied from a website. A supplier&apos;s products reach members only while their
        written permission is on file here.
      </p>
      <CatalogueWrite
        canAct={canAct}
        label="Add a source"
        title="Add a source"
        body="Name the supplier's sheet or the maker's specification. Record the written permission next."
        method="POST"
        path="/studio/catalogue/sources"
        response="source"
        variant="primary"
        fields={[
          {
            name: 'kind',
            label: 'Kind',
            kind: 'select',
            required: true,
            initial: 'supplier_sheet',
            options: (['supplier_sheet', 'supplier_entry', 'maker_specification'] as const).map(
              (k) => ({
                value: k,
                label: SOURCE_KIND_LABEL[k],
              }),
            ),
          },
          { name: 'name', label: 'Name', kind: 'text', required: true },
          {
            name: 'supplier_id',
            label: 'Supplier (for a sheet or own entry)',
            kind: 'select',
            options: (sup.ok ? sup.data.data : []).map((s) => ({ value: s.id, label: s.name })),
          },
          {
            name: 'maker_id',
            label: "Brand (for a maker's specification)",
            kind: 'select',
            options: (mk.ok ? mk.data.data : [])
              .filter((m) => !m.demo)
              .map((m) => ({ value: m.id, label: m.name })),
          },
          { name: 'notes', label: 'Notes', kind: 'textarea' },
        ]}
      />
      {!res.ok ? <p role="alert">We couldn&apos;t load the sources. Reload to try again.</p> : null}
      {res.ok && sources.length === 0 ? <p>No sources yet.</p> : null}
      {sources.map((s) => (
        <section key={s.id} aria-label={s.name} className={styles.form}>
          <h2>{s.name}</h2>
          <p className={styles.help}>
            {SOURCE_KIND_LABEL[s.kind]}
            {s.supplier_name ? `, supplier ${s.supplier_name}` : ''}
            {s.maker_name ? `, brand ${s.maker_name}` : ''}. {s.product_count}{' '}
            {s.product_count === 1 ? 'product' : 'products'}. Status: {s.status}.{' '}
            {s.kind === 'tatva_own'
              ? 'Needs no permission.'
              : s.permission_on_file
                ? 'Written permission on file.'
                : 'No written permission on file.'}
          </p>
          {s.kind !== 'tatva_own' ? (
            <p className={styles.help}>
              {s.fetch_base_url
                ? `Fetch address: ${s.fetch_base_url}, at most ${s.fetch_per_hour} fetches an hour.`
                : 'No fetch address: imports come from uploaded sheets only.'}
            </p>
          ) : null}
          {s.kind !== 'tatva_own' ? (
            <div className={styles.actions}>
              <CatalogueWrite
                canAct={canAct}
                label="Record a written permission"
                title={`Record a written permission for ${s.name}`}
                body="Each use is allowed separately. The record is never edited: record a new one and revoke the old."
                method="POST"
                path={`/studio/catalogue/sources/${s.id}/permissions`}
                response="source"
                fields={PERMISSION_FIELDS}
              />
              <CatalogueWrite
                canAct={canAct}
                label="Set the fetch address"
                title={`Fetch address for ${s.name}`}
                body="The only web address Tatva's server may fetch this supplier's feed and photos from, and only while a permission allows it. Leave it empty to remove it."
                method="PATCH"
                path={`/studio/catalogue/sources/${s.id}`}
                response="source"
                fields={[
                  {
                    name: 'fetch_base_url',
                    label: 'Fetch address',
                    kind: 'text',
                    nullable: true,
                    initial: s.fetch_base_url ?? '',
                    helper:
                      'https only, ending in "/", for example https://feeds.example.in/tatva/',
                  },
                  {
                    name: 'fetch_per_hour',
                    label: 'Fetches an hour at most',
                    kind: 'number',
                    required: true,
                    initial: String(s.fetch_per_hour),
                  },
                ]}
              />
              <CatalogueWrite
                canAct={canAct}
                label={s.status === 'active' ? 'Pause' : 'Make active'}
                title={s.status === 'active' ? `Pause ${s.name}` : `Make ${s.name} active`}
                body={
                  s.status === 'active'
                    ? 'Its products stop showing to members until it is active again.'
                    : 'Its approved products show again while a permission is in force.'
                }
                method="PATCH"
                path={`/studio/catalogue/sources/${s.id}`}
                response="source"
                fixed={{ status: s.status === 'active' ? 'paused' : 'active' }}
              />
            </div>
          ) : null}
          {s.permissions.length ? (
            <table className={styles.table} aria-label={`Permissions for ${s.name}`}>
              <thead>
                <tr>
                  <th scope="col">Given by</th>
                  <th scope="col">Date</th>
                  <th scope="col">Allowed</th>
                  <th scope="col">Evidence</th>
                  <th scope="col">State</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {s.permissions.map((p) => (
                  <tr key={p.id}>
                    <td>
                      {p.granted_by_name}
                      {p.granted_by_role ? `, ${p.granted_by_role}` : ''}
                    </td>
                    <td>
                      {shortDate(p.granted_on)}
                      {p.expires_on ? ` to ${shortDate(p.expires_on)}` : ''}
                    </td>
                    <td>{permittedUses(p)}</td>
                    <td>{p.evidence_ref}</td>
                    <td>
                      {PERMISSION_STATE_LABEL[p.state]}
                      {p.revoked_reason ? `: ${p.revoked_reason}` : ''}
                    </td>
                    <td>
                      {p.state === 'revoked' ? null : (
                        <CatalogueWrite
                          canAct={canAct}
                          label="Revoke"
                          title="Revoke this permission"
                          body="If no other permission is in force, this source's products stop showing to members at once."
                          method="POST"
                          path={`/studio/catalogue/permissions/${p.id}/revoke`}
                          response="source"
                          destructive
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>
      ))}
    </>
  );
}
