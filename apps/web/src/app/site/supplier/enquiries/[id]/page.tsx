import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { supplierPagesEnabled, UUID_RE } from '@/components/supplier/enabled';
import { SupplierEnquiryPage } from '@/components/supplier/pages';

/** EC-017 (D-EC-14): web only, never indexed. */
export const metadata: Metadata = {
  title: { absolute: 'Enquiry | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (!supplierPagesEnabled(process.env)) notFound();
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  return <SupplierEnquiryPage id={id} />;
}
