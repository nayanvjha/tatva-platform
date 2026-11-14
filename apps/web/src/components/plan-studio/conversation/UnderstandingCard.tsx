'use client';

import { CONV_COPY as C } from './copy';
import styles from './conversation.module.css';
import { BADGE_TEXT, type LineBadge, quoteText } from './understanding';

const BADGE_CLASS: Record<LineBadge, string | undefined> = {
  said: styles.badgeSaid,
  assumed: styles.badgeAssumed,
  unknown: styles.badgeUnknown,
};

/**
 * BF-021: "Here is what I understood", read-only (BF-032 makes the lines editable). A list with one
 * item per line; each line has its badge as text ("You said", "Tatva assumed", "Not known yet"),
 * not colour alone, and a "You said" line shows the person's words in smaller text. All text is
 * rendered as text, never as markup.
 */
export function UnderstandingCard({
  lines,
}: {
  lines: readonly { text: string; badge: LineBadge; quote: string | null }[];
}) {
  return (
    <div className={styles.ucard}>
      <p className={styles.body}>{C['understanding.title']}</p>
      <ul className={styles.ulines}>
        {lines.map((l, i) => (
          <li key={i} className={styles.uline} data-badge={l.badge}>
            <span className={styles.utext}>{l.text}</span>
            <span className={`${styles.badge} ${BADGE_CLASS[l.badge] ?? ''}`}>
              {BADGE_TEXT[l.badge]}
            </span>
            {l.badge === 'said' && l.quote ? (
              <span className={styles.uquote}>{quoteText(l.quote)}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
