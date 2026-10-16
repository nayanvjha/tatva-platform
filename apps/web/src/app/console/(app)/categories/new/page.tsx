import type { Metadata } from 'next';
import { PageState } from '@/components/admin/PageState';
import { requireStaff } from '@/lib/admin-session';
import { CategoryEditor } from '../[id]/CategoryEditor';
import { EditorHeader } from '../[id]/EditorHeader';

export const metadata: Metadata = { title: 'New category' };

/**
 * "Add category" (ADM-14): the editor for a draft that is not saved yet. The slug fills from
 * the name until edited; "Save draft" creates it (Operations propose, a super admin publishes)
 * and opens its editor, where services can be added.
 */
export default async function NewCategoryPage() {
  const me = await requireStaff();
  if (me.role === 'support') {
    return (
      <PageState
        eyebrow="Not allowed"
        title="Adding a category requires the Operations or Super admin role."
        action={{ href: '/categories', label: 'Back to Categories' }}
        code="STAFF_ROLE_REQUIRED"
      >
        You are signed in as Support. Ask an Operations colleague to add it.
      </PageState>
    );
  }
  return (
    <>
      <EditorHeader category={null} />
      <CategoryEditor category={null} role={me.role} services={[]} replacements={[]} />
    </>
  );
}
