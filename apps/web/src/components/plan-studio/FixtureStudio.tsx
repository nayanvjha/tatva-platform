'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Editor } from './Editor';
import { fixturePlan, type PlanFixtureId } from './fixture';
import styles from './studio.module.css';

/** Opens a test plan straight in the editor (performance and behaviour checks only, DS-027). */
export default function FixtureStudio({ fixture }: { fixture: PlanFixtureId }) {
  const router = useRouter();
  const [plan] = useState(() => fixturePlan(fixture));
  return (
    <>
      <p className={`${styles.badge} ${styles.badgeWarn} ${styles.fixtureBadge}`} role="status">
        Test plan
      </p>
      <Editor
        planId={`fixture-${fixture}`}
        initial={plan}
        underlayUrl={null}
        onExit={() => router.push('/studio/plan')}
      />
    </>
  );
}
