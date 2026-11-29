import { CollectionListResponse } from '@tatva/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CollectionListing, listingMetadata } from '@/components/collections/Listing';
import { publicRead } from '@/lib/public-api';
import { siteFeatures } from '@/lib/site-features';
import type { Search } from '@/lib/web-collections';

export const dynamic = 'force-dynamic';

type P = { params: Promise<{ slug: string }>; searchParams: Promise<Search> };

async function find(slug: string) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || !(await siteFeatures()).collections) notFound();
  // Editorial and seasonal collections; a taxonomy collection is reached through its node.
  for (const kind of ['editorial', 'seasonal'] as const) {
    const res = await publicRead(`/collections?kind=${kind}&limit=48`, CollectionListResponse);
    const hit = res.kind === 'ok' ? res.data.data.find((c) => c.slug === slug) : undefined;
    if (hit) return hit;
  }
  notFound();
}

export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  const c = await find((await params).slug);
  return listingMetadata(
    `/collections/c/${c.slug}`,
    c.title,
    c.dek ?? `${c.title} on Tatva.`,
    await searchParams,
  );
}

/** G-07: an editorial or seasonal collection (`/collections/c/{slug}`). */
export default async function NamedCollectionPage({ params, searchParams }: P) {
  const c = await find((await params).slug);
  const path = `/collections/c/${c.slug}`;
  return (
    <CollectionListing
      kind="collection"
      collection={c}
      path={path}
      title={c.title}
      description={c.dek}
      sp={await searchParams}
      crumbs={[
        { name: 'Collections', path: '/collections' },
        { name: c.title, path },
      ]}
    />
  );
}
