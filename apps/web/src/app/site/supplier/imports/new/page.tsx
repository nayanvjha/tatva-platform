import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SupplierUploadPage } from '@/components/supplier/pages';
import { memberSignInOn } from '@/lib/web-features';

/** EC-017 (D-EC-14): web only, never indexed. */
export const metadata: Metadata = {
  title: { absolute: 'Upload a product sheet | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!memberSignInOn(process.env)) notFound();
  return <SupplierUploadPage />;
}
