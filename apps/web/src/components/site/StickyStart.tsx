'use client';

import { useEffect, useState } from 'react';
import { buttonClass } from '@tatva/ui-web';
import { SiteCta } from './SiteCta';
import styles from './site.module.css';

/**
 * G-04 (05_WEBSITE section 7): on phone widths, a bottom bar with "Start designing" once the hero
 * has scrolled away. Hidden from 768 px by CSS.
 */
export function StickyStart({
  heroId,
  targetId,
  label,
}: {
  heroId: string;
  targetId: string;
  label: string;
}) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const hero = document.getElementById(heroId);
    if (!hero || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) setShow(!e.isIntersecting && e.boundingClientRect.top < 0);
    });
    io.observe(hero);
    return () => io.disconnect();
  }, [heroId]);
  if (!show) return null;
  return (
    <div className={styles.sticky} data-testid="sticky-start">
      <SiteCta
        page="home"
        cta="start_designing"
        href={`#${targetId}`}
        className={buttonClass('primary', 'lg')}
      >
        {label}
      </SiteCta>
    </div>
  );
}
