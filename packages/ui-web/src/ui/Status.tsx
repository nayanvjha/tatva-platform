import { Icon, type IconName } from '@tatva/icons/web';
import type { ReactNode } from 'react';
import styles from './ui.module.css';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const TONE: Record<Tone, string | undefined> = {
  success: styles.success,
  warning: styles.warning,
  danger: styles.danger,
  info: styles.info,
  neutral: styles.neutral,
};
/** Banner icons per tone (kit K.banner). */
const TONE_ICON: Record<Tone, IconName> = {
  success: 'status-success',
  warning: 'status-attention',
  danger: 'status-danger',
  info: 'status-info',
  neutral: 'status-not-started',
};

/** StatusPill (06 §12.22, kit): colour, icon 16, gap 8 and a 500 label; never colour alone. */
export function StatusPill({ tone, icon, label }: { tone: Tone; icon: IconName; label: string }) {
  return (
    <span className={`${styles.pill} ${TONE[tone]}`}>
      <Icon name={icon} size={16} />
      {label}
    </span>
  );
}

/**
 * Banner (06 §12.31, kit 40.36): padding 12 × 16, radius 12, icon 20. `urgent` (role alert)
 * only for the result of the user's own action. `global` runs full width under the top bar with
 * no radius or edge (offline, maintenance).
 */
export function Banner({
  tone,
  title,
  message,
  action,
  urgent = false,
  icon,
  global = false,
  live = true,
}: {
  tone: Tone;
  title: ReactNode;
  message?: ReactNode;
  action?: ReactNode;
  urgent?: boolean;
  icon?: IconName;
  global?: boolean;
  /** False for text that changes every second (a countdown announces itself separately). */
  live?: boolean;
}) {
  const glyph = icon ?? TONE_ICON[tone];
  return (
    <div
      className={`${styles.banner} ${TONE[tone]} ${global ? styles.bannerGlobal : ''}`}
      role={live ? (urgent ? 'alert' : 'status') : undefined}
    >
      <Icon name={glyph} size={20} />
      <div className={styles.bannerText}>
        <span className={styles.bannerTitle}>{title}</span>
        {message ? <span className={styles.bannerMessage}>{message}</span> : null}
        {action}
      </div>
    </div>
  );
}
