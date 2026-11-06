'use client';

import dynamic from 'next/dynamic';
import styles from './studio.module.css';

/** The studio reads browser storage and WebGL, so it renders in the browser only. */
const PlanStudioApp = dynamic(() => import('./PlanStudioApp'), {
  ssr: false,
  loading: () => (
    <p className={styles.muted} role="status">
      Opening Plan Studio
    </p>
  ),
});

export function PlanStudio() {
  return <PlanStudioApp />;
}
