import type { Metadata } from 'next';
import { CollectionListing, listingMetadata } from '@/components/collections/Listing';
import type { Search } from '@/lib/web-collections';
import { resolveNode } from '@/lib/web-collection-node';

export const dynamic = 'force-dynamic';

type P = { params: Promise<{ family: string; node: string }>; searchParams: Promise<Search> };

export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  const { family, node } = await params;
  const r = await resolveNode(family, node);
  return listingMetadata(
    r.path,
    r.title,
    r.description ?? `${r.title} designs and ideas on Tatva.`,
    await searchParams,
  );
}

/** G-07: a node listing (`/collections/rooms/kitchen`). */
export default async function NodePage({ params, searchParams }: P) {
  const { family, node } = await params;
  const r = await resolveNode(family, node);
  return (
    <CollectionListing
      kind="node"
      collection={r.collection}
      path={r.path}
      title={r.title}
      description={r.description}
      sp={await searchParams}
      crumbs={[
        { name: 'Collections', path: '/collections' },
        { name: r.familyTitle, path: `/collections/${r.family}` },
        { name: r.top.title, path: r.path },
      ]}
    />
  );
}
