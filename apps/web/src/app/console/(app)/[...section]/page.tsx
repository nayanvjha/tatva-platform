import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { findNavItem, groupFor } from '@/components/admin/nav';
import { PageHeader } from '@/components/admin/PageHeader';
import { NotAvailable } from '@/components/states/NotAvailable';

type Params = { section: string[] };

async function itemFor(params: Promise<Params>) {
  const { section } = await params;
  return findNavItem(`/${section.join('/')}`);
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const item = await itemFor(params);
  return { title: item?.label ?? 'Not found' };
}

/**
 * Console sections that exist in the MVP but are built in later phases. Each is marked
 * plainly as not built (with its phase) rather than drawn with sample data.
 */
export default async function ConsoleSection({ params }: { params: Promise<Params> }) {
  const item = await itemFor(params);
  if (!item) notFound();
  return (
    <>
      <PageHeader eyebrow={groupFor(item.href)} title={item.label} />
      <NotAvailable
        title={`${item.label} is not built yet`}
        code="NOT_BUILT"
        action={<Link href="/">Back to Today</Link>}
      >
        This section is built in phase {item.phase}, together with its API, data and permissions.
        Nothing is shown until then.
      </NotAvailable>
    </>
  );
}
