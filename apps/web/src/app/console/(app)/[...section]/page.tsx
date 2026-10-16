import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { findNavItem, groupFor } from '@/components/admin/nav';
import { PageState } from '@/components/admin/PageState';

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
 * Console sections that exist in the MVP but are built in later phases (Verifications, Reports,
 * People). Each is marked plainly as not built, with its phase, in the page-state block of the
 * admin shell sheet, rather than drawn with sample data.
 */
export default async function ConsoleSection({ params }: { params: Promise<Params> }) {
  const item = await itemFor(params);
  if (!item) notFound();
  return (
    <PageState
      eyebrow={groupFor(item.href)}
      title={`${item.label} is not built yet`}
      action={{ href: '/', label: 'Back to Today' }}
      code="NOT_BUILT"
    >
      This section is built in phase {item.phase}, together with its API, data and permissions.
      Nothing is shown until then.
    </PageState>
  );
}
