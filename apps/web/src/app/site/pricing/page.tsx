import type { Metadata } from 'next';
import { SiteSection } from '@/components/site/SiteSection';
import styles from '@/components/site/site.module.css';
import { limitLine, PRICING_COPY as C } from '@/content/site/pricing';
import { flagState, readLimits, requireEditorial } from '@/lib/site-editorial';
import { siteMetadata } from '@/lib/site-meta';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return siteMetadata('/pricing', C.metaTitle, C.metaDescription);
}

/**
 * G-04 task 5 (05_WEBSITE 4.12): the honest state while there are no payments and no credits
 * (MVP-D-002, G-24). The limit comes from `GET /app/limits`; if that fails, no number is shown.
 * Never a price, a checkout, a "Secured by" badge, a struck price or a countdown.
 */
export default async function PricingPage() {
  await requireEditorial();
  const [limits, redesign] = await Promise.all([readLimits(), flagState('ai_redesign')]);
  const limit = limits?.ai_designs ?? null;
  return (
    <div className={styles.page}>
      <SiteSection
        page="pricing"
        section="pricing"
        className={styles.hero}
        labelledBy="pricing-title"
      >
        <h1 id="pricing-title" className={styles.headline}>
          {C.title}
        </h1>
        <p className="t-body-lg" data-testid="pricing-free">
          {C.free}
        </p>
        {limit ? (
          <p className="t-body-lg" data-testid="pricing-limit">
            {limitLine(limit)}
          </p>
        ) : null}
        {redesign !== 'on' ? <p className={styles.muted}>{C.aiOff}</p> : null}
        <p className={styles.muted}>{C.noPlans}</p>
      </SiteSection>
    </div>
  );
}
