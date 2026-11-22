'use client';

import Link from 'next/link';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { featureState } from '@/components/ai-helpers/ai-model';
import { buttonClass } from '@/components/ui/button-class';
import { WALL } from './copy';
import { WALL_PATH, WALL_START_PATH } from './paths';
import { WallFrame } from './WallFrame';
import styles from './wall.module.css';

export function WallIntroPage() {
  return (
    <WallFrame title={WALL.title} here={WALL_PATH}>
      {(ctx) => <WallIntro ctx={ctx} />}
    </WallFrame>
  );
}

/** "Design your wall": what happens in three steps, and one way in. */
export function WallIntro({ ctx }: { ctx: AiContext }) {
  const on = featureState(ctx.features, 'ai_redesign') === 'on';
  return (
    <>
      <p className={styles.lede}>{WALL.lead}</p>
      <section className={styles.card} aria-labelledby="wall-steps">
        <h2 id="wall-steps" className="t-title-3">
          {WALL.stepsTitle}
        </h2>
        <ol className={styles.steps}>
          {WALL.steps.map((s, i) => (
            <li key={s.title} className={styles.step}>
              <span className={styles.stepNumber} aria-hidden="true">
                {i + 1}
              </span>
              <span className={styles.stepText}>
                <span className={styles.stepTitle}>{s.title}</span>
                <span className={styles.meta}>{s.body}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
      {on ? null : <p className={styles.meta}>{WALL.notOnYet}</p>}
      <Link className={buttonClass('primary', 'md', true)} href={WALL_START_PATH}>
        {WALL.start}
      </Link>
      <p className={styles.meta}>{WALL.honesty}</p>
    </>
  );
}
