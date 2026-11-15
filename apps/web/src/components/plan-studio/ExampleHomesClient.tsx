'use client';

import dynamic from 'next/dynamic';
import { EXAMPLES_COPY } from './examples-page';
import styles from './studio.module.css';

/** The examples page uses browser storage, so it renders in the browser only (BF-012). */
export const ExampleHomesClient = dynamic(() => import('./ExampleHomes'), {
  ssr: false,
  loading: () => (
    <p className={styles.muted} role="status">
      {EXAMPLES_COPY['examples.making']}
    </p>
  ),
});
