import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  Info,
  type LucideIcon,
} from 'lucide-react';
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
const TONE_ICON: Record<Tone, LucideIcon> = {
  success: CircleCheck,
  warning: CircleAlert,
  danger: CircleX,
  info: Info,
  neutral: CircleDashed,
};

/** StatusPill (06 §12.22, kit): colour, icon 16, gap 8 and a 500 label; never colour alone. */
export function StatusPill({
  tone,
  icon: Icon,
  label,
}: {
  tone: Tone;
  icon: LucideIcon;
  label: string;
}) {
  return (
    <span className={`${styles.pill} ${TONE[tone]}`}>
      <Icon size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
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
  icon?: LucideIcon;
  global?: boolean;
  /** False for text that changes every second (a countdown announces itself separately). */
  live?: boolean;
}) {
  const Icon = icon ?? TONE_ICON[tone];
  return (
    <div
      className={`${styles.banner} ${TONE[tone]} ${global ? styles.bannerGlobal : ''}`}
      role={live ? (urgent ? 'alert' : 'status') : undefined}
    >
      <Icon size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      <div className={styles.bannerText}>
        <span className={styles.bannerTitle}>{title}</span>
        {message ? <span className={styles.bannerMessage}>{message}</span> : null}
        {action}
      </div>
    </div>
  );
}
