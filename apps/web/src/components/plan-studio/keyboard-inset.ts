'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * BF-150 (D-BF-1500, REVIEW): how far the on-screen keyboard reaches up from the bottom of the
 * layout viewport, so the conversation sheet (its composer and the question card) can be lifted
 * above it. Chrome on Android with `interactive-widget=resizes-content` shrinks the layout
 * viewport itself, so this is 0 there; iOS Safari keeps the layout viewport and shrinks only the
 * visual viewport, so this is the keyboard's height. Pure: the hook below keeps the listeners.
 */
export interface VisualViewportLike {
  height: number;
  offsetTop: number;
}

/**
 * The pixels to lift: the layout viewport's height minus the visible part and its offset. A
 * missing visual viewport (an old browser) or a nonsense reading lifts nothing.
 */
export function keyboardInset(
  vv: VisualViewportLike | null | undefined,
  innerHeight: number,
): number {
  if (!vv) return 0;
  const { height, offsetTop } = vv;
  if (!Number.isFinite(height) || !Number.isFinite(offsetTop) || !Number.isFinite(innerHeight))
    return 0;
  const kb = innerHeight - height - Math.max(0, offsetTop);
  // Under one pixel is rounding, not a keyboard; never more than the whole window.
  if (kb < 1) return 0;
  return Math.round(Math.min(kb, innerHeight));
}

/**
 * The keyboard inset now, followed through the visual viewport's resize and scroll events while
 * `active`. Falls back to 0 (nothing harmful) when `window.visualViewport` is missing.
 */
export function useKeyboardInset(active: boolean): number {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!active || typeof window === 'undefined') return () => {};
      const vv = window.visualViewport ?? null;
      vv?.addEventListener('resize', changed);
      vv?.addEventListener('scroll', changed);
      window.addEventListener('resize', changed);
      return () => {
        vv?.removeEventListener('resize', changed);
        vv?.removeEventListener('scroll', changed);
        window.removeEventListener('resize', changed);
      };
    },
    [active],
  );
  const read = () =>
    active && typeof window !== 'undefined'
      ? keyboardInset(window.visualViewport ?? null, window.innerHeight)
      : 0;
  return useSyncExternalStore(subscribe, read, () => 0);
}
