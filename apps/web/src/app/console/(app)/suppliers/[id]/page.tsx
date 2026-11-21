import {
  AdminCatalogueSupplierList,
  AdminSupplierMemberList,
  AdminSupplierProfile,
  type AdminSupplierMember,
  type SupplierProfileFields,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import styles from '../../studio/catalogue/catalogue.module.css';
import { CatalogueWrite } from '../../studio/catalogue/CatalogueWrite';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed, type Column } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { SUPPLIER_STATUS_LABEL, SUPPLIERS_PATH, supplierAdminPath } from '@/lib/catalogue-model';

export const metadata: Metadata = { title: 'Supplier' };

const MEMBER_STATUS: Record<AdminSupplierMember['status'], string> = {
  invited: 'Added, not signed in yet',
  active: 'Signed in',
  removed: 'Removed',
};

function Facts({ f }: { f: SupplierProfileFields }) {
  return (
    <dl>
      <dt>About</dt>
      <dd>{f.about ?? 'Not given'}</dd>
      <dt>Cities served</dt>
      <dd>{f.service_areas.length ? f.service_areas.join(', ') : 'Not given'}</dd>
      <dt>Delivery notes</dt>
      <dd>{f.delivery_notes ?? 'Not given'}</dd>
    </dl>
  );
}

/**
 * EC-A-06 members and profile (EC-017, D-EC-1702, D-EC-1705, D-EC-1706). Staff add a person by
 * mobile number (they sign in on the web at /supplier), remove one at once with a reason, publish or
 * send back the profile change the supplier proposed, and record the supplier's own website only from
 * the written permission. Every write takes a reason and writes the audit log.
 */
export default async function SupplierDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireStaff();
  const canAct = me.role !== 'support';
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [list, members, profile] = await Promise.all([
    adminGet('/studio/catalogue/suppliers', AdminCatalogueSupplierList),
    adminGet(`/studio/catalogue/suppliers/${id}/members`, AdminSupplierMemberList),
    adminGet(`/studio/catalogue/suppliers/${id}/profile`, AdminSupplierProfile),
  ]);
  if (!list.ok && list.status === 401) await signInAgain(list.ended ?? null);
  if (!members.ok && members.status === 404) notFound();
  const supplier = list.ok ? list.data.data.find((s) => s.id === id) : undefined;
  const here = supplierAdminPath(id);
  const columns: Column<AdminSupplierMember>[] = [
    { key: 'name', label: 'Person', wrap: true, render: (m) => m.name ?? 'Not named yet' },
    { key: 'phone', label: 'Mobile (staff only)', render: (m) => m.phone ?? 'Cleared' },
    { key: 'role', label: 'Role', render: (m) => (m.role === 'owner' ? 'Owner' : 'Member') },
    {
      key: 'status',
      label: 'Status',
      wrap: true,
      render: (m) =>
        `${MEMBER_STATUS[m.status]}${m.removed_reason ? ` (${m.removed_reason})` : ''}${
          m.linked_at ? `, since ${shortDate(m.linked_at)}` : ''
        }`,
    },
    {
      key: 'act',
      label: 'Action',
      render: (m) =>
        m.status === 'removed' ? null : (
          <CatalogueWrite
            canAct={canAct}
            label="Remove"
            title="Remove this member"
            body="They lose access to the supplier area at once."
            method="POST"
            path={`/studio/catalogue/supplier-members/${m.id}/remove`}
            response="supplierMember"
            fields={[
              { name: 'reason', label: 'Why (they do not see this)', kind: 'text', required: true },
            ]}
          />
        ),
    },
  ];
  return (
    <>
      <PageHeader
        eyebrow="Ecosystem"
        title={supplier?.name ?? 'Supplier'}
        description={
          <>
            <Link href={SUPPLIERS_PATH}>All suppliers</Link>
            {supplier ? ` · ${SUPPLIER_STATUS_LABEL[supplier.status]}` : ''}
          </>
        }
      />
      <section aria-labelledby="members" className={styles.form}>
        <h2 id="members" className="t-title-2">
          Members
        </h2>
        <p className={styles.help}>
          People who sign in on the web at /supplier with their mobile number. One supplier per
          number.
        </p>
        <CatalogueWrite
          canAct={canAct}
          label="Add a member"
          title="Add a member"
          body="They sign in on the Tatva website with this number and the code we text them."
          method="POST"
          path={`/studio/catalogue/suppliers/${id}/members`}
          response="supplierMember"
          variant="primary"
          fields={[
            { name: 'phone', label: 'Mobile (+91 and ten digits)', kind: 'text', required: true },
            {
              name: 'role',
              label: 'Role',
              kind: 'select',
              initial: 'member',
              options: [
                { value: 'member', label: 'Member' },
                { value: 'owner', label: 'Owner' },
              ],
            },
          ]}
        />
        <DataTable
          caption="Members"
          columns={columns}
          rows={members.ok ? members.data.data : []}
          rowKey={(m) => m.id}
          state={members.ok ? 'ready' : 'error'}
          resultCount={null}
          empty={{
            kind: 'filtered',
            title: 'No members yet.',
            line: 'Add the first person above.',
          }}
          error={loadFailed("We couldn't load the members.", here)}
        />
      </section>
      <section aria-labelledby="profile" className={styles.form}>
        <h2 id="profile" className="t-title-2">
          Profile
        </h2>
        {profile.ok ? (
          <>
            <h3 className="t-title-3">Published</h3>
            <Facts f={profile.data.published} />
            {profile.data.waiting ? (
              <>
                <h3 className="t-title-3">
                  Waiting to publish
                  {profile.data.waiting_by ? `, proposed by ${profile.data.waiting_by}` : ''}
                </h3>
                <Facts f={profile.data.waiting} />
                <CatalogueWrite
                  canAct={canAct}
                  label="Publish"
                  title="Publish the profile change"
                  body="It shows on the supplier's Tatva page exactly as they wrote it."
                  method="POST"
                  path={`/studio/catalogue/suppliers/${id}/profile/publish`}
                  response="supplierProfile"
                  variant="primary"
                />
                <CatalogueWrite
                  canAct={canAct}
                  label="Send back"
                  title="Send the change back"
                  body="The supplier reads your note in their area. Nothing is published."
                  method="POST"
                  path={`/studio/catalogue/suppliers/${id}/profile/send-back`}
                  response="supplierProfile"
                  fields={[
                    {
                      name: 'note',
                      label: 'Note to the supplier',
                      kind: 'textarea',
                      required: true,
                    },
                  ]}
                />
              </>
            ) : (
              <p className={styles.help}>No change waiting.</p>
            )}
          </>
        ) : (
          <p role="status">We couldn&apos;t load the profile.</p>
        )}
      </section>
      <section aria-labelledby="website" className={styles.form}>
        <h2 id="website" className="t-title-2">
          Supplier&apos;s own website
        </h2>
        <p className={styles.help}>
          Shown on product pages as &quot;Visit supplier&apos;s page&quot; only when their written
          permission allows it. https only; never a social or pin site.
        </p>
        <p>{supplier?.public_url ?? 'Not recorded.'}</p>
        <CatalogueWrite
          canAct={canAct}
          label={supplier?.public_url ? 'Change or clear' : 'Record the website'}
          title="Supplier's own website"
          body="Leave empty to stop showing it."
          method="PATCH"
          path={`/studio/catalogue/suppliers/${id}`}
          response="supplier"
          fields={[
            {
              name: 'public_url',
              label: 'Address (https://...)',
              kind: 'text',
              nullable: true,
              initial: supplier?.public_url ?? '',
            },
          ]}
        />
      </section>
    </>
  );
}
