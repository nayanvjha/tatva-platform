'use client';

import { useState } from 'react';
import { SiteImage } from '@/components/images/SiteImage';
import { SIZES } from '@/components/images/site-image';
import { HOME_COPY as C } from '@/content/site/home';
import type { ScenePair } from '@/lib/site-showcase';
import { webEvent } from '@/lib/web-events';
import styles from './site.module.css';

type Mood = 'daylight' | 'evening';

/**
 * G-04 (05_WEBSITE section 6): one real room in two real lights. A two-state control
 * (`aria-pressed`) cross-fades in 300 ms, instantly under reduced motion (the global rule). With
 * only one image the control is absent and the single image shows. The evening image loads lazily
 * after first paint.
 */
export function SceneToggle({ scene }: { scene: ScenePair }) {
  const [mood, setMood] = useState<Mood>('daylight');
  const evening = scene.evening;
  const pick = (m: Mood) => {
    if (m === mood) return;
    setMood(m);
    webEvent('site_toggle_used', { mood: m });
  };
  const shown = mood === 'evening' && evening ? evening : scene.daylight;
  return (
    <div className={styles.scene} data-testid="site-scene">
      <div className={styles.sceneStack}>
        <div className={styles.sceneLayer} data-visible={mood === 'daylight'}>
          <SiteImage
            fileId={scene.daylight.fileId}
            alt={scene.daylight.alt}
            ratio="wide"
            sizes={SIZES.full}
            priority
          />
        </div>
        {evening ? (
          <div
            className={styles.sceneLayer}
            data-visible={mood === 'evening'}
            aria-hidden={mood !== 'evening'}
          >
            <SiteImage fileId={evening.fileId} alt={evening.alt} ratio="wide" sizes={SIZES.full} />
          </div>
        ) : null}
      </div>
      <p className={`${styles.credit} t-caption`}>{shown.credit}</p>
      {evening ? (
        <div className={styles.toggle} role="group" aria-label={C.scene.toggleLabel}>
          {(['daylight', 'evening'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={styles.toggleButton}
              aria-pressed={mood === m}
              onClick={() => pick(m)}
            >
              {m === 'daylight' ? C.scene.daylight : C.scene.evening}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
