'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Banner } from '@/components/ui/Status';
import { saveMoodboardAsBoard } from './ai-client';
import { isTestAnswer, readMoodboard, runOutcome } from './ai-model';
import { AiFrame, type AiContext } from './AiFrame';
import { MOODBOARD, PROGRESS, TEST_ANSWER, slugName } from './copy';
import { AiTag, StatePanel, Stages, Swatch, useRun } from './parts';
import { AI_HUB_PATH, aiMoodboardPath } from './paths';
import styles from './ai.module.css';

export function MoodboardViewPage({ id }: { id: string }) {
  return (
    <AiFrame title={MOODBOARD.title} here={aiMoodboardPath(id)}>
      {(ctx) => <MoodboardView ctx={ctx} id={id} />}
    </AiFrame>
  );
}

const STAGES = [PROGRESS.queued, MOODBOARD.generating[0], MOODBOARD.making, PROGRESS.finishing];

/**
 * Web AI-06 AI moodboard: colours with their names, materials and a furniture direction, in words
 * and colour values only (OD-09: no pictures are made), marked Made with AI. "Save as board" makes
 * a private board through the boards service (D-TB-28).
 */
export function MoodboardView({ ctx, id }: { ctx: AiContext; id: string }) {
  const { load, reload } = useRun(id);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (load.k === 'loading') return <p role="status">{MOODBOARD.making}</p>;
  if (load.k === 'failed')
    return (
      <Banner
        tone="danger"
        title={MOODBOARD.failed}
        action={
          <div className={styles.actions}>
            <Button variant="secondary" size="sm" onClick={reload}>
              {MOODBOARD.tryAgain}
            </Button>
          </div>
        }
      />
    );
  if (load.working) return <Stages labels={STAGES} run={load.run} />;

  const outcome = runOutcome(load.run);
  if (outcome === 'blocked')
    return (
      <Banner
        tone="neutral"
        title={MOODBOARD.blocked}
        action={<Link href={AI_HUB_PATH}>{MOODBOARD.tryAgain}</Link>}
      />
    );
  if (outcome !== 'done' && outcome !== 'validation_removed')
    return (
      <StatePanel
        state={
          outcome === 'working' || outcome === 'cancelled' || outcome === 'unclear'
            ? 'failed'
            : outcome
        }
      />
    );
  const board = readMoodboard(load.run);
  if (!board) return <StatePanel state="empty_output" />;

  async function save() {
    setSaving(true);
    setError(null);
    const r = await saveMoodboardAsBoard(id);
    setSaving(false);
    if (!r.ok) return setError(MOODBOARD.saveFailed);
    setSaved(true);
  }

  return (
    <>
      <div className={styles.actions}>
        <AiTag text={MOODBOARD.tag} />
        {isTestAnswer(ctx.status) ? <span className={styles.badge}>{TEST_ANSWER}</span> : null}
      </div>
      {outcome === 'validation_removed' ? <StatePanel state="validation_removed" /> : null}
      {board.one_line ? <p className="t-body-lg">{board.one_line}</p> : null}

      <section className={styles.section} aria-labelledby="mb-colour">
        <h2 id="mb-colour" className="t-title-3">
          {MOODBOARD.colour}
        </h2>
        <ul className={styles.colours}>
          {board.colours.map((c) => (
            <li key={c.hex} className={styles.colour}>
              <Swatch hex={c.hex} />
              <span>{c.name}</span>
              <span className={styles.meta}>{c.hex}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className={styles.section} aria-labelledby="mb-materials">
        <h2 id="mb-materials" className="t-title-3">
          {MOODBOARD.materials}
        </h2>
        <p>{board.materials.map(slugName).join(', ')}</p>
      </section>
      <section className={styles.section} aria-labelledby="mb-furniture">
        <h2 id="mb-furniture" className="t-title-3">
          {MOODBOARD.furniture}
        </h2>
        <p>{board.furniture_direction.map(slugName).join(', ')}</p>
      </section>
      <p className={styles.meta}>{MOODBOARD.noImages}</p>

      {error ? <Banner tone="danger" urgent title={error} /> : null}
      {saved ? (
        <Banner tone="success" urgent title={MOODBOARD.saved} />
      ) : (
        <div className={styles.actions}>
          <Button loading={saving} loadingLabel={MOODBOARD.saving} onClick={() => void save()}>
            {MOODBOARD.save}
          </Button>
        </div>
      )}
    </>
  );
}
