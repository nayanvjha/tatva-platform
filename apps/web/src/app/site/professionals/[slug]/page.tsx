import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { preload } from 'react-dom';
import { firstName, monogram } from '@/components/public/copy';
import { ActionBar, ActionCard } from '@/components/public/OpenInApp';
import { ProfileHeader } from '@/components/public/ProfileHeader';
import { VerificationSection } from '@/components/public/VerificationSection';
import { WorkGrid } from '@/components/public/WorkGrid';
import { publicOrigin, storeLinks } from '@/lib/public-api';
import { cspNonce, isDesktop, loadProfile } from '@/lib/public-pages';
import {
  NOT_AVAILABLE_TITLE,
  profileDescription,
  profileGraph,
  profilePath,
  profileTitle,
  projectPath,
  serializeJsonLd,
  shareImage,
} from '@/lib/seo';
import styles from '../profile.module.css';

type Params = { params: Promise<{ slug: string }> };

/** SEO-003 to SEO-005; a page that is not available carries only the generic title (SEO-004 rule 4). */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const read = await loadProfile(slug);
  if (read.kind !== 'ok')
    return {
      title: { absolute: NOT_AVAILABLE_TITLE },
      robots: { index: false, follow: false },
      openGraph: { siteName: 'Tatva' },
    };
  const p = read.data;
  const origin = publicOrigin();
  const url = `${origin}${profilePath(p.slug)}`;
  const title = profileTitle(p);
  const description = profileDescription(p);
  const image = shareImage(origin, p.cover);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: {
      siteName: 'Tatva',
      type: 'website',
      locale: 'en_IN',
      title,
      description,
      url,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [{ url: image.url, alt: image.alt }],
    },
  };
}

/**
 * WEB-PROFILE (P8.4-02; SEO-001, SEO-010): server-rendered from `GET /professionals/{slug}`,
 * readable without script. A previous slug redirects permanently to the current one; every cause
 * of "not available" renders the same 404 (SEO-009). The cover is preloaded as the largest image.
 */
export default async function ProfilePage({ params }: Params) {
  const { slug } = await params;
  const read = await loadProfile(slug);
  if (read.kind === 'moved') permanentRedirect(profilePath(read.slug));
  if (read.kind === 'gone') notFound();
  if (read.kind === 'failed') throw new Error('profile_unavailable');
  const p = read.data;
  const origin = publicOrigin();
  const nonce = await cspNonce();
  const desktop = await isDesktop();
  const stores = storeLinks();
  const first = firstName(p.display_name);
  const open = `tatva://professionals/${p.slug}`;
  const share = `${origin}${profilePath(p.slug)}`;
  // The cover is the largest image: its fresh signed link saves the redirect hop on a page that is
  // never stored (D-P8-118); shares and structured data keep the stable route.
  if (p.cover) preload(p.cover.url, { as: 'image', fetchPriority: 'high' });

  return (
    <article className={styles.page}>
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(profileGraph(origin, p)) }}
      />
      <div className={`${styles.cover} ${p.cover ? '' : styles.monogram}`}>
        {p.cover ? (
          // eslint-disable-next-line @next/next/no-img-element -- stable re-signing route, sizes from the payload
          <img
            src={p.cover.url}
            alt={p.cover.alt}
            width={p.cover.width ?? undefined}
            height={p.cover.height ?? undefined}
            fetchPriority="high"
          />
        ) : (
          <span aria-hidden="true">{monogram(p.primary_category.name)}</span>
        )}
      </div>
      <div className={styles.layout}>
        <div className={styles.side}>
          <ProfileHeader profile={p} />
          <div className={styles.sideCard}>
            <ActionCard
              href={open}
              firstName={first}
              shareUrl={share}
              stores={stores}
              desktop={desktop}
            />
          </div>
        </div>
        <div className={styles.main}>
          {p.bio ? (
            <section className={styles.section} aria-labelledby="about-title">
              <h2 id="about-title" className="t-title-2">
                About
              </h2>
              <p className={`${styles.prose} t-body-lg`}>{p.bio}</p>
            </section>
          ) : null}
          {p.services.length > 0 ? (
            <section className={styles.section} aria-labelledby="services-title">
              <h2 id="services-title" className="t-title-2">
                Services
              </h2>
              <ul className={styles.tags}>
                {p.services.map((s) => (
                  <li key={s.id} className={styles.tag}>
                    {s.name}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <WorkGrid projects={p.projects} hrefFor={(id) => projectPath(p.slug, id)} />
          <VerificationSection verification={p.verification} />
          <ActionCard
            href={open}
            firstName={first}
            shareUrl={share}
            stores={stores}
            desktop={desktop}
            outlined
            heading
          />
        </div>
      </div>
      {desktop ? null : <ActionBar href={open} firstName={first} />}
    </article>
  );
}
