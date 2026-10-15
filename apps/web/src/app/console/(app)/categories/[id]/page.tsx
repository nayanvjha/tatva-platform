import { AdminCategoryList, AdminServiceList } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { PageHeader } from '@/components/admin/PageHeader';
import { CategoryStatus, formatDate } from '@/components/admin/taxonomy';
import styles from '@/components/admin/taxonomy.module.css';
import { NotAvailable } from '@/components/states/NotAvailable';
import { Banner } from '@/components/ui/Status';
import { adminGet } from '@/lib/admin-api';
import { getAdminMe } from '@/lib/admin-session';
import { CategoryEditor } from './CategoryEditor';
import { ServicesPanel } from './ServicesPanel';

type Params = { id: string };

export const metadata: Metadata = { title: 'Category' };

/** ADM-14 editor: one category, its actions and its services. */
export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const me = await getAdminMe();
  if (!me) redirect('/login');
  const { id } = await params;
  const { saved } = await searchParams;
  const list = await adminGet('/taxonomy/categories', AdminCategoryList);
  if (!list.ok && list.status === 401) redirect('/login');
  if (!list.ok) {
    return (
      <>
        <PageHeader
          eyebrow={
            <>
              Platform / <Link href="/categories">Categories</Link>
            </>
          }
          title="Category"
        />
        <NotAvailable title="We could not load this category" code={`HTTP_${list.status}`}>
          Refresh the page to try again.
        </NotAvailable>
      </>
    );
  }
  const category = list.data.data.find((c) => c.id === id);
  if (!category) notFound();
  const others = list.data.data.filter((c) => c.status === 'active' && c.id !== id);
  // Support cannot read services (08 §4.8.5).
  const services =
    me.role === 'support'
      ? null
      : await adminGet(`/taxonomy/services?category_id=${id}`, AdminServiceList);

  return (
    <div className={styles.stack}>
      <div>
        <Link href="/categories" className={styles.back}>
          All categories
        </Link>
      </div>
      <PageHeader
        eyebrow={
          <>
            Platform / <Link href="/categories">Categories</Link>
          </>
        }
        title={category.name}
        actions={<CategoryStatus status={category.status} />}
      />
      {saved === 'created' ? (
        <Banner
          tone="success"
          title={
            me.role === 'super_admin'
              ? 'Draft saved.'
              : 'Draft saved. A super admin must publish it.'
          }
        />
      ) : null}
      <dl className={styles.facts}>
        <div>
          <dt>Slug</dt>
          <dd className={styles.mono}>{category.slug}</dd>
        </div>
        <div>
          <dt>Version</dt>
          <dd>{category.version}</dd>
        </div>
        <div>
          <dt>Published on</dt>
          <dd>{formatDate(category.published_at) || 'Not published'}</dd>
        </div>
        <div>
          <dt>Verified professionals</dt>
          <dd>{category.verified_count}</dd>
        </div>
      </dl>
      <CategoryEditor
        key={category.id}
        category={category}
        role={me.role}
        replacements={others.map((c) => ({ id: c.id, name: c.name }))}
      />
      {services === null ? null : services.ok ? (
        <ServicesPanel
          categoryId={category.id}
          categoryName={category.name}
          services={services.data.data}
          role={me.role}
        />
      ) : (
        <Banner
          tone="danger"
          title="We could not load the services"
          message="Refresh the page to try again."
        />
      )}
    </div>
  );
}
