'use client';

import { useEffect, useSyncExternalStore } from 'react';
import styles from './studio.module.css';
import {
  TIMING_COPY,
  timingAsked,
  timingFigure,
  type TimingKey,
  timingMax,
  timingSubscribe,
  timingVersion,
} from './timing';

const never = () => () => {};

const KEYS: readonly TimingKey[] = ['designs', 'change', 'pan_frame'];

/**
 * BF-150 (D-BF-1501, REVIEW): a hidden timing readout for the walk on the low-end Android phone.
 * Renders nothing unless the address has `?timing=1`. It lists in words the time from "Make my
 * designs" to the options on screen, the time to apply a change, and the slowest frame while a
 * finger or the mouse moves the plan, in milliseconds. It reads no personal data, stores nothing
 * and sends nothing.
 */
export function TimingReadout() {
  // Read from the address in the browser only (the server renders nothing).
  const asked = useSyncExternalStore(
    never,
    () => timingAsked(window.location.search),
    () => false,
  );
  useSyncExternalStore(timingSubscribe, timingVersion, () => 0);
  useEffect(() => {
    if (!asked) return;
    // The slowest frame while the plan is being moved: frames are timed only while a pointer
    // that went down on the plan is still down and moving.
    let moving = false;
    let last = 0;
    let raf = 0;
    const frame = (t: number) => {
      if (!moving) return;
      if (last) timingMax('pan_frame', t - last);
      last = t;
      raf = requestAnimationFrame(frame);
    };
    const down = (e: PointerEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el?.closest('svg[role="application"]')) return;
      moving = true;
      last = 0;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    };
    const up = () => {
      moving = false;
      cancelAnimationFrame(raf);
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      up();
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, [asked]);
  if (!asked) return null;
  return (
    <aside className={styles.timingReadout} aria-label={TIMING_COPY.title} data-testid="timing">
      <p className={styles.timingTitle}>{TIMING_COPY.title}</p>
      <dl>
        {KEYS.map((k) => {
          const v = timingFigure(k);
          return (
            <div key={k}>
              <dt>{TIMING_COPY[k]}</dt>
              <dd data-key={k} data-ms={v ?? undefined}>
                {v === null ? TIMING_COPY.none : TIMING_COPY.ms.replace('{n}', String(v))}
              </dd>
            </div>
          );
        })}
      </dl>
    </aside>
  );
}
