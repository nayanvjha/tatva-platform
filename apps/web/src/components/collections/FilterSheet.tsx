'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import styles from './collections.module.css';

/** Filters in a disclosure below 1024 px (the sheet), always open from 1024 px (the filter bar). */
export function FilterSheet({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      if (ref.current && mq.matches) ref.current.open = true;
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return (
    <details ref={ref} className={styles.sheet}>
      <summary>Filters</summary>
      {children}
    </details>
  );
}
