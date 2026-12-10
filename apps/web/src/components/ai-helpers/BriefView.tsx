'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { TextAreaField } from '@/components/ui/Field';
import { Banner } from '@/components/ui/Status';
import { aiError, createMoodboard, editBrief } from './ai-client';
import {
  aiDraft,
  type AiErrorView,
  aiErrorView,
  type EditableSection,
  featureState,
  formatDay,
  isTestAnswer,
  latestVersion,
  PHONE_RE,
  runOutcome,
  sectionText,
  sectionValue,
} from './ai-model';
import { AiFrame, type AiContext } from './AiFrame';
import { BRIEF, BRIEF_SECTIONS, PROGRESS, TEST_ANSWER } from './copy';
import { AiTag, ErrorView, Stages, StatePanel, useRun } from './parts';
import { AI_NEW_BRIEF_PATH, aiBriefPath, aiMoodboardPath } from './paths';
import styles from './ai.module.css';

export function BriefViewPage({ id }: { id: string }) {
  return (
    <AiFrame title={BRIEF.title} here={aiBriefPath(id)}>
      {(ctx) => <BriefView ctx={ctx} id={id} />}
    </AiFrame>
  );
}

/** GenerationProgress stages for a brief, by `stageIndex` (queued, check, generate, finish). */
const STAGES = [PROGRESS.queued, BRIEF.readingAnswers, BRIEF.writingBrief, PROGRESS.finishing];

/**
 * Web AI-05 design brief, the document: progress while it is written, then the sections marked
 * Made with AI, each editable with "Restore Tatva AI draft". A sent version is locked and a change
 * makes a new version (D-TB-25). Sending to a professional stays in the app, where conversations
 * live. "Make a moodboard from this brief" shows while the moodboard helper is on.
 */
export function BriefView({ ctx, id }: { ctx: AiContext; id: string }) {
  const router = useRouter();
  const { load, setRun, reload } = useRun(id);
  const [editing, setEditing] = useState<EditableSection | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [error, setError] = useState<AiErrorView | null>(null);
  const [starting, setStarting] = useState(false);

  if (load.k === 'loading') return <p role="status">{BRIEF.readingAnswers}</p>;
  if (load.k === 'failed')
    return (
      <Banner
        tone="danger"
        title={BRIEF.failed}
        action={
          <div className={styles.actions}>
            <Button variant="secondary" size="sm" onClick={reload}>
              {BRIEF.tryAgain}
            </Button>
          </div>
        }
      />
    );
  if (load.working) return <Stages labels={STAGES} run={load.run} />;

  const run = load.run;
  const outcome = runOutcome(run);
  if (outcome === 'blocked')
    return (
      <Banner
        tone="neutral"
        title={BRIEF.blocked}
        action={<Link href={AI_NEW_BRIEF_PATH}>{BRIEF.changeAnswers}</Link>}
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
        action={<Link href={AI_NEW_BRIEF_PATH}>{BRIEF.tryAgain}</Link>}
      />
    );
  const version = latestVersion(run);
  const original = aiDraft(run);
  if (!version) return <StatePanel state="empty_output" />;
  const locked = !!version.sent_at;

  async function save(key: EditableSection, value: string, asNew: boolean) {
    if (PHONE_RE.test(value)) return setEditError(BRIEF.phoneTyped);
    setBusy(true);
    setEditError(null);
    const r = await editBrief(id, {
      ...(asNew ? { new_version: true } : {}),
      sections: { [key]: sectionValue(key, value) },
    });
    setBusy(false);
    if (!r.ok) return setEditError(r.code === 'AI_BRIEF_LOCKED' ? aiError(r) : BRIEF.saveFailed);
    setRun(r.data);
    setEditing(null);
  }

  async function moodboard() {
    setStarting(true);
    setError(null);
    const r = await createMoodboard({ from: { brief_run_id: id } });
    setStarting(false);
    if (!r.ok) return setError(aiErrorView(r, aiError(r)));
    router.push(aiMoodboardPath(r.data.id));
  }

  const moodOn =
    featureState(ctx.features, 'moodboard') === 'on' &&
    ctx.status?.capabilities.moodboard?.enabled !== false;

  return (
    <>
      <div className={styles.actions}>
        <AiTag />
        {isTestAnswer(ctx.status) ? <span className={styles.badge}>{TEST_ANSWER}</span> : null}
      </div>
      <p className={styles.meta}>{BRIEF.infoBar}</p>
      {outcome === 'validation_removed' ? <StatePanel state="validation_removed" /> : null}
      {locked ? (
        <Banner
          tone="info"
          title={BRIEF.lockedTitle}
          message={`${BRIEF.lockedMessage} ${BRIEF.sent(formatDay(version.sent_at!))}.`}
        />
      ) : null}

      <article className={styles.document}>
        {BRIEF_SECTIONS.map(({ key, title }) => {
          const value = version.sections[key];
          const editable = key !== 'timeline';
          const edited =
            editable &&
            original !== null &&
            JSON.stringify(original[key]) !== JSON.stringify(value);
          return (
            <section key={key} className={styles.section} aria-labelledby={`brief-${key}`}>
              <div className={styles.rowTop}>
                <h2 id={`brief-${key}`} className="t-title-3">
                  {title}
                </h2>
                {edited ? <span className={styles.badge}>{BRIEF.editedByYou}</span> : null}
              </div>
              {editing === key ? (
                <div className={styles.form}>
                  <TextAreaField
                    label={BRIEF.edit(title.toLowerCase())}
                    helper={key === 'questions_for_professional' ? BRIEF.questionsHelp : undefined}
                    error={editError}
                    value={text}
                    rows={key === 'questions_for_professional' ? 6 : 4}
                    maxLength={1500}
                    onChange={(e) => setText(e.target.value)}
                  />
                  <div className={styles.actions}>
                    <Button
                      size="sm"
                      loading={busy}
                      loadingLabel={BRIEF.saving}
                      onClick={() => void save(key, text, locked)}
                    >
                      {locked ? BRIEF.newVersion : BRIEF.save}
                    </Button>
                    {original && edited ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => setText(sectionText(original, key))}
                      >
                        {BRIEF.restore}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="tertiary"
                      disabled={busy}
                      onClick={() => {
                        setEditing(null);
                        setEditError(null);
                      }}
                    >
                      {BRIEF.cancel}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  {Array.isArray(value) ? (
                    <ul className={styles.plain}>
                      {value.map((q) => (
                        <li key={q}>{q}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className={styles.prose}>{value}</p>
                  )}
                  {editable ? (
                    <div>
                      <Button
                        size="sm"
                        variant="tertiary"
                        onClick={() => {
                          setEditing(key);
                          setEditError(null);
                          setText(sectionText(version.sections, key));
                        }}
                      >
                        {BRIEF.edit(title.toLowerCase())}
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </section>
          );
        })}
      </article>

      <ErrorView error={error} />
      <div className={styles.actions}>
        {moodOn ? (
          <Button loading={starting} onClick={() => void moodboard()}>
            {BRIEF.makeMoodboard}
          </Button>
        ) : null}
      </div>
      <p className={styles.meta}>{BRIEF.sendInApp}</p>
    </>
  );
}
