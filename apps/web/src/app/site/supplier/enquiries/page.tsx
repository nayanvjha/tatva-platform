import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { supplierPagesEnabled } from '@/components/supplier/enabled';
import { SupplierEnquiriesPage } from '@/components/supplier/pages';

/** EC-017 (D-EC-14): web only, never indexed. */
export const metadata: Metadata = {
  title: { absolute: 'Enquiries | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!supplierPagesEnabled(process.env)) notFound();
  return <SupplierEnquiriesPage />;
}
