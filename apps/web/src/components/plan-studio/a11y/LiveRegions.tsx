'use client';

import { useEffect, useState } from 'react';
import styles from '../studio.module.css';
import type { Announcer } from './announce';

const NBSP = String.fromCharCode(160);

/**
 * The two live regions (DS-030): polite for changes, assertive for errors. They exist from the
 * first render, empty, so screen readers are already listening when the first message arrives.
 * A message repeated word for word alternates a trailing no-break space so it is said again.
 */
export function LiveRegions({ announcer }: { announcer: Announcer }) {
  const [polite, setPolite] = useState('');
  const [assertive, setAssertive] = useState('');
  useEffect(
    () =>
      announcer.subscribe((a) => {
        const text = a.n % 2 ? a.text : `${a.text}${NBSP}`;
        if (a.assertive) setAssertive(text);
        else setPolite(text);
      }),
    [announcer],
  );
  return (
    <>
      <div className={styles.srOnly} role="status" aria-live="polite" data-live="polite">
        {polite}
      </div>
      <div className={styles.srOnly} role="alert" aria-live="assertive" data-live="assertive">
        {assertive}
      </div>
    </>
  );
}
