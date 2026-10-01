import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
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
const TONE_ICON: Record<Tone, LucideIcon> = {
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
  info: Info,
  neutral: Info,
};

/** StatusPill (06 §12.22): colour, icon and label together; never colour alone. */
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

/** Banner (06 §12.31). `urgent` (role alert) only for the result of the user's own action. */
export function Banner({
  tone,
  title,
  message,
  action,
  urgent = false,
}: {
  tone: Tone;
  title: string;
  message?: string;
  action?: ReactNode;
  urgent?: boolean;
}) {
  const Icon = TONE_ICON[tone];
  return (
    <div className={`${styles.banner} ${TONE[tone]}`} role={urgent ? 'alert' : 'status'}>
      <Icon size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      <div className={styles.bannerText}>
        <span className={styles.bannerTitle}>{title}</span>
        {message ? <span className={styles.bannerMessage}>{message}</span> : null}
        {action}
      </div>
    </div>
  );
}
