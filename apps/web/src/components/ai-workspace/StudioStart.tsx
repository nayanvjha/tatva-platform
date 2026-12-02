'use client';

/*
 * AI3-14: "Start a design" on the Studio home (web). Only starts that exist are listed: a photo of
 * the room (the workspace's own new design) and a floor plan (Plan Studio, only while its server
 * switch is on). "Start from an idea" (AI3-07) and "Your designs" stay their own sections below.
 * The web has no moodboard list, so no moodboard start is shown here (the phone shows its boards).
 */

import Link from 'next/link';
import { useId } from 'react';
import { useOnline } from '@/components/ui/useOnline';
import { WORKSPACE_PATH } from './paths';
import { UX_COPY } from './studio-ux';
import styles from './workspace.module.css';

export const PLAN_STUDIO_PATH = '/studio/plan';

export function StudioStart({ plan }: { plan: boolean }) {
  const headingId = useId();
  const online = useOnline();
  if (!online && !plan) return null;
  return (
    <section className={styles.panel} aria-labelledby={headingId} data-studio-start="">
      <h2 id={headingId} className="t-title-3">
        {UX_COPY.startTitle}
      </h2>
      <ul className={styles.spine}>
        {online ? (
          <li>
            <Link className={styles.spineStep} href={`${WORKSPACE_PATH}?new=1`} data-start="photo">
              <span className={styles.spineText}>
                <span>{UX_COPY.startPhoto}</span>
                <span className={styles.meta}>{UX_COPY.startPhotoBody}</span>
              </span>
            </Link>
          </li>
        ) : null}
        {plan ? (
          <li>
            <Link className={styles.spineStep} href={PLAN_STUDIO_PATH} data-start="plan">
              <span className={styles.spineText}>
                <span>{UX_COPY.startPlan}</span>
                <span className={styles.meta}>{UX_COPY.startPlanBody}</span>
              </span>
            </Link>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
