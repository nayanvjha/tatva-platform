import type { CollectionSummary } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cspNonce } from '@/lib/public-pages';
import { publicOrigin } from '@/lib/public-api';
import { collectionGraph, serializeJsonLd } from '@/lib/seo';
import { siteFeatures } from '@/lib/site-features';
import { siteMetadata } from '@/lib/site-meta';
import {
  designPath,
  filterQuery,
  filtersFromSearch,
  isFiltered,
  pageFrom,
  readItems,
  type Search,
} from '@/lib/web-collections';
import { CardGrid } from './CollectionCard';
import { Filters } from './Filters';
import { Pager } from './Pager';
import { ShowMoreGrid } from './ShowMore';
import { ListingBeacon } from './ViewBeacon';
import styles from './collections.module.css';

export interface Crumb {
  name: string;
  path: string;
}

/**
 * G-07 tasks 4 and 5: one listing (node, child or named collection). Unfiltered: numbered pages,
 * self-canonical, distinct content per page. Filtered or sorted: the cursor, `noindex, follow`,
 * canonical to the unfiltered page. Past the last page: 404 with a link to page 1.
 */
export function listingMetadata(
  path: string,
  title: string,
  description: string,
  sp: Search,
): Metadata {
  const f = filtersFromSearch(sp);
  const page = pageFrom(sp);
  const meta = siteMetadata(
    page > 1 ? `${path}?page=${page}` : path,
    `${title} designs and ideas`,
    description,
  );
  if (isFiltered(f) || typeof sp.cursor === 'string')
    return {
      ...meta,
      alternates: { canonical: `${publicOrigin()}${path}` },
      robots: { index: false, follow: true },
    };
  return meta;
}

export async function CollectionListing({
  collection,
  path,
  title,
  description,
  crumbs,
  sp,
  forcedNode,
  kind,
}: {
  collection: CollectionSummary;
  path: string;
  title: string;
  description: string | null;
  crumbs: Crumb[];
  sp: Search;
  forcedNode?: string;
  kind: 'node' | 'collection';
}) {
  const features = await siteFeatures();
  const f = { ...filtersFromSearch(sp), ...(forcedNode ? { node: forcedNode } : {}) };
  const filtered = isFiltered(filtersFromSearch(sp));
  const cursor = typeof sp.cursor === 'string' && sp.cursor.length <= 1024 ? sp.cursor : undefined;
  const page = filtered || cursor ? undefined : pageFrom(sp);
  const res = await readItems(collection.slug, filterQuery(f, { page, cursor, limit: 24 }));
  if (res.kind === 'gone') notFound();
  if (res.kind !== 'ok')
    throw new Error(`collection items ${res.kind === 'failed' ? res.status : res.kind}`);
  const items = res.data.data;
  const nonce = await cspNonce();
  // Filtered listings page by cursor: "Show more" adds the next page in place (G-07 gap).
  const byCursor = !page;
  return (
    <div className={styles.page}>
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd(
            collectionGraph(
              publicOrigin(),
              path,
              title,
              items.map((i) => ({ name: i.title, path: designPath(i.id, i.slug) })),
              crumbs,
            ),
          ),
        }}
      />
      <ListingBeacon kind={kind} />
      <nav aria-label="Breadcrumb">
        <ol className={styles.crumbs}>
          {crumbs.map((c, i) => (
            <li key={c.path}>
              {i === crumbs.length - 1 ? (
                <span aria-current="page">{c.name}</span>
              ) : (
                <Link href={c.path} prefetch={false}>
                  {c.name}
                </Link>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <header className={styles.head}>
        <h1 className="t-title-1">{title}</h1>
        {description ? <p className={styles.muted}>{description}</p> : null}
      </header>
      <Filters
        action={path}
        facets={res.data.facets}
        f={filtersFromSearch(sp)}
        showHomes={path.startsWith('/collections/homes')}
      />
      {items.length === 0 ? (
        <div data-testid="no-results">
          <p>No designs match these filters.</p>
          <Link href={path} prefetch={false}>
            Clear filters
          </Link>
        </div>
      ) : byCursor ? (
        <ShowMoreGrid
          key={filterQuery(f, { limit: 24 })}
          items={items}
          saveOn={features.signIn}
          label={title}
          slug={collection.slug}
          apiQuery={filterQuery(f, { limit: 24 })}
          path={path}
          pageQuery={filterQuery(filtersFromSearch(sp))}
          nextCursor={res.data.next_cursor}
        />
      ) : (
        <CardGrid items={items} saveOn={features.signIn} label={title} />
      )}
      {page ? <Pager base={path} page={page} count={res.data.page_count ?? 1} /> : null}
    </div>
  );
}
