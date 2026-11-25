import { TaggingQueue } from '@tatva/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TaggingView } from '@/components/admin/collections/pages';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Tagging' };

/** G-06 ADM-C4: items with no nodes or with AI-read values; a value is kept only when staff confirm. */
export default async function TaggingPage() {
  const me = await requireStaff();
  const res = await adminGet('/collections/tagging', TaggingQueue);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok) notFound();
  return <TaggingView queue={res.data} canEdit={me.role !== 'support'} />;
}
