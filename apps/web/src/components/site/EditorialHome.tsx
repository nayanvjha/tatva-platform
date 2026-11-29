import { ECOSYSTEM_HELP, ProfessionalList } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import { buttonClass } from '@tatva/ui-web';
import Link from 'next/link';
import { SiteImage } from '@/components/images/SiteImage';
import { SIZES } from '@/components/images/site-image';
import { SiteNavLink } from '@/components/public/SiteNavLink';
import { captureFor, type CaptureModule } from '@/content/site/captures';
import { HOME_COPY as C } from '@/content/site/home';
import { cspNonce } from '@/lib/public-pages';
import { publicOrigin, publicRead } from '@/lib/public-api';
import { homeGraph, profilePath, serializeJsonLd } from '@/lib/seo';
import type { SiteFeatures } from '@/lib/site-features';
import { homeChoices } from '@/lib/site-nav';
import { readShowcase, sceneHasToggle } from '@/lib/site-showcase';
import { readHome } from '@/lib/web-collections';
import { CardGrid } from '@/components/collections/CollectionCard';
import { CaptureBlock } from './CaptureBlock';
import { SceneToggle } from './SceneToggle';
import { SiteCompare } from './SiteCompare';
import { SiteCta } from './SiteCta';
import { SiteSection } from './SiteSection';
import { StickyStart } from './StickyStart';
import styles from './site.module.css';

/** Fewer than this many verified professionals: the section is absent (prompt section 9). */
export const MIN_PROFESSIONALS = 3;

/** The tour's modules, each with whether it is live on this version. */
export function tourModules(
  f: SiteFeatures,
): { module: CaptureModule; title: string; live: boolean }[] {
  return [
    { module: 'studio', title: 'Studio', live: f.redesign },
    { module: 'canvas', title: 'Canvas', live: f.canvas },
    { module: 'plan', title: 'Plans', live: f.plan },
    // Video is G-18: not built, so never live here yet.
    { module: 'video', title: 'Video', live: false },
  ];
}

/**
 * G-04 task 2 (05_WEBSITE 4.1): the editorial homepage. Every section reads real data; a section
 * whose data is missing is absent, never mocked. Order: scene, headline, before and after, the
 * choices, collections (absent until G-07), product tour, professionals, trust.
 */
export async function EditorialHome({ features }: { features: SiteFeatures }) {
  const [showcase, pros, nonce, collectionsHome] = await Promise.all([
    readShowcase(),
    features.flagsRead
      ? publicRead('/professionals?limit=6', ProfessionalList)
      : Promise.resolve({ kind: 'failed' as const, status: 503 }),
    cspNonce(),
    // G-07 task 12: the collections strip, from the collections home's Recently added (absent below its minimum).
    features.collections ? readHome() : Promise.resolve(null),
  ]);
  const strip =
    collectionsHome?.kind === 'ok'
      ? (collectionsHome.data.sections.find((s) => s.key === 'recent')?.items.slice(0, 8) ?? [])
      : [];
  const choices = homeChoices(features);
  const tour = tourModules(features).filter((t) => t.live && captureFor(t.module));
  const proList = pros.kind === 'ok' ? pros.data.data.filter((p) => !p.is_sample) : [];
  const { ai } = ECOSYSTEM_HELP;
  return (
    <div className={styles.page}>
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(homeGraph(publicOrigin())) }}
      />
      {showcase.scene ? (
        <SiteSection
          page="home"
          section="scene"
          className={styles.section}
          labelledBy="scene-title"
        >
          <h2 id="scene-title" className="visually-hidden">
            {C.scene.title}
          </h2>
          {sceneHasToggle(showcase.scene) ? (
            <SceneToggle scene={showcase.scene} />
          ) : (
            <figure className={styles.capture}>
              <SiteImage
                fileId={showcase.scene.daylight.fileId}
                alt={showcase.scene.daylight.alt}
                ratio="wide"
                sizes={SIZES.full}
                priority
              />
              <figcaption className={`${styles.credit} t-caption`}>
                {showcase.scene.daylight.credit}
              </figcaption>
            </figure>
          )}
        </SiteSection>
      ) : null}

      <SiteSection
        page="home"
        section="headline"
        className={styles.hero}
        labelledBy="site-title"
        id="site-hero"
      >
        <h1 id="site-title" className={styles.headline}>
          {C.headline}
        </h1>
        <p className={`${styles.lede} t-body-lg`}>{C.lede}</p>
        <div className={styles.actions}>
          <SiteCta
            page="home"
            cta="start_designing"
            href="#start"
            className={buttonClass('primary', 'lg')}
          >
            {C.primaryCta.label}
          </SiteCta>
        </div>
      </SiteSection>

      {showcase.compare ? (
        <SiteSection
          page="home"
          section="compare"
          className={styles.section}
          labelledBy="compare-title"
        >
          <div className={styles.sectionHead}>
            <h2 id="compare-title" className="t-title-1">
              {C.compare.title}
            </h2>
            <p className={styles.muted}>{C.compare.body}</p>
          </div>
          <SiteCompare demo={showcase.compare} page="home" />
        </SiteSection>
      ) : null}

      <SiteSection
        page="home"
        section="choices"
        className={styles.section}
        labelledBy="choices-title"
        id="start"
      >
        <h2 id="choices-title" className="t-title-1">
          {C.choices.title}
        </h2>
        <ul className={styles.choices} data-testid="home-choices" aria-label="Start designing">
          {choices.map((c) => (
            <li key={c.key}>
              <SiteNavLink item={c.key} placement="home" href={c.href} className={styles.choice}>
                <Icon name={c.icon} size={24} />
                <span className="t-title-3">{c.label}</span>
                <span className={styles.choiceBody}>{c.body}</span>
              </SiteNavLink>
            </li>
          ))}
        </ul>
      </SiteSection>

      {strip.length > 0 ? (
        <SiteSection
          page="home"
          section="collections"
          className={styles.section}
          labelledBy="collections-title"
        >
          <h2 id="collections-title" className="t-title-1">
            <Link href="/collections" prefetch={false}>
              Collections
            </Link>
          </h2>
          <CardGrid items={strip} saveOn={features.signIn} label="Collections" />
        </SiteSection>
      ) : null}

      {tour.length > 0 ? (
        <SiteSection page="home" section="tour" className={styles.section} labelledBy="tour-title">
          <div className={styles.sectionHead}>
            <h2 id="tour-title" className="t-title-1">
              {C.tour.title}
            </h2>
            <p className={styles.muted}>{C.tour.body}</p>
          </div>
          <ul className={styles.steps}>
            {tour.map((t) => (
              <li key={t.module} className={styles.step}>
                <h3 className="t-title-3">{t.title}</h3>
                <CaptureBlock module={t.module} />
              </li>
            ))}
          </ul>
        </SiteSection>
      ) : null}

      {proList.length >= MIN_PROFESSIONALS ? (
        <SiteSection
          page="home"
          section="professionals"
          className={styles.section}
          labelledBy="pros-title"
        >
          <div className={styles.sectionHead}>
            <h2 id="pros-title" className="t-title-1">
              {C.professionals.title}
            </h2>
            <p className={styles.muted}>{C.professionals.body}</p>
          </div>
          <ul className={styles.pros} data-testid="home-professionals">
            {proList.map((p) => (
              <li key={p.id}>
                <Link href={profilePath(p.slug)} className={styles.pro} prefetch={false}>
                  {p.cover ? (
                    <SiteImage
                      fileId={p.cover.file_id}
                      alt={p.cover.alt}
                      ratio="landscape"
                      sizes={SIZES.third}
                    />
                  ) : null}
                  <span className="t-title-3">{p.display_name}</span>
                  <span className={styles.muted}>{p.primary_category.name}</span>
                </Link>
              </li>
            ))}
          </ul>
          <SiteCta
            page="home"
            cta="find_professional"
            href="/professionals"
            className={styles.textLink}
          >
            {C.professionals.all}
          </SiteCta>
        </SiteSection>
      ) : null}

      <SiteSection page="home" section="trust" className={styles.section} labelledBy="trust-title">
        <h2 id="trust-title" className="t-title-1">
          {C.trust.title}
        </h2>
        <ul className={styles.lines}>
          {[ai.lines[1], ai.lines[2], ai.lines[ai.lines.length - 1]].map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        <SiteCta page="home" cta="read_help" href="/help" className={styles.textLink}>
          Read how Tatva AI works and what the labels mean
        </SiteCta>
      </SiteSection>

      <StickyStart heroId="site-hero" targetId="start" label={C.primaryCta.label} />
    </div>
  );
}
