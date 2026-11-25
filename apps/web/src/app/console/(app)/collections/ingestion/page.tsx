import { IngestionOverview } from '@tatva/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { IngestionView } from '@/components/admin/collections/pages';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Ingestion' };

/**
 * G-06 ADM-C3: registered sources and their licences. No licensed provider is on file, so imports
 * run through the test provider only (J-36, Super admin, in the library); there is no "Start
 * import" here until a real provider with a licence and a passing dry run exists.
 */
export default async function IngestionPage() {
  await requireStaff();
  const res = await adminGet('/collections/ingestion', IngestionOverview);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok) notFound();
  return <IngestionView overview={res.data} />;
}
