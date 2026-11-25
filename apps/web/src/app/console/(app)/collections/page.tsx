import { AdminCollectionList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CollectionsListView } from '@/components/admin/collections/pages';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Collections' };

/** G-06 ADM-C1: every collection with its status and live item count. Off: not available. */
export default async function CollectionsPage() {
  const me = await requireStaff();
  const res = await adminGet('/collections', AdminCollectionList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok && res.status === 404) notFound();
  return (
    <CollectionsListView
      rows={res.ok ? res.data.data : []}
      minLive={res.ok ? res.data.min_live_items : 12}
      canEdit={me.role !== 'support'}
      failed={!res.ok}
    />
  );
}
