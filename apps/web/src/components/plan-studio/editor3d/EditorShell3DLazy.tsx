'use client';

import dynamic from 'next/dynamic';
import styles from '../studio.module.css';

/**
 * AHS-P05.1: the 3D editor shell, loaded only when `editor_3d` is on and a person opens 3D, so with
 * the switch off no shell code is in the Plan Studio bundle path. The same props as EditorShell3D.
 */
export const EditorShell3D = dynamic(() => import('./EditorShell3D').then((m) => m.EditorShell3D), {
  ssr: false,
  loading: () => (
    <p className={styles.muted} role="status">
      Opening the 3D editor
    </p>
  ),
});
