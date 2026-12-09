import type { ProfessionalProfile } from '@tatva/contracts';
import { profilePhotoOf, verifiedLine } from '@tatva/core';
import { Icon } from '@tatva/icons/web';
import { Avatar } from '../ui/Avatar';
import { PROFILE } from './copy';
import styles from './public.module.css';

/** The full Verified pill (kit k-verified): shield-check in bronze and "Verified" on soft bronze. */
export function VerifiedPill() {
  return (
    <span className={styles.verified}>
      <Icon name="verified" size={16} />
      {PROFILE.verified}
    </span>
  );
}

/**
 * The "Sample" label (first-open, D-FO-01): shown on a staging sample professional's profile and
 * projects so nobody mistakes the record for real work. Small, next to the Verified pill.
 */
export function SamplePill() {
  return (
    <span className={styles.sample} title={PROFILE.sampleLong}>
      {PROFILE.sample}
    </span>
  );
}

/**
 * WEB-PROFILE identity block: the professional's own approved photo or initials (MVP-T5), the
 * name as the page's one h1, business, the Verified pill and the verified line, an in-page link to "What Tatva verified". Optional facts (team, more
 * categories) are left out with their labels when absent, never "Not provided".
 */
export function ProfileHeader({
  profile,
  verificationId = 'verified',
}: {
  profile: Pick<
    ProfessionalProfile,
    | 'display_name'
    | 'business_name'
    | 'primary_category'
    | 'categories'
    | 'localities'
    | 'years_experience'
    | 'team_size'
    | 'verification'
    | 'is_sample'
    | 'cover'
    | 'projects'
  >;
  verificationId?: string;
}) {
  const v = profile.verification;
  const line = verifiedLine(v.checks, v.verified_at);
  const others = profile.categories.filter((c) => c.id !== profile.primary_category.id);
  // Devanagari names are set in the Devanagari face (WEB-PROFILE "Hindi name").
  const lang = (text: string | null) => (text && /[\u0900-\u097F]/.test(text) ? 'hi' : undefined);
  return (
    <header className={styles.identity}>
      <Avatar
        name={profile.display_name}
        src={profilePhotoOf(profile)?.url ?? null}
        size={56}
        decorative
      />
      <div className={styles.names}>
        <h1 className={`t-title-1 ${styles.name}`} lang={lang(profile.display_name)}>
          {profile.display_name}
        </h1>
        {profile.business_name ? (
          <p className={`${styles.business} ${styles.name}`} lang={lang(profile.business_name)}>
            {profile.business_name}
          </p>
        ) : null}
      </div>
      <div className={styles.pills}>
        <VerifiedPill />
        {profile.is_sample ? <SamplePill /> : null}
      </div>
      {line ? (
        <a className={`t-small ${styles.verifiedLine}`} href={`#${verificationId}`}>
          {line}
        </a>
      ) : null}
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>{PROFILE.category}</dt>
          <dd className={styles.tags}>
            <span className={styles.primaryTag}>{profile.primary_category.name}</span>
            {others.map((c) => (
              <span key={c.id} className={styles.tag}>
                {c.name}
              </span>
            ))}
          </dd>
        </div>
        {profile.localities.length > 0 ? (
          <div className={styles.fact}>
            <dt>{PROFILE.worksIn}</dt>
            <dd>{profile.localities.map((l) => l.name).join(', ')}</dd>
          </div>
        ) : null}
        {profile.years_experience !== null ? (
          <div className={styles.fact}>
            <dt>{PROFILE.experience}</dt>
            <dd className={styles.num}>{PROFILE.years(profile.years_experience)}</dd>
          </div>
        ) : null}
        {profile.team_size !== null ? (
          <div className={styles.fact}>
            <dt>{PROFILE.team}</dt>
            <dd className={styles.num}>{PROFILE.teamOf(profile.team_size)}</dd>
          </div>
        ) : null}
      </dl>
    </header>
  );
}
