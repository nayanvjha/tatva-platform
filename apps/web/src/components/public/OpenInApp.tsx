import { buttonClass } from '../ui/button-class';
import { ACTION } from './copy';
import { CopyLink } from './CopyLink';
import styles from './public.module.css';
import { StoreBadges, type StoreLinks } from './StoreBadges';

/**
 * The fixed bar under 768 (BAR anatomy): the Tatva mark, "Tatva", one caption line that ends in
 * an ellipsis, and "Open in the app". The page reserves bottom padding equal to the bar. "Open in
 * the app" is an ordinary link, so it works in a messaging app's browser and without script.
 */
export function ActionBar({ href, firstName }: { href: string; firstName: string }) {
  return (
    <aside className={styles.bar} aria-label={ACTION.open}>
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size brand PNG */}
      <img
        className={styles.barMark}
        src="/brand/tatva-symbol-ink.png"
        alt=""
        width={32}
        height={32}
      />
      <span className={styles.barText}>
        <span className={styles.barBrand}>{ACTION.brand}</span>
        <span className={`t-caption ${styles.barCaption}`}>{ACTION.barCaption(firstName)}</span>
      </span>
      <a className={`${buttonClass('primary', 'sm')} ${styles.barButton}`} href={href}>
        {ACTION.open}
      </a>
    </aside>
  );
}

/**
 * The action card and the closing "Contact in the app" section (WEB-PROFILE): one line on how to
 * message, "Open in the app", the store badges (hidden while there are none) and "Copy link".
 * `desktop` drops the button and says Tatva is a phone app; no QR code (D-P8-27). `outlined`
 * draws the button outlined where another filled action is already in view (QA-05).
 */
export function ActionCard({
  href,
  firstName,
  shareUrl,
  stores,
  desktop = false,
  outlined = false,
  heading = false,
}: {
  href: string;
  firstName: string;
  shareUrl: string;
  stores: StoreLinks;
  desktop?: boolean;
  outlined?: boolean;
  /** As the closing section: titled "Contact in the app". */
  heading?: boolean;
}) {
  const body = (
    <>
      {heading ? (
        <h2 id="contact-title" className="t-title-2">
          {ACTION.contactTitle}
        </h2>
      ) : null}
      <p>{desktop ? ACTION.desktop : ACTION.toMessage(firstName)}</p>
      {desktop ? null : (
        <a className={buttonClass(outlined ? 'secondary' : 'primary', 'md', true)} href={href}>
          {ACTION.open}
        </a>
      )}
      <StoreBadges links={stores} />
      <CopyLink url={shareUrl} />
    </>
  );
  return heading ? (
    <section className={`${styles.section} ${styles.card}`} aria-labelledby="contact-title">
      {body}
    </section>
  ) : (
    <div className={styles.card}>{body}</div>
  );
}
