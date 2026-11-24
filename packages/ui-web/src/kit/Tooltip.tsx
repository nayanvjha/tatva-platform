'use client';

import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import styles from './Tooltip.module.css';

/** Hover delay before a tooltip shows (motion token tooltip-delay). Keyboard focus shows at once. */
export const TOOLTIP_DELAY_MS = 400;

/**
 * Tooltip (G-01, 04_DESIGN_SYSTEM.md section 11). Shows after 400 ms of hover or at once on
 * keyboard focus; Escape, blur and pointer-out hide it. Text only: `content` and `shortcut` are
 * strings, never HTML. It is never the only label: when `content` repeats the trigger's own
 * accessible name (`isName`), only the shortcut is linked by aria-describedby.
 */
export function Tooltip({
  content,
  shortcut,
  isName = false,
  placement = 'above',
  children,
}: {
  content: string;
  shortcut?: string;
  /** True when `content` is already the trigger's accessible name (an IconButton label). */
  isName?: boolean;
  placement?: 'above' | 'below';
  children: ReactElement<{ 'aria-describedby'?: string }>;
}) {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const shortcutId = `${id}-key`;

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);

  const describedBy = isName ? (shortcut ? shortcutId : undefined) : id;
  const trigger = isValidElement(children)
    ? cloneElement(children, {
        'aria-describedby':
          [children.props['aria-describedby'], describedBy].filter(Boolean).join(' ') || undefined,
      })
    : children;

  return (
    <span
      className={styles.anchor}
      onPointerEnter={() => {
        clear();
        timer.current = setTimeout(() => setShown(true), TOOLTIP_DELAY_MS);
      }}
      onPointerLeave={() => {
        clear();
        setShown(false);
      }}
      onFocus={() => {
        clear();
        setShown(true);
      }}
      onBlur={() => {
        clear();
        setShown(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && shown) {
          e.stopPropagation();
          setShown(false);
        }
      }}
    >
      {trigger}
      <span
        id={id}
        role="tooltip"
        hidden={!shown}
        className={`${styles.tip} ${placement === 'below' ? styles.below : ''}`}
      >
        {content}
        {shortcut ? (
          <span id={shortcutId} className={styles.shortcut}>
            {shortcut}
          </span>
        ) : null}
      </span>
    </span>
  );
}
