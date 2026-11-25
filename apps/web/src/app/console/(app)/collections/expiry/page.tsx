import { ExpiryList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ExpiryView } from '@/components/admin/collections/pages';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Expiry' };

/** G-06 ADM-C5: items whose licence ends soon, and items already hidden. */
export default async function ExpiryPage() {
  await requireStaff();
  const res = await adminGet('/collections/expiry', ExpiryList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok) notFound();
  return <ExpiryView list={res.data} />;
}
