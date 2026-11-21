import { AdminCatalogueSupplierList, type AdminCatalogueSupplier } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '../studio/catalogue/catalogue.module.css';
import { CatalogueLinks } from '../studio/catalogue/CatalogueLinks';
import { CatalogueWrite } from '../studio/catalogue/CatalogueWrite';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed, type Column } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  CATALOGUE_REVIEW_PATH,
  CATALOGUE_SOURCES_PATH,
  SUPPLIER_STATUS_LABEL,
  SUPPLIERS_PATH,
  supplierAdminPath,
} from '@/lib/catalogue-model';

export const metadata: Metadata = { title: 'Suppliers' };

/**
 * EC-A-06 (EC-004, D-EC-06): supplier organisations, onboarded by staff. A supplier starts in
 * onboarding; listing it ("Verify and list") is the staff verification. Contact details are staff
 * data and never reach members. EC-017: each supplier's page holds its members (who sign in at
 * /supplier), the profile change waiting to publish and the supplier's own website.
 */
export default async function SuppliersPage() {
  const me = await requireStaff();
  const canAct = me.role !== 'support';
  const res = await adminGet('/studio/catalogue/suppliers', AdminCatalogueSupplierList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const columns: Column<AdminCatalogueSupplier>[] = [
    {
      key: 'name',
      label: 'Supplier',
      wrap: true,
      render: (s) => (
        <>
          <Link href={supplierAdminPath(s.id)}>{s.name}</Link>
          {s.legal_name ? <span className={styles.help}> ({s.legal_name})</span> : null}
          <span className={styles.help}>
            {' '}
            {s.member_count === 1 ? '1 member' : `${s.member_count} members`}
            {s.profile_waiting ? ', profile change waiting' : ''}
          </span>
        </>
      ),
    },
    { key: 'city', label: 'City', render: (s) => s.city ?? 'Not set' },
    {
      key: 'contact',
      label: 'Contact (staff only)',
      wrap: true,
      render: (s) =>
        [s.contact_name, s.contact_phone, s.contact_email].filter(Boolean).join(', ') || 'None',
    },
    {
      key: 'status',
      label: 'Status',
      render: (s) =>
        `${SUPPLIER_STATUS_LABEL[s.status]}${s.verified_at ? `, verified ${shortDate(s.verified_at)}` : ''}`,
    },
    {
      key: 'counts',
      label: 'Sources and products',
      render: (s) => (
        <>
          <Link href={CATALOGUE_SOURCES_PATH}>{s.source_count} sources</Link>
          {', '}
          <Link href={hrefWith(CATALOGUE_REVIEW_PATH, { supplier_id: s.id, review: 'approved' })}>
            {s.product_count} products
          </Link>
        </>
      ),
    },
    {
      key: 'act',
      label: 'Action',
      render: (s) =>
        s.status === 'active' ? (
          <CatalogueWrite
            canAct={canAct}
            label="Pause"
            title={`Pause ${s.name}`}
            body="Their products stop showing to members until they are listed again."
            method="PATCH"
            path={`/studio/catalogue/suppliers/${s.id}`}
            response="supplier"
            fixed={{ status: 'paused' }}
          />
        ) : s.status === 'ended' ? null : (
          <CatalogueWrite
            canAct={canAct}
            label="Verify and list"
            title={`Verify and list ${s.name}`}
            body="Confirm you checked who they are. Their approved products can then show to members."
            method="PATCH"
            path={`/studio/catalogue/suppliers/${s.id}`}
            response="supplier"
            variant="primary"
            fixed={{ status: 'active' }}
          />
        ),
    },
  ];
  return (
    <>
      <PageHeader
        eyebrow="Ecosystem"
        title="Suppliers"
        description={<CatalogueLinks here={SUPPLIERS_PATH} />}
      />
      <CatalogueWrite
        canAct={canAct}
        label="Onboard a supplier"
        title="Onboard a supplier"
        body="Add the organisation. Then add its source and record its written permission."
        method="POST"
        path="/studio/catalogue/suppliers"
        response="supplier"
        variant="primary"
        fields={[
          { name: 'name', label: 'Name', kind: 'text', required: true },
          {
            name: 'slug',
            label: 'Short name',
            kind: 'text',
            required: true,
            helper: 'Lower-case letters, digits and hyphens.',
          },
          { name: 'legal_name', label: 'Registered name', kind: 'text' },
          { name: 'city', label: 'City (short name, e.g. gurugram)', kind: 'text' },
          { name: 'contact_name', label: 'Contact person', kind: 'text' },
          { name: 'contact_phone', label: 'Contact phone (+91...)', kind: 'text' },
          { name: 'contact_email', label: 'Contact email', kind: 'text' },
          { name: 'notes', label: 'Notes', kind: 'textarea' },
        ]}
      />
      <DataTable
        caption="Suppliers"
        columns={columns}
        rows={res.ok ? res.data.data : []}
        rowKey={(s) => s.id}
        state={res.ok ? 'ready' : 'error'}
        resultCount={null}
        empty={{
          kind: 'filtered',
          title: 'No suppliers yet.',
          line: 'Onboard a supplier once their written permission is ready.',
        }}
        error={loadFailed("We couldn't load the suppliers.", SUPPLIERS_PATH)}
      />
    </>
  );
}
