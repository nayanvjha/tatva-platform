import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader } from '@/components/admin/PageHeader';
import { requireStaff } from '@/lib/admin-session';
import { CATALOGUE_PATH } from '@/lib/catalogue-model';
import { ImportForm } from './ImportForm';

export const metadata: Metadata = { title: 'Import catalogue file' };

/**
 * DS-032 task 14 (BF-092): the staff import screen. Choose products or prices, paste or choose a
 * CSV file (read in the browser, sent as text), "Check the file" (a dry run), then "Import",
 * enabled only after a clean check of the same content. Operations and Super admins import.
 */
export default async function CatalogueImportPage() {
  const me = await requireStaff();
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue"
        title="Import a catalogue file"
        description={<Link href={CATALOGUE_PATH}>Back to the catalogue</Link>}
      />
      <ImportForm canAct={me.role !== 'support'} />
    </>
  );
}
