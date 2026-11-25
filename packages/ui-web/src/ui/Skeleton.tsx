import styles from './display.module.css';

export type SkeletonVariant = 'text' | 'avatar' | 'image' | 'pill' | 'row' | 'card';

/**
 * Skeleton outside DataTable (kit 40.33): static blocks in the sunken ground, the shape of what
 * they replace, no shimmer. The region is busy and says "Loading" to screen readers; the blocks
 * are hidden. Variants: text lines (last at 60%), avatar circle with lines, 4:3 image, pill,
 * a 44 row and a card (image and three lines).
 */
export function Skeleton({
  variant = 'text',
  lines = 3,
  label = 'Loading',
}: {
  variant?: SkeletonVariant;
  lines?: number;
  label?: string;
}) {
  const textLines = (n: number) =>
    Array.from({ length: n }, (_, i) => (
      <span key={i} className={`${styles.bone} ${i === n - 1 ? styles.boneShort : ''}`} />
    ));
  return (
    <div className={styles.skeleton} aria-busy="true" data-variant={variant}>
      <span className="visually-hidden">{label}</span>
      <div className={styles.skeletonShape} aria-hidden="true">
        {variant === 'text' ? textLines(lines) : null}
        {variant === 'avatar' ? (
          <div className={styles.skeletonRow}>
            <span className={`${styles.bone} ${styles.boneCircle}`} />
            <div className={styles.skeletonLines}>{textLines(2)}</div>
          </div>
        ) : null}
        {variant === 'image' ? <span className={`${styles.bone} ${styles.boneImage}`} /> : null}
        {variant === 'pill' ? <span className={`${styles.bone} ${styles.bonePill}`} /> : null}
        {variant === 'row' ? (
          <div className={`${styles.skeletonRow} ${styles.skeletonRowDense}`}>
            <span className={`${styles.bone} ${styles.boneIcon}`} />
            <div className={styles.skeletonLines}>{textLines(1)}</div>
          </div>
        ) : null}
        {variant === 'card' ? (
          <div className={styles.skeletonCard}>
            <span className={`${styles.bone} ${styles.boneImage}`} />
            <span className={`${styles.bone} ${styles.boneTitle}`} />
            {textLines(2)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
