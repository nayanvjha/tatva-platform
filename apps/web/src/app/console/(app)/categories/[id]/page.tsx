import { AdminCategoryList, AdminServiceList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { CategoryEditor } from './CategoryEditor';
import { CategoryNotAvailable, crumb, EditorHeader } from './EditorHeader';

type Params = { id: string };

export const metadata: Metadata = { title: 'Category' };

/** ADM-14 editor: one category, its actions and its services (admin shell 31.7). */
export default async function CategoryPage({ params }: { params: Promise<Params> }) {
  const me = await requireStaff();
  const { id } = await params;
  const [list, services] = await Promise.all([
    adminGet('/taxonomy/categories', AdminCategoryList),
    /^[0-9a-f-]{36}$/i.test(id)
      ? adminGet(`/taxonomy/services?category_id=${id}`, AdminServiceList)
      : Promise.resolve(null),
  ]);
  if (!list.ok && list.status === 401) await signInAgain(list.ended ?? null);
  if (!list.ok) {
    return (
      <PageState
        eyebrow={crumb}
        title="We couldn't load this category."
        action={{ href: `/categories/${id}`, label: 'Try again' }}
        link={{ href: '/categories', label: 'Back to Categories' }}
        code={`HTTP_${list.status}`}
      >
        Nothing was changed. Try again, or go back to Categories.
      </PageState>
    );
  }
  const category = list.data.data.find((c) => c.id === id);
  if (!category) return <CategoryNotAvailable />;
  const replacements = list.data.data
    .filter((c) => c.status === 'active' && c.id !== id)
    .map((c) => ({ id: c.id, name: c.name }));

  return (
    <>
      <EditorHeader category={category} />
      <CategoryEditor
        key={`${category.id}:${category.updated_at}`}
        category={category}
        role={me.role}
        services={services?.ok ? services.data.data : null}
        replacements={replacements}
      />
    </>
  );
}
