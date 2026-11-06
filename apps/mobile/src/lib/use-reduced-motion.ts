import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * True when the person asked the phone for reduced motion. Components skip press scales and
 * fades while it is true (A11Y; the same query ImageViewer makes inline). Follows the setting
 * if it changes while the screen is open.
 */
export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let live = true;
    // Through Promise.resolve: a platform (or a test double) that answers nothing counts as
    // full motion rather than failing the screen (TC14.5, the toast now asks too).
    new Promise<boolean>((resolve) => resolve(AccessibilityInfo.isReduceMotionEnabled()))
      .then((v) => {
        if (live) setReduce(v === true);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => {
      if (live) setReduce(v);
    });
    return () => {
      live = false;
      sub?.remove?.();
    };
  }, []);
  return reduce;
}
