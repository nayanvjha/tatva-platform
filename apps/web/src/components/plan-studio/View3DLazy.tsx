'use client';

import dynamic from 'next/dynamic';
import styles from './studio.module.css';
import { VIEW3D_COPY } from './View3DPresets';

/**
 * MVP-T52: the 3D view, loaded only when a person opens it. View3D brings three.js and the model
 * loader (about 700 KB of script before compression), which the 2D plan and the home do not need,
 * so it stays out of the bundle that opens Plan Studio. The same props as View3D; while the script
 * arrives it shows the 3D view's own loading words.
 */
export const View3D = dynamic(() => import('./View3D').then((m) => m.View3D), {
  ssr: false,
  loading: () => (
    <p className={styles.muted} role="status">
      {VIEW3D_COPY['view3d.loading']}
    </p>
  ),
});
