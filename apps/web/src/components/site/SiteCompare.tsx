'use client';

import type { SitePageKey } from '@tatva/contracts';
import { useId, useRef, useState } from 'react';
import { SiteImage } from '@/components/images/SiteImage';
import { SIZES } from '@/components/images/site-image';
import { HOME_COPY as C } from '@/content/site/home';
import type { SiteDemo } from '@/lib/site-showcase';
import { webEvent } from '@/lib/web-events';
import styles from './site.module.css';

/**
 * G-04: before and after on one consented, real redesign (the Wall Studio `CompareSlider`
 * pattern): the input under the output, cut at a divider. The control is a real range input
 * (arrow keys, screen readers) with a 44 px target. `site_compare_dragged` once per page view.
 * The "Made with Tatva AI" line sits under the frame.
 */
export function SiteCompare({ demo, page }: { demo: SiteDemo; page: SitePageKey }) {
  const id = useId();
  const [pos, setPos] = useState(50);
  const sent = useRef(false);
  const move = (n: number) => {
    setPos(n);
    if (!sent.current) {
      sent.current = true;
      webEvent('site_compare_dragged', { page });
    }
  };
  return (
    <figure className={styles.compare} data-testid="site-compare">
      <div className={styles.compareFrame}>
        <SiteImage
          fileId={demo.inputFileId}
          alt={demo.inputAlt}
          ratio="landscape"
          sizes={SIZES.full}
        />
        <div className={styles.compareAfter} style={{ clipPath: `inset(0 0 0 ${pos}%)` }}>
          <SiteImage
            fileId={demo.outputFileId}
            alt={demo.alt}
            ratio="landscape"
            sizes={SIZES.full}
          />
        </div>
        <span className={styles.compareDivider} style={{ left: `${pos}%` }} aria-hidden="true" />
      </div>
      <label htmlFor={id} className="visually-hidden">
        {C.compare.handle}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        value={pos}
        className={styles.range}
        aria-valuetext={`${C.compare.before} ${pos}%, ${C.compare.after} ${100 - pos}%`}
        onChange={(e) => move(Number(e.target.value))}
      />
      <figcaption className={`${styles.credit} t-caption`}>{demo.label}</figcaption>
    </figure>
  );
}
