import { TaxonomyKind } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListingBeacon } from '@/components/collections/ViewBeacon';
import styles from '@/components/collections/collections.module.css';
import { siteFeatures } from '@/lib/site-features';
import { siteMetadata } from '@/lib/site-meta';
import { FAMILY_TITLES, readTree } from '@/lib/web-collections';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ family: string }>;
}): Promise<Metadata> {
  const k = TaxonomyKind.safeParse((await params).family);
  if (!k.success) return {};
  return siteMetadata(
    `/collections/${k.data}`,
    `${FAMILY_TITLES[k.data]} designs and ideas`,
    `${FAMILY_TITLES[k.data]} designs on Tatva.`,
  );
}

/** G-07: a family page: its live nodes as tiles. A family with no live node answers 404. */
export default async function FamilyPage({ params }: { params: Promise<{ family: string }> }) {
  if (!(await siteFeatures()).collections) notFound();
  const k = TaxonomyKind.safeParse((await params).family);
  if (!k.success) notFound();
  const tree = await readTree();
  const nodes = tree.kind === 'ok' ? tree.data.data.filter((n) => n.kind === k.data) : [];
  if (!nodes.length) notFound();
  return (
    <div className={styles.page}>
      <ListingBeacon kind="family" />
      <nav aria-label="Breadcrumb">
        <ol className={styles.crumbs}>
          <li>
            <Link href="/collections" prefetch={false}>
              Collections
            </Link>
          </li>
          <li>
            <span aria-current="page">{FAMILY_TITLES[k.data]}</span>
          </li>
        </ol>
      </nav>
      <h1 className="t-title-1">{FAMILY_TITLES[k.data]}</h1>
      <ul className={styles.tiles}>
        {nodes.map((n) => (
          <li key={n.id}>
            <Link href={`/collections/${n.path}`} className={styles.tile} prefetch={false}>
              <span className="t-title-3">{n.title}</span>
              {n.description ? <span className={styles.muted}>{n.description}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
