import { AdminTaxonomyNodeList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TaxonomyView } from '@/components/admin/collections/pages';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Taxonomy' };

/** G-06 ADM-C2: nodes with their live items, go live (thin-page rule) and retire with replacement. */
export default async function TaxonomyPage() {
  const me = await requireStaff();
  const res = await adminGet('/taxonomy/nodes', AdminTaxonomyNodeList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok && res.status === 404) notFound();
  return (
    <TaxonomyView
      nodes={res.ok ? res.data.data : []}
      minLive={res.ok ? res.data.min_live_items : 12}
      canEdit={me.role !== 'support'}
      failed={!res.ok}
    />
  );
}
