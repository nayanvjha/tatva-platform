import type { Metadata } from 'next';
import { CollectionListing, listingMetadata } from '@/components/collections/Listing';
import type { Search } from '@/lib/web-collections';
import { resolveNode } from '@/lib/web-collection-node';

export const dynamic = 'force-dynamic';

type P = {
  params: Promise<{ family: string; node: string; child: string }>;
  searchParams: Promise<Search>;
};

export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  const { family, node, child } = await params;
  const r = await resolveNode(family, node, child);
  return listingMetadata(
    r.path,
    r.title,
    r.description ?? `${r.title} designs and ideas on Tatva.`,
    await searchParams,
  );
}

/** G-07: a child listing (`/collections/rooms/kitchen/l-shaped`): the parent's list, one child. */
export default async function ChildPage({ params, searchParams }: P) {
  const { family, node, child } = await params;
  const r = await resolveNode(family, node, child);
  return (
    <CollectionListing
      kind="node"
      collection={r.collection}
      path={r.path}
      title={r.title}
      description={r.description}
      forcedNode={child}
      sp={await searchParams}
      crumbs={[
        { name: 'Collections', path: '/collections' },
        { name: r.familyTitle, path: `/collections/${r.family}` },
        { name: r.top.title, path: `/collections/${r.top.path}` },
        { name: r.leaf!.title, path: r.path },
      ]}
    />
  );
}
