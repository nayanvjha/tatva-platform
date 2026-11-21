import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { supplierPagesEnabled } from '@/components/supplier/enabled';
import { SupplierSignInPage } from '@/components/supplier/pages';
import { supplierNext } from '@/components/supplier/paths';

/** EC-017: phone-code sign-in for supplier members and for "Ask the supplier" (DS-008). */
export const metadata: Metadata = {
  title: { absolute: 'Sign in | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!supplierPagesEnabled(process.env)) notFound();
  return <SupplierSignInPage next={supplierNext((await searchParams).next)} />;
}
