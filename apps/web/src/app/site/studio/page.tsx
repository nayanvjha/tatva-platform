import { buttonClass } from '@tatva/ui-web';
import type { Metadata } from 'next';
import { CaptureBlock } from '@/components/site/CaptureBlock';
import { SiteCompare } from '@/components/site/SiteCompare';
import { SiteCta } from '@/components/site/SiteCta';
import { SiteSection } from '@/components/site/SiteSection';
import styles from '@/components/site/site.module.css';
import { STUDIO_COPY as C } from '@/content/site/studio';
import { flagState, requireEditorial } from '@/lib/site-editorial';
import { siteMetadata } from '@/lib/site-meta';
import { readShowcase } from '@/lib/site-showcase';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return siteMetadata('/studio', C.metaTitle, C.metaDescription);
}

/**
 * G-04 task 4 (05_WEBSITE 4.8): what Studio does. "Try it" opens the workspace (guest preview
 * exists) only while the workspace is live on the web; image AI without a key says so plainly.
 * The demonstration is a stored, consented real output or "Not set up yet" with no picture.
 */
export default async function StudioPage() {
  const f = await requireEditorial();
  const [redesign, showcase] = await Promise.all([flagState('ai_redesign'), readShowcase()]);
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <h1 className={styles.headline}>{C.title}</h1>
        <p className={`${styles.lede} t-body-lg`}>{C.lede}</p>
        {redesign !== 'on' ? <p className={styles.notice}>{C.aiOff}</p> : null}
        {f.redesign ? (
          <div className={styles.actions}>
            <SiteCta
              page="studio"
              cta="try_studio"
              href="/studio/ai/workspace"
              className={buttonClass('primary', 'lg')}
            >
              {C.tryIt}
            </SiteCta>
          </div>
        ) : null}
      </header>
      <section className={styles.section} aria-label="What Studio does">
        <ol className={styles.steps}>
          {C.points.map((p, i) => (
            <li key={p.title} className={styles.step}>
              <span className={`${styles.stepNumber} t-eyebrow`}>{i + 1}</span>
              <h2 className="t-title-3">{p.title}</h2>
              <p className={styles.muted}>{p.body}</p>
            </li>
          ))}
        </ol>
        {f.redesign ? <CaptureBlock module="studio" /> : null}
      </section>
      <SiteSection
        page="studio"
        section="compare"
        className={styles.section}
        labelledBy="demo-title"
      >
        <h2 id="demo-title" className="t-title-1">
          {C.demoTitle}
        </h2>
        {showcase.studio ? (
          <SiteCompare demo={showcase.studio} page="studio" />
        ) : (
          <div data-testid="studio-demo-not-set-up">
            <span className={styles.status}>{C.notSetUp}</span>
            <p className={styles.muted}>{C.demoNotSetUp}</p>
          </div>
        )}
      </SiteSection>
    </div>
  );
}
