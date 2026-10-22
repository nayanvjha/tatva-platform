import { ACTION } from './copy';
import styles from './public.module.css';

export interface StoreLinks {
  appStore: string | null;
  googlePlay: string | null;
}

/**
 * Store links (WEB-PROFILE): equal height, 44. Hidden until the store URLs exist (no app is
 * listed yet, D-P8-79). The official badge artwork is a placeholder on the sheet, so each link is
 * drawn as a labelled outlined pill until the artwork is supplied.
 */
export function StoreBadges({ links }: { links: StoreLinks }) {
  if (!links.appStore && !links.googlePlay) return null;
  return (
    <ul className={styles.badges}>
      {links.appStore ? (
        <li>
          <a className={styles.badge} href={links.appStore} rel="noopener">
            {ACTION.appStore}
          </a>
        </li>
      ) : null}
      {links.googlePlay ? (
        <li>
          <a className={styles.badge} href={links.googlePlay} rel="noopener">
            {ACTION.googlePlay}
          </a>
        </li>
      ) : null}
    </ul>
  );
}
