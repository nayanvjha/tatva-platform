import type { Metadata } from 'next';
import { buttonClass } from '@tatva/ui-web';
import Link from 'next/link';
import { SiteSection } from '@/components/site/SiteSection';
import styles from '@/components/site/site.module.css';
import { SEARCH_COPY as C } from '@/content/site/search';
import { requireEditorial } from '@/lib/site-editorial';
import { popularSearches, queryFrom, QUERY_MAX, siteSearch } from '@/lib/site-search';

export const dynamic = 'force-dynamic';

/** Never indexed; its result links may be followed (the proxy sends `noindex, follow`). */
export const metadata: Metadata = {
  title: { absolute: 'Search | Tatva' },
  robots: { index: false, follow: true },
};

/**
 * G-04 task 6 (05_WEBSITE 4.5): one box over designs, products and professionals. A plain GET
 * form, so it works without script. Empty state: "No results for {query}" and popular searches.
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const f = await requireEditorial();
  const q = queryFrom((await searchParams).q);
  const [outcome, popular] = await Promise.all([siteSearch(q, f), popularSearches(f)]);
  const hits =
    outcome.kind === 'results' ? outcome.groups.reduce((n, g) => n + g.hits.length, 0) : 0;
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <h1 className={styles.headline}>{C.title}</h1>
        <form action="/search" method="get" role="search" className={styles.searchForm}>
          <label htmlFor="site-q" className="visually-hidden">
            {C.label}
          </label>
          <input
            id="site-q"
            name="q"
            type="search"
            defaultValue={q}
            maxLength={QUERY_MAX}
            placeholder={C.placeholder}
            className={styles.searchInput}
            autoComplete="off"
          />
          <button type="submit" className={buttonClass('primary', 'md')}>
            {C.submit}
          </button>
        </form>
        <p className={styles.muted}>{C.photo}</p>
      </header>
      {outcome.kind === 'results' ? (
        <SiteSection
          page="search"
          section="results"
          className={styles.section}
          labelledBy="results-title"
        >
          <h2 id="results-title" className="visually-hidden">
            Results
          </h2>
          {outcome.failed ? <p role="status">{C.failed}</p> : null}
          {hits === 0 && !outcome.failed ? (
            <div data-testid="search-empty">
              <p className="t-title-3">{C.empty(q)}</p>
            </div>
          ) : null}
          {outcome.groups
            .filter((g) => g.hits.length > 0)
            .map((g) => (
              <section
                key={g.kind}
                aria-labelledby={`g-${g.kind}`}
                className={styles.section}
                data-group={g.kind}
              >
                <h3 id={`g-${g.kind}`} className="t-title-2">
                  {C.groups[g.kind]}
                </h3>
                <ul className={styles.results}>
                  {g.hits.map((h) => (
                    <li key={h.id}>
                      <Link href={h.href} className={styles.textLink} prefetch={false}>
                        {h.title}
                      </Link>{' '}
                      <span className={styles.muted}>{h.meta}</span>
                    </li>
                  ))}
                </ul>
                {g.seeAll ? (
                  <Link href={g.seeAll} className={styles.textLink} prefetch={false}>
                    {C.seeAll}
                  </Link>
                ) : null}
              </section>
            ))}
        </SiteSection>
      ) : null}
      {popular.length > 0 && (outcome.kind === 'empty_query' || hits === 0) ? (
        <section aria-labelledby="popular-title" className={styles.section}>
          <h2 id="popular-title" className="t-title-3">
            {C.suggestions}
          </h2>
          <ul className={styles.chips}>
            {popular.map((p) => (
              <li key={p}>
                <Link
                  href={`/search?q=${encodeURIComponent(p)}`}
                  className={styles.chip}
                  prefetch={false}
                >
                  {p}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
