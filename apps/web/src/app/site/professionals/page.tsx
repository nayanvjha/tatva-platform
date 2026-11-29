import { ProfessionalList } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteImage } from '@/components/images/SiteImage';
import { SIZES } from '@/components/images/site-image';
import { EmptyState } from '@/components/states/EmptyState';
import { publicRead } from '@/lib/public-api';
import { profilePath } from '@/lib/seo';
import { SiteCta } from '@/components/site/SiteCta';
import site from '@/components/site/site.module.css';
import { PROFESSIONALS_COPY as P } from '@/content/site/professionals';
import { siteFeatures } from '@/lib/site-features';
import styles from './professionals.module.css';

export const metadata: Metadata = {
  title: 'Verified home professionals in Gurugram | Tatva',
  description: 'Home professionals in Gurugram whose documents Tatva has checked.',
};

export const dynamic = 'force-dynamic';

/**
 * G-03: the "Professionals" destination of the public navigation. A plain list of verified
 * professionals from the public `GET /professionals` (structured filters only, MVP-D-077), newest
 * page first, each a link to their profile. The "More" link carries only the API's opaque cursor.
 */
export default async function ProfessionalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = (await searchParams).cursor;
  const cursor = typeof raw === 'string' && raw.length <= 1024 ? raw : null;
  const q = new URLSearchParams({ limit: '24' });
  if (cursor) q.set('cursor', cursor);
  const [res, features] = await Promise.all([
    publicRead(`/professionals?${q.toString()}`, ProfessionalList),
    siteFeatures(),
  ]);
  if (res.kind === 'failed') throw new Error(`professionals list ${res.status}`);
  const list = res.kind === 'ok' ? res.data.data : [];
  const next = res.kind === 'ok' ? res.data.next_cursor : null;
  return (
    <>
      {features.editorial && !cursor ? (
        // G-04 task 4 (05_WEBSITE 4.11): the landing block for professionals, above the list.
        <section className={site.section} aria-labelledby="for-pros" data-testid="pros-landing">
          <h2 id="for-pros" className="t-title-1">
            {P.forPros}
          </h2>
          <p className={site.muted}>{P.forProsBody}</p>
          <ul className={site.choices}>
            {P.tools
              .filter((t) => !t.needsPlan || features.plan)
              .map((t) => (
                <li key={t.title} className={site.step}>
                  <h3 className="t-title-3">{t.title}</h3>
                  <p className={site.muted}>{t.body}</p>
                </li>
              ))}
          </ul>
          <h3 className="t-title-3">{P.verifiedTitle}</h3>
          <p className={site.muted}>{P.verifiedBody}</p>
          {features.signIn ? (
            <SiteCta
              page="professionals"
              cta="create_pro_profile"
              href="/welcome"
              className={site.textLink}
            >
              {P.create}
            </SiteCta>
          ) : null}
        </section>
      ) : null}
      <section className={styles.page} aria-labelledby="pros-title">
        <h1 id="pros-title" className="t-title-1">
          Verified professionals in Gurugram
        </h1>
        <p className={styles.lede}>
          Each one has passed Tatva&apos;s document checks. Open a profile to see their work.
        </p>
        {list.length === 0 ? (
          <EmptyState icon="people" title="No professionals listed yet">
            Profiles appear here once a professional has passed Tatva&apos;s checks.
          </EmptyState>
        ) : (
          <ul className={styles.grid} data-testid="professionals-list">
            {list.map((p, i) => (
              <li key={p.id}>
                <Link href={profilePath(p.slug)} className={styles.card}>
                  {p.cover ? (
                    <SiteImage
                      fileId={p.cover.file_id}
                      alt={p.cover.alt}
                      ratio="landscape"
                      sizes={SIZES.third}
                      priority={i === 0 && !cursor}
                    />
                  ) : (
                    <span className={styles.noCover} aria-hidden="true" />
                  )}
                  <span className="t-title-3">{p.display_name}</span>
                  <span className={styles.meta}>
                    {p.primary_category.name}
                    {p.localities[0] ? ` · ${p.localities[0].name}` : ''}
                    {p.is_sample ? ' · Sample' : ''}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {next ? (
          <Link className={styles.more} href={`/professionals?cursor=${encodeURIComponent(next)}`}>
            More professionals
          </Link>
        ) : null}
      </section>
    </>
  );
}
