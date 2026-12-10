'use client';

import type { RoomReadingFindings, RoomType } from '@tatva/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { SelectField } from '@/components/ui/Field';
import { Banner } from '@/components/ui/Status';
import { aiError, correctRoom, createMoodboard, readFindings } from './ai-client';
import {
  aiErrorView,
  type AiErrorView,
  featureState,
  isTestAnswer,
  readAnalysis,
  runOutcome,
} from './ai-model';
import { AiFrame, type AiContext } from './AiFrame';
import { FINDINGS, PHOTO, READING, ROOMS, TEST_ANSWER, roomName, slugName } from './copy';
import { AiTag, ErrorView, StatePanel, Swatch, useRun } from './parts';
import { AI_ROOM_PATH, aiMoodboardPath, aiReadingPath, newBriefFromReading } from './paths';
import styles from './ai.module.css';

export function RoomReadingPage({ id }: { id: string }) {
  return (
    <AiFrame title={READING.title} here={aiReadingPath(id)}>
      {(ctx) => <RoomReading ctx={ctx} id={id} />}
    </AiFrame>
  );
}

/**
 * Web AI-03 "Your room": what the reading saw (room, furniture, palette, style, lighting, notes)
 * marked Made with AI, with no sizes ever, the findings of a multi-photo room when they exist, the
 * person's room correction, and the next steps behind their own switches.
 */
export function RoomReading({ ctx, id }: { ctx: AiContext; id: string }) {
  const router = useRouter();
  const { load, setRun, reload } = useRun(id);
  const [findings, setFindings] = useState<RoomReadingFindings | null>(null);
  const [room, setRoom] = useState<RoomType | ''>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<AiErrorView | null>(null);
  const [starting, setStarting] = useState(false);

  const run = load.k === 'ready' ? load.run : null;
  const done = run !== null && runOutcome(run) === 'done';
  useEffect(() => {
    if (!done) return;
    let live = true;
    // Only a reading of a saved room has findings; a 404 simply means none.
    void readFindings(id).then((r) => live && r.ok && setFindings(r.data));
    return () => {
      live = false;
    };
  }, [done, id]);

  if (load.k === 'loading') return <p role="status">{READING.loading}</p>;
  if (load.k === 'failed')
    return (
      <Banner
        tone="danger"
        title={READING.readingFailedTitle}
        message={READING.readingFailedMessage}
        action={
          <div className={styles.actions}>
            <Button variant="secondary" size="sm" onClick={reload}>
              {PHOTO.tryAgain}
            </Button>
          </div>
        }
      />
    );
  if (load.working) return <p role="status">{PHOTO.reading}</p>;

  const outcome = runOutcome(load.run);
  if (outcome === 'blocked' || outcome === 'unclear')
    return (
      <Banner
        tone="neutral"
        title={READING.blockedTitle}
        message={READING.blockedMessage}
        action={<Link href={AI_ROOM_PATH}>{READING.chooseAnother}</Link>}
      />
    );
  if (outcome !== 'done')
    return (
      <StatePanel
        state={outcome === 'working' || outcome === 'cancelled' ? 'failed' : outcome}
        action={<Link href={AI_ROOM_PATH}>{READING.chooseAnother}</Link>}
      />
    );
  const view = readAnalysis(load.run);
  if (!view) return <StatePanel state="empty_output" />;
  const a = view.analysis;

  async function saveRoom() {
    if (!room) return;
    setSaving(true);
    setError(null);
    const r = await correctRoom(id, { room_type: room });
    setSaving(false);
    if (!r.ok) return setError(READING.saveFailed);
    setRun(r.data);
    setRoom('');
  }

  async function moodboard() {
    setStarting(true);
    setError(null);
    const r = await createMoodboard({ from: { analysis_run_id: id } });
    setStarting(false);
    if (!r.ok) return setError(aiErrorView(r, aiError(r)));
    router.push(aiMoodboardPath(r.data.id));
  }

  const briefOn = featureState(ctx.features, 'design_brief') === 'on';
  const moodOn =
    featureState(ctx.features, 'moodboard') === 'on' &&
    ctx.status?.capabilities.moodboard?.enabled !== false;

  return (
    <>
      <div className={styles.actions}>
        <AiTag />
        {isTestAnswer(ctx.status) ? <span className={styles.badge}>{TEST_ANSWER}</span> : null}
      </div>
      <p className={styles.meta}>{READING.noSize}</p>
      {load.run.error_code === 'VALIDATION_REMOVED_CONTENT' ? (
        <StatePanel state="validation_removed" />
      ) : null}

      <section className={styles.section} aria-labelledby="reading-heading">
        <h2 id="reading-heading" className="t-title-2">
          {READING.heading}
        </h2>
        <dl className={styles.facts}>
          <dt>{READING.room}</dt>
          <dd>
            {view.room ? roomName(view.room) : READING.unclearTitle}
            {view.roomEdited ? (
              <span className={styles.meta}>{` · ${READING.editedByYou}`}</span>
            ) : null}
            {!view.room || a.room_type_confidence === 'low' ? (
              <span className={styles.meta}>{` ${READING.unclearMessage}`}</span>
            ) : null}
          </dd>
          <dt>{READING.furniture}</dt>
          <dd>
            {a.visible_furniture.length
              ? a.visible_furniture.map(slugName).join(', ')
              : READING.none}
          </dd>
          <dt>{READING.palette}</dt>
          <dd>
            {a.warnings.includes('too_dark') ? (
              <span className={styles.meta}>{READING.coloursUnclear}</span>
            ) : null}
            <span className={styles.swatches}>
              {a.palette.map((hex) => (
                <Swatch key={hex} hex={hex} label={hex} />
              ))}
            </span>
          </dd>
          <dt>{READING.style}</dt>
          <dd>
            {a.current_style.length
              ? a.current_style.map(slugName).join(', ')
              : READING.styleUnclear}
          </dd>
          <dt>{READING.lighting}</dt>
          <dd>{a.lighting.length ? a.lighting.map(slugName).join(', ') : READING.none}</dd>
          {a.notes.length ? (
            <>
              <dt>{READING.notes}</dt>
              <dd>
                <ul className={styles.plain}>
                  {a.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </dd>
            </>
          ) : null}
        </dl>
        <div className={styles.form}>
          <SelectField
            label={READING.roomQuestion}
            value={room}
            onChange={(e) => setRoom(e.target.value as RoomType | '')}
          >
            <option value="">{view.room ? roomName(view.room) : READING.roomQuestion}</option>
            {ROOMS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </SelectField>
          <div>
            <Button
              variant="secondary"
              size="sm"
              disabled={!room}
              loading={saving}
              onClick={() => void saveRoom()}
            >
              {READING.saveRoom}
            </Button>
          </div>
        </div>
      </section>

      {findings?.details ? <Findings findings={findings} /> : null}

      <ErrorView error={error} />

      <section className={styles.section} aria-labelledby="reading-next">
        <h2 id="reading-next" className="t-title-3">
          {READING.whatNext}
        </h2>
        <div className={styles.actions}>
          {briefOn ? <Link href={newBriefFromReading(id)}>{READING.buildBrief}</Link> : null}
          {moodOn ? (
            <Button variant="secondary" loading={starting} onClick={() => void moodboard()}>
              {READING.makeMoodboard}
            </Button>
          ) : null}
        </div>
        {featureState(ctx.features, 'ai_redesign') !== 'off' ? (
          <p className={styles.meta}>{READING.redesignLater}</p>
        ) : null}
      </section>
    </>
  );
}

function Findings({ findings }: { findings: RoomReadingFindings }) {
  const d = findings.details!;
  const conf = (c: 'high' | 'medium' | 'low') => FINDINGS.confidence[c];
  const walls = findings.edits.walls_visible ?? d.walls_visible;
  return (
    <section className={styles.section} aria-labelledby="findings">
      <h2 id="findings" className="t-title-3">
        {FINDINGS.title}
      </h2>
      <dl className={styles.facts}>
        <dt>{FINDINGS.walls}</dt>
        <dd>{FINDINGS.wallsValue[walls]}</dd>
        <dt>{FINDINGS.openings}</dt>
        <dd>
          {d.openings.length
            ? d.openings
                .map((o) => `${FINDINGS.opening[o.kind]} (${conf(o.confidence)})`)
                .join(', ')
            : FINDINGS.none}
        </dd>
        <dt>{FINDINGS.materials}</dt>
        <dd>
          {d.materials.length
            ? d.materials
                .map(
                  (m) =>
                    `${FINDINGS.surface[m.surface]}: ${slugName(m.material)} (${conf(m.confidence)})`,
                )
                .join(', ')
            : FINDINGS.none}
        </dd>
      </dl>
      {findings.provenance ? (
        <p className={styles.meta}>{FINDINGS.provenance(findings.provenance.photo_count)}</p>
      ) : null}
    </section>
  );
}
