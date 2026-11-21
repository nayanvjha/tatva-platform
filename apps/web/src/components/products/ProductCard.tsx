import {
  CATALOGUE_CATEGORY_LABEL,
  CATALOGUE_COLOUR_LABEL,
  CATALOGUE_MATERIAL_LABEL,
  type CatalogueCard,
  type CatalogueImage,
  type CatalogueSizeRange,
} from '@tatva/contracts';
import { feetInches } from '@tatva/design';
import Link from 'next/link';
import { DataStateLabel } from '@/components/ui/DataStateLabel';
import { itemPath } from './paths';
import { WEB_PRODUCTS_COPY } from './copy';
import styles from './products.module.css';

export { WEB_PRODUCTS_COPY } from './copy';

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
export { day as shortDay };

/** "1,620 mm" with Indian digit grouping. */
const mm = (n: number) => `${n.toLocaleString('en-IN')} mm`;

/**
 * DimensionLine (spec 2.2): W × D × H in millimetres with feet and inches beside, the Plan Studio
 * unit rule. One size or a range across sizes.
 */
export function dimensionText(s: CatalogueSizeRange): string {
  const one = (a: number, b: number) => (a === b ? mm(a) : `${mm(a)} to ${mm(b)}`);
  const ft = (a: number, b: number) =>
    a === b ? feetInches(a) : `${feetInches(a)} to ${feetInches(b)}`;
  return (
    `W ${one(s.min_width_mm, s.max_width_mm)} × D ${one(s.min_depth_mm, s.max_depth_mm)} × ` +
    `H ${one(s.min_height_mm, s.max_height_mm)} (${ft(s.min_width_mm, s.max_width_mm)} × ` +
    `${ft(s.min_depth_mm, s.max_depth_mm)} × ${ft(s.min_height_mm, s.max_height_mm)})`
  );
}

export function DimensionLine({ size }: { size: CatalogueSizeRange | null }) {
  return (
    <span className={styles.line}>
      {size ? dimensionText(size) : WEB_PRODUCTS_COPY.sizeMissing}
    </span>
  );
}

/** PriceLine (spec 2.2) while prices are not shown to homeowners (D-EC-0601). */
export function PriceLine() {
  return <span className={styles.price}>{WEB_PRODUCTS_COPY.price}</span>;
}

/** A product photo with its credit line from the written permission. */
export function ProductImage({
  img,
  size,
}: {
  img: CatalogueImage | null;
  size: 'card' | 'large';
}) {
  if (!img)
    return (
      <span
        className={size === 'card' ? styles.noPhoto : styles.noPhotoLarge}
        role="img"
        aria-label={WEB_PRODUCTS_COPY.noPhoto}
      >
        {WEB_PRODUCTS_COPY.noPhoto}
      </span>
    );
  return (
    <figure className={styles.figure}>
      {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed image link */}
      <img
        src={img.image.url}
        alt={img.image.alt}
        width={img.image.width ?? undefined}
        height={img.image.height ?? undefined}
        loading={size === 'card' ? 'lazy' : undefined}
        className={size === 'card' ? styles.cardImage : styles.largeImage}
      />
      {img.credit ? <figcaption className={styles.credit}>{img.credit}</figcaption> : null}
    </figure>
  );
}

export const tagWords = (c: Pick<CatalogueCard, 'materials' | 'colours'>) =>
  [
    ...c.materials.map((m) => CATALOGUE_MATERIAL_LABEL[m]),
    ...c.colours.map((x) => CATALOGUE_COLOUR_LABEL[x]),
  ].join(', ');

/** ProductCard (spec 10.3), grid form: photo, name, brand, data state, size and price lines. */
export function ProductCard({ card }: { card: CatalogueCard }) {
  const tags = tagWords(card);
  return (
    <li className={styles.card}>
      <Link href={itemPath(card.id)} className={styles.cardLink}>
        <ProductImage img={card.cover} size="card" />
        <span className={styles.cardBody}>
          <span className={styles.cardName}>{card.name}</span>
          <span className={styles.meta}>
            {card.brand} · {CATALOGUE_CATEGORY_LABEL[card.category]}
          </span>
          {tags ? <span className={styles.meta}>{tags}</span> : null}
          <span className={styles.meta}>
            {WEB_PRODUCTS_COPY.sizes(card.size_count)}. <DimensionLine size={card.size} />
          </span>
          <PriceLine />
        </span>
      </Link>
      <span className={styles.state}>
        <DataStateLabel state={card.data_state} />
      </span>
    </li>
  );
}

export function ProductGrid({ cards }: { cards: readonly CatalogueCard[] }) {
  return (
    <ul className={styles.grid}>
      {cards.map((c) => (
        <ProductCard key={c.id} card={c} />
      ))}
    </ul>
  );
}
