import { publicStyles as styles } from '@/components/public/PublicShell';

/**
 * Public host root. Verified profile pages (/professionals/[slug]) arrive in P8; until then
 * this page states what the host is for and carries no member data.
 */
export default function SiteHome() {
  return (
    <section className={styles.hero} aria-labelledby="site-title">
      <span className={styles.rule} aria-hidden="true" />
      <h1 id="site-title" className="t-display">
        Verified home professionals in Gurugram.
      </h1>
      <p className={`${styles.lede} t-body-lg`}>
        Profiles appear here once a professional has passed Tatva&apos;s checks. The Tatva app for
        Android and iOS is in preparation.
      </p>
    </section>
  );
}
