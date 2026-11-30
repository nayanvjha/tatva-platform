import { OUTPUT_LEVEL_LABELS, type CollectionItemCard } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import Link from 'next/link';
import { SiteImage } from '@/components/images/SiteImage';
import { designPath } from '@/lib/collections-query';
import { SaveButton } from './SaveButton';
import styles from './collections.module.css';

/** The grid `sizes` for 2, 3 and 4 cards per row. */
export const CARD_SIZES = '(min-width: 1024px) 25vw, (min-width: 768px) 33vw, 50vw';

/**
 * G-07 task 3 (07 section 5): one image, a title of up to two lines, up to two chips, the credit or
 * the "Made with Tatva AI" chip, and a save button. The whole card is one link; save is its own stop.
 * Never a price, a rating or an interstitial. Ratio: portrait on phone grids, landscape (G-01's
 * 3:2, which replaced 4:3) from 768 px; no new ratio token.
 */
export function CollectionCard({
  item,
  priority = false,
  saveOn,
}: {
  item: CollectionItemCard;
  priority?: boolean;
  saveOn: boolean;
}) {
  return (
    <article className={styles.card} data-testid="collection-card" data-source={item.source}>
      <Link href={designPath(item.id, item.slug)} className={styles.cardLink} prefetch={false}>
        <SiteImage
          fileId={item.file_id}
          alt={item.made_with_ai ? `Made with Tatva AI. ${item.title}` : item.title}
          ratio="portrait"
          ratioMd="landscape"
          sizes={CARD_SIZES}
          priority={priority}
        />
        <span className={styles.title}>{item.title}</span>
      </Link>
      {item.chips.length ? (
        <ul className={styles.chips} aria-label="Details">
          {item.chips.map((c) => (
            <li key={c} className={styles.chip}>
              {c}
            </li>
          ))}
        </ul>
      ) : null}
      {item.made_with_ai ? (
        <span className={styles.ai}>
          {/* W1.01: plain words here; the whole card is one link, so no disclosure inside it. */}
          <Icon name="ai" size={16} /> Made with Tatva AI. {OUTPUT_LEVEL_LABELS[1]}
        </span>
      ) : item.credit ? (
        <span className={styles.credit}>{item.credit}</span>
      ) : null}
      {saveOn ? (
        <span className={styles.save}>
          <SaveButton itemId={item.id} title={item.title} source={item.source} />
        </span>
      ) : null}
    </article>
  );
}

export function CardGrid({
  items,
  saveOn,
  label,
}: {
  items: CollectionItemCard[];
  saveOn: boolean;
  label: string;
}) {
  return (
    <ul className={styles.grid} aria-label={label} data-testid="collection-grid">
      {items.map((it, i) => (
        <li key={it.id}>
          <CollectionCard item={it} priority={i < 2} saveOn={saveOn} />
        </li>
      ))}
    </ul>
  );
}
