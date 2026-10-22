import { buttonClass } from '../ui/button-class';
import { ACTION, UNAVAILABLE } from './copy';
import styles from './public.module.css';
import { StoreBadges, type StoreLinks } from './StoreBadges';

/**
 * WEB-PROFILE not available (404): one h1, one bronze action, the Tatva mark as the only image.
 * The same page for every cause; the reason is never shown (PROFILE-017). No bar.
 */
export function ProfileNotAvailable({
  websiteUrl,
  stores,
  title = UNAVAILABLE.title,
  body = UNAVAILABLE.body,
}: {
  websiteUrl: string;
  stores: StoreLinks;
  /** The project page uses H-34's words. */
  title?: string;
  body?: string;
}) {
  const hasStores = !!(stores.appStore || stores.googlePlay);
  return (
    <section className={styles.unavailable} aria-labelledby="unavailable-title">
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size brand PNG */}
      <img
        className={styles.symbol}
        src="/brand/tatva-symbol-ink.png"
        alt=""
        width={56}
        height={56}
      />
      <h1 id="unavailable-title" className="t-title-1">
        {title}
      </h1>
      <p className="t-secondary">{body}</p>
      {hasStores ? (
        <>
          <h2 className="t-title-3">{ACTION.getApp}</h2>
          <StoreBadges links={stores} />
          <a className={styles.textLink} href={websiteUrl}>
            {UNAVAILABLE.website}
          </a>
        </>
      ) : (
        <a className={buttonClass('primary')} href={websiteUrl}>
          {UNAVAILABLE.website}
        </a>
      )}
    </section>
  );
}

/** WEB-PROFILE server failure: a plain page with one action and no bar. */
export function ProfileLoadFailed({ retryHref }: { retryHref: string }) {
  return (
    <section className={styles.unavailable} aria-labelledby="failed-title">
      <h1 id="failed-title" className="t-title-1">
        {UNAVAILABLE.failedTitle}
      </h1>
      <p className="t-secondary">{UNAVAILABLE.failedBody}</p>
      <a className={buttonClass('primary')} href={retryHref}>
        {UNAVAILABLE.retry}
      </a>
    </section>
  );
}
