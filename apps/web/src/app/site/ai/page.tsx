import type { Metadata } from 'next';
import { SiteCta } from '@/components/site/SiteCta';
import { SiteSection } from '@/components/site/SiteSection';
import styles from '@/components/site/site.module.css';
import { AI_COPY as C } from '@/content/site/ai';
import { capabilityRows } from '@/lib/site-pages';
import { readAppFeatures } from '@/lib/site-features';
import { requireEditorial } from '@/lib/site-editorial';
import { siteMetadata } from '@/lib/site-meta';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return siteMetadata('/ai', C.metaTitle, C.metaDescription);
}

/** G-04 task 4 (05_WEBSITE 4.10): the AI capability table with live status and the fixed line. */
export default async function AiPage() {
  await requireEditorial();
  const flags = await readAppFeatures();
  const rows = capabilityRows(flags?.flags ?? null);
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <h1 className={styles.headline}>{C.title}</h1>
        <p className={`${styles.lede} t-body-lg`}>{C.lede}</p>
        <p className={styles.notice} data-testid="outside-india">
          {C.outsideIndia}
        </p>
      </header>
      {rows.length > 0 ? (
        <SiteSection
          page="ai"
          section="capabilities"
          className={styles.section}
          labelledBy="caps-title"
        >
          <h2 id="caps-title" className="visually-hidden">
            Tatva AI features
          </h2>
          <div className={styles.tableWrap}>
            <table className={styles.table} data-testid="ai-capabilities">
              <thead>
                <tr>
                  <th scope="col">{C.columns.name}</th>
                  <th scope="col">{C.columns.does}</th>
                  <th scope="col">{C.columns.needs}</th>
                  <th scope="col">{C.columns.doesNot}</th>
                  <th scope="col">{C.columns.status}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.flag} data-flag={r.flag}>
                    <th scope="row">{r.name}</th>
                    <td>{r.does}</td>
                    <td>{r.needs}</td>
                    <td>{r.doesNot}</td>
                    <td>
                      <span
                        className={styles.status}
                        data-state={r.status === 'live' ? 'live' : 'not_set_up'}
                      >
                        {r.status === 'live' ? C.live : C.notSetUp}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SiteSection>
      ) : null}
      <SiteCta page="ai" cta="read_help" href="/help" className={styles.textLink}>
        {C.help}
      </SiteCta>
    </div>
  );
}
