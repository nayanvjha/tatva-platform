import { ActionBar, ActionCard } from '@/components/public/OpenInApp';
import { ProfileHeader } from '@/components/public/ProfileHeader';
import { ProfileLoadFailed, ProfileNotAvailable } from '@/components/public/ProfileNotAvailable';
import { ProjectGallery } from '@/components/public/ProjectGallery';
import { SAMPLE_IMAGES, SAMPLE_PROFILE } from '@/components/public/samples';
import { StoreBadges } from '@/components/public/StoreBadges';
import { VerificationSection } from '@/components/public/VerificationSection';
import { WorkGrid } from '@/components/public/WorkGrid';
import styles from './kit.module.css';

const OPEN = 'tatva://professionals/sample-studio';
const NO_STORES = { appStore: null, googlePlay: null };
// Placeholder store pages so the badge layout can be checked; no app is listed yet.
const STORES = { appStore: 'https://apps.apple.com/', googlePlay: 'https://play.google.com/store' };

/** P8 phase 3.5: the WEB-PROFILE parts, each in its states (built into pages in phase 3.9). */
export function PublicKit() {
  const p = SAMPLE_PROFILE;
  return (
    <section className={styles.list} aria-labelledby="public-kit-title">
      <h2 id="public-kit-title" className="t-title-2">
        Public profile parts (P8)
      </h2>
      <div className={styles.publicFrame}>
        <ProfileHeader profile={p} />
        <VerificationSection verification={p.verification} />
        <WorkGrid projects={p.projects} hrefFor={(id) => `/professionals/${p.slug}/work/${id}`} />
        <WorkGrid projects={[]} hrefFor={String} />
      </div>
      <div className={styles.publicFrame}>
        <ProjectGallery images={SAMPLE_IMAGES} title={p.projects[0]!.title} />
      </div>
      <div className={styles.row}>
        <ActionCard href={OPEN} firstName="Sample" shareUrl={p.share_url} stores={NO_STORES} />
        <ActionCard
          href={OPEN}
          firstName="Sample"
          shareUrl={p.share_url}
          stores={NO_STORES}
          desktop
        />
        <ActionCard
          href={OPEN}
          firstName="Sample"
          shareUrl={p.share_url}
          stores={STORES}
          outlined
          heading
        />
      </div>
      <StoreBadges links={STORES} />
      <div className={styles.barHost}>
        <ActionBar href={OPEN} firstName="Sample" />
      </div>
      <div className={styles.publicFrame}>
        <ProfileNotAvailable websiteUrl="/" stores={NO_STORES} />
        <ProfileLoadFailed retryHref="/kit" />
      </div>
    </section>
  );
}
