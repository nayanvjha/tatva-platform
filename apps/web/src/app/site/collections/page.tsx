import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CardGrid } from '@/components/collections/CollectionCard';
import { ListingBeacon } from '@/components/collections/ViewBeacon';
import styles from '@/components/collections/collections.module.css';
import { siteFeatures } from '@/lib/site-features';
import { siteMetadata } from '@/lib/site-meta';
import { FAMILY_TITLES, readHome, readTree } from '@/lib/web-collections';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return siteMetadata(
    '/collections',
    'Collections: rooms, styles and materials',
    'Designs for rooms, modular spaces and surfaces, by style, colour and material, from verified professionals and licensed sources.',
  );
}

/**
 * G-07 task 2 (07 section 4): family tiles and the sections that meet their minimum, from
 * `GET /collections/home`. A section below its minimum is not drawn; nothing is padded.
 */
export default async function CollectionsHomePage() {
  const features = await siteFeatures();
  if (!features.collections) notFound();
  const [home, tree] = await Promise.all([readHome(), readTree()]);
  const families = tree.kind === 'ok' ? [...new Set(tree.data.data.map((n) => n.kind))] : [];
  const sections = home.kind === 'ok' ? home.data.sections : [];
  return (
    <div className={styles.page}>
      <ListingBeacon kind="home" />
      <header className={styles.head}>
        <h1 className="t-title-1">Collections</h1>
        <p className={styles.muted}>
          Designs by room, style, colour and material. Every picture has a recorded source.
        </p>
      </header>
      {families.length ? (
        <section aria-labelledby="families">
          <h2 id="families" className="visually-hidden">
            Browse by
          </h2>
          <ul className={styles.tiles}>
            {families.map((k) => (
              <li key={k}>
                <Link href={`/collections/${k}`} className={styles.tile} prefetch={false}>
                  <span className="t-title-3">{FAMILY_TITLES[k]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {sections.map((s) => (
        <section
          key={s.key}
          aria-labelledby={`s-${s.key}`}
          data-section={s.key}
          className={styles.page}
        >
          <h2 id={`s-${s.key}`} className="t-title-2">
            {s.href ? (
              <Link href={s.href} prefetch={false}>
                {s.title}
              </Link>
            ) : (
              s.title
            )}
          </h2>
          {s.items.length ? (
            <CardGrid items={s.items} saveOn={features.signIn} label={s.title} />
          ) : null}
          {s.tiles.length ? (
            <ul className={styles.tiles}>
              {s.tiles.map((t) => (
                <li key={t.path}>
                  <Link href={`/collections/${t.path}`} className={styles.tile} prefetch={false}>
                    <span className="t-title-3">{t.title}</span>
                    <span className={styles.muted}>{t.item_count} designs</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
      {families.length === 0 && sections.length === 0 ? (
        <p data-testid="collections-empty">
          Collections are being prepared. Browse Ideas in the meantime.
        </p>
      ) : null}
    </div>
  );
}
