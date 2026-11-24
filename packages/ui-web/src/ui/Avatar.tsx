import styles from './display.module.css';

export type AvatarSize = 24 | 32 | 40 | 56 | 96;

const SIZE: Record<AvatarSize, string | undefined> = {
  24: styles.avatar24,
  32: styles.avatar32,
  40: styles.avatar40,
  56: styles.avatar56,
  96: styles.avatar96,
};

/** Up to two initials from the first two words of a name. */
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Avatar (kit Avatar): a photo or two initials on the neutral fill; no status on it. 24 never
 * prints initials (QA-10: they would fall below caption 13), so it is the photo or a neutral disc.
 * `loading` is a sunken circle. Pass `decorative` when the name is printed beside it.
 */
export function Avatar({
  name,
  src,
  size = 40,
  loading = false,
  decorative = false,
}: {
  name: string;
  src?: string | null;
  size?: AvatarSize;
  loading?: boolean;
  decorative?: boolean;
}) {
  const cls = `${styles.avatar} ${SIZE[size]}`;
  if (loading) return <span className={`${cls} ${styles.avatarLoading}`} aria-hidden="true" />;
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element -- signed storage links, not static assets
    return <img className={cls} src={src} alt={decorative ? '' : name} />;
  }
  return (
    <span
      className={cls}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
    >
      {size === 24 ? null : initialsOf(name)}
    </span>
  );
}
