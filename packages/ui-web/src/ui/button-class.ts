import type { ButtonSize, ButtonVariant } from '../types';
import styles from './ui.module.css';

/** Shared with the phone kit (G-01 types.ts). Sizes: sm 40, md 48, lg 56; xl aliases lg for now. */
export type { ButtonSize, ButtonVariant };

const VARIANT: Record<ButtonVariant, string | undefined> = {
  primary: styles.primary,
  secondary: styles.secondary,
  tertiary: styles.tertiary,
  destructive: styles.destructive,
  'destructive-confirm': styles.destructiveConfirm,
  'on-image': styles.onImage,
};

const SIZE: Record<ButtonSize, string | undefined> = {
  sm: styles.sm,
  md: styles.md,
  lg: styles.lg,
  xl: styles.xl,
};

/** Button classes, usable from server components (a link drawn as a button). */
export function buttonClass(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
  full = false,
): string {
  return [
    styles.button,
    styles.pressable,
    VARIANT[variant],
    SIZE[size],
    full ? styles.full : '',
  ].join(' ');
}
