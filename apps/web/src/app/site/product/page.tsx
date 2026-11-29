import type { Metadata } from 'next';
import Link from 'next/link';
import { CaptureBlock } from '@/components/site/CaptureBlock';
import { SiteSection } from '@/components/site/SiteSection';
import styles from '@/components/site/site.module.css';
import { PRODUCT_COPY as C, type JourneyStepKey } from '@/content/site/product';
import { journeyStates } from '@/lib/site-pages';
import type { CaptureModule } from '@/content/site/captures';
import { flagState, requireEditorial } from '@/lib/site-editorial';
import { siteMetadata } from '@/lib/site-meta';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return siteMetadata('/product', C.metaTitle, C.metaDescription);
}

const CAPTURE: Partial<Record<JourneyStepKey, CaptureModule>> = {
  discover: 'ideas',
  studio: 'studio',
  canvas: 'canvas',
  animate: 'video',
  export: 'share',
};

/** G-04 task 3 (05_WEBSITE 4.2): the connected journey, honest about what is ready. */
export default async function ProductPage() {
  const f = await requireEditorial();
  const [edits, variations, sharing] = await Promise.all([
    flagState('ai_workspace_edits'),
    flagState('redesign_variations'),
    flagState('sharing'),
  ]);
  const states = journeyStates(f, { edits, variations, sharing });
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <h1 className={styles.headline}>{C.title}</h1>
        <p className={`${styles.lede} t-body-lg`}>{C.lede}</p>
      </header>
      <SiteSection
        page="product"
        section="journey"
        className={styles.section}
        labelledBy="journey-title"
      >
        <h2 id="journey-title" className="visually-hidden">
          {C.title}
        </h2>
        <ol className={styles.steps} data-testid="journey">
          {C.steps.map((step, i) => {
            const st = states[step.key];
            const capture = CAPTURE[step.key];
            return (
              <li key={step.key} className={styles.step} data-step={step.key} data-state={st.state}>
                <span className={`${styles.stepNumber} t-eyebrow`}>{i + 1}</span>
                <h3 className="t-title-3">{step.title}</h3>
                <p className={styles.muted}>{step.body}</p>
                <span className={styles.status} data-state={st.state}>
                  {st.state === 'live' ? C.live : st.state === 'app' ? C.inApp : C.notSetUp}
                </span>
                {st.state === 'live' && st.href ? (
                  <Link href={st.href} className={styles.textLink} prefetch={false}>
                    {C.open}
                  </Link>
                ) : null}
                {st.state === 'live' && capture ? <CaptureBlock module={capture} /> : null}
              </li>
            );
          })}
        </ol>
      </SiteSection>
    </div>
  );
}
