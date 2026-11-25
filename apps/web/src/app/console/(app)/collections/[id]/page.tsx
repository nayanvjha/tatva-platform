import { AdminCollectionDetail } from '@tatva/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CollectionBuilderView } from '@/components/admin/collections/pages';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Collection' };

/** G-06: the collection builder (add, order, pin, schedule, publish with a reason). */
export default async function CollectionBuilderPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireStaff();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const res = await adminGet(`/collections/${id}`, AdminCollectionDetail);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok) notFound();
  return <CollectionBuilderView detail={res.data} canEdit={me.role !== 'support'} />;
}
