'use client';

import { useId, type MouseEventHandler, type Ref } from 'react';
import type { IconButtonProps } from '../types';
import { renderIconSlot, type IconSlot } from './icon-slot';
import styles from './IconButton.module.css';
import { Tooltip } from './Tooltip';

const SIZE = { 24: styles.s24, 32: styles.s32, 44: styles.s44 } as const;
const VARIANT = {
  plain: '',
  outline: styles.outline,
  filled: styles.filled,
  'on-image': styles.onImage,
} as const;

/**
 * IconButton (G-01; the phone IconButton's API on the web). `label` is required and becomes the
 * accessible name and the tooltip, so `title=` is never needed. Sizes 44 (touch, default), 32
 * (pointer-only dense toolbars) and 24 (inline in dense rows). `selected` makes it a toggle
 * (aria-pressed plus a filled ground, never colour alone); `badge` puts a count on it.
 * Disabled keeps focus (aria-disabled) and reads `disabledReason`. Loading shows a spinner,
 * the only place besides Button where a spinner is allowed.
 */
export function IconButton({
  label,
  icon,
  size = 44,
  variant = 'plain',
  selected,
  badge,
  badgeCap = 99,
  disabled = false,
  disabledReason,
  loading = false,
  shortcut,
  tooltip = true,
  onClick,
  className,
  ref,
  ...rest
}: IconButtonProps & {
  /** A registry name (G-02), drawn at 20 (16 in the 32 and 24 sizes), or a node. */
  icon: IconSlot;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
  'data-testid'?: string;
}) {
  const reasonId = useId();
  if (typeof label !== 'string' || !label.trim()) {
    throw new Error('IconButton needs a label: it is the accessible name and the tooltip.');
  }
  const inactive = disabled || loading;
  const count = badge && badge > 0 ? (badge > badgeCap ? `${badgeCap}+` : String(badge)) : null;
  const button = (
    <button
      ref={ref}
      type="button"
      {...rest}
      aria-label={count ? `${label}, ${count}` : label}
      aria-pressed={selected === undefined ? undefined : selected}
      aria-disabled={inactive || undefined}
      aria-busy={loading || undefined}
      aria-describedby={disabled && disabledReason ? reasonId : undefined}
      data-size={size}
      className={[
        styles.button,
        SIZE[size],
        VARIANT[variant],
        selected ? styles.selected : '',
        className ?? '',
      ].join(' ')}
      onClick={inactive ? (e) => e.preventDefault() : onClick}
    >
      {loading ? (
        <span className={styles.spinner} aria-hidden="true" />
      ) : (
        renderIconSlot(icon, size === 44 ? 20 : 16)
      )}
      {count ? (
        <span className={styles.badge} aria-hidden="true">
          {count}
        </span>
      ) : null}
      {disabled && disabledReason ? (
        <span id={reasonId} className={styles.reason}>
          {disabledReason}
        </span>
      ) : null}
    </button>
  );
  return tooltip ? (
    <Tooltip content={label} shortcut={shortcut} isName>
      {button}
    </Tooltip>
  ) : (
    button
  );
}
