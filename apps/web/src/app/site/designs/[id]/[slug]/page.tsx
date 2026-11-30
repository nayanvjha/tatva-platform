import { AI_PICTURE_LEVEL } from '@tatva/contracts';
import { OutputLevelBadge } from '@tatva/ui-web';
import { Icon } from '@tatva/icons/web';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { CardGrid } from '@/components/collections/CollectionCard';
import { SaveButton } from '@/components/collections/SaveButton';
import { SaveToProject } from '@/components/collections/SaveToProject';
import { ShareButton } from '@/components/collections/ShareButton';
import { ViewBeacon } from '@/components/collections/ViewBeacon';
import styles from '@/components/collections/collections.module.css';
import { SiteImage } from '@/components/images/SiteImage';
import { cspNonce } from '@/lib/public-pages';
import { publicOrigin } from '@/lib/public-api';
import { designGraph, serializeJsonLd } from '@/lib/seo';
import { siteFeatures } from '@/lib/site-features';
import { siteMetadata } from '@/lib/site-meta';
import { designPath, FAMILY_TITLES, readItem } from '@/lib/web-collections';

export const dynamic = 'force-dynamic';

type P = { params: Promise<{ id: string; slug: string }> };

async function load(id: string, slug: string) {
  if (!/^[0-9a-f-]{36}$/.test(id) || !(await siteFeatures()).collections) notFound();
  const res = await readItem(id);
  if (res.kind !== 'ok') notFound();
  // A changed title changes the slug: the old address 301s to the current one (07 section 12).
  if (res.data.item.slug !== slug) permanentRedirect(designPath(id, res.data.item.slug));
  return res.data;
}

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { id, slug } = await params;
  const d = await load(id, slug);
  return siteMetadata(
    designPath(id, d.item.slug),
    d.item.title,
    d.summary ?? `${d.item.title}, a design on Tatva.`,
  );
}

/** Sizes read from a photo or typed by a person are Estimated unless a site visit confirms them. */
const SIZE_KEYS = new Set(['room_size', 'size', 'carpet_area']);

/**
 * G-07 task 6 (07 section 8.1): image, H1, credit or "Made with Tatva AI", Save and Share (Open in Studio
 * and Create variation are absent until G-12), the spec block with states (empty fields hidden),
 * products (none are linked yet, so only "Find similar products"), who made it, similar designs
 * by shared nodes, and the breadcrumb.
 */
export default async function DesignPage({ params }: P) {
  const { id, slug } = await params;
  const d = await load(id, slug);
  const f = await siteFeatures();
  const path = designPath(id, d.item.slug);
  const node =
    d.nodes.find((n) => !n.path.startsWith('styles/') && !n.path.startsWith('colours/')) ??
    d.nodes[0];
  const family = node?.path.split('/')[0] as keyof typeof FAMILY_TITLES | undefined;
  const crumbs = [
    { name: 'Collections', path: '/collections' },
    ...(node && family
      ? [
          { name: FAMILY_TITLES[family], path: `/collections/${family}` },
          { name: node.title, path: `/collections/${node.path}` },
        ]
      : []),
    { name: d.item.title, path },
  ];
  const nonce = await cspNonce();
  return (
    <article className={styles.page}>
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd(
            designGraph(
              publicOrigin(),
              path,
              d.item.title,
              { fileId: d.item.file_id, credit: d.item.credit },
              crumbs,
            ),
          ),
        }}
      />
      <ViewBeacon itemId={d.item.id} source={d.item.source} />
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
      <SiteImage
        fileId={d.item.file_id}
        alt={d.item.made_with_ai ? `Made with Tatva AI. ${d.item.title}` : d.item.title}
        ratio="landscape"
        sizes="(min-width: 1280px) 1200px, 100vw"
        priority
      />
      <header className={styles.head}>
        <h1 className="t-title-1">{d.item.title}</h1>
        {d.item.made_with_ai ? (
          <>
            <span className={styles.ai} data-testid="made-with-ai">
              <Icon name="ai" size={16} /> Made with Tatva AI
            </span>
            {/* W1.01: a Tatva AI concept is level 1. */}
            <OutputLevelBadge level={1} reason={AI_PICTURE_LEVEL.output_level_reason} />
          </>
        ) : d.item.credit ? (
          <span className={styles.credit}>{d.item.credit}</span>
        ) : null}
        {d.summary ? <p className={styles.muted}>{d.summary}</p> : null}
      </header>
      <div className={styles.actions}>
        {f.signIn ? (
          <SaveButton itemId={d.item.id} title={d.item.title} source={d.item.source} />
        ) : null}
        {f.signIn && f.projectSpine ? (
          <SaveToProject itemId={d.item.id} title={d.item.title} />
        ) : null}
        <ShareButton url={`${publicOrigin()}${path}`} title={d.item.title} target="design" />
      </div>
      {d.spec.length ? (
        <section aria-labelledby="spec-title">
          <h2 id="spec-title" className="t-title-3">
            Details
          </h2>
          <dl className={styles.spec} data-testid="spec">
            {d.spec.map((s) => (
              <div key={s.key} className={styles.specRow}>
                <dt>{s.label}</dt>
                <dd>
                  {s.value}
                  {SIZE_KEYS.has(s.key) ? ' · Estimated' : ''}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {f.products ? (
        <section aria-labelledby="products-title">
          <h2 id="products-title" className="t-title-3">
            Products
          </h2>
          <Link href="/products" prefetch={false}>
            Find similar products
          </Link>
        </section>
      ) : null}
      {d.similar.length ? (
        <section aria-labelledby="similar-title" className={styles.page}>
          <h2 id="similar-title" className="t-title-2">
            Similar designs
          </h2>
          <CardGrid items={d.similar} saveOn={f.signIn} label="Similar designs" />
        </section>
      ) : null}
    </article>
  );
}
