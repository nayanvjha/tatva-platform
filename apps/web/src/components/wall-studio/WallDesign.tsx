'use client';

import type { RedesignKeep } from '@tatva/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { featureState, needsConsent } from '@/components/ai-helpers/ai-model';
import { StatePanel, UsageLine } from '@/components/ai-helpers/parts';
import { AI_HUB_PATH } from '@/components/ai-helpers/paths';
import { ERRORS } from '@/components/ai-helpers/copy';
import { Button } from '@/components/ui/Button';
import { Banner } from '@/components/ui/Status';
import { DESIGN, WALL } from './copy';
import { WALL_START_PATH, wallDesignPath, wallResultPath } from './paths';
import { WallFrame } from './WallFrame';
import { createRedesign } from './wall-client';
import {
  EMPTY_WALL_ANSWERS,
  WALL_BUDGETS,
  WALL_DESIGNS_MAX,
  WALL_KEEPS,
  WALL_TEXT_MAX,
  appendWords,
  createBody,
  hasWords,
  startProblem,
  type WallAnswers,
} from './wall-model';
import styles from './wall.module.css';

export function WallDesignPage({ setId }: { setId: string }) {
  return (
    <WallFrame title={DESIGN.title} here={wallDesignPath(setId)}>
      {(ctx) => <WallDesign ctx={ctx} setId={setId} />}
    </WallFrame>
  );
}

/**
 * A few words: what the person has in mind (200 characters, with suggestions), how much should
 * change, what to keep and how many designs. "Make my designs" starts a room redesign of the saved
 * wall. While designs are not switched on, the button is replaced by a calm panel.
 */
export function WallDesign({ ctx, setId }: { ctx: AiContext; setId: string }) {
  const router = useRouter();
  const ids = useId();
  const [a, setA] = useState<WallAnswers>(EMPTY_WALL_ANSWERS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notSetUp, setNotSetUp] = useState(false);

  const on = featureState(ctx.features, 'ai_redesign') === 'on' && !notSetUp;
  const status = ctx.status;
  const usage = status?.capabilities.room_redesign;
  const paused = !!status && (status.paused || !status.enabled);
  const usedUp = usage?.remaining === 0;
  const asks = needsConsent(status);

  const set = (p: Partial<WallAnswers>) => setA((x) => ({ ...x, ...p }));
  const toggleKeep = (k: RedesignKeep) =>
    set({ keep: a.keep.includes(k) ? a.keep.filter((x) => x !== k) : [...a.keep, k] });

  async function make() {
    setBusy(true);
    setError(null);
    const r = await createRedesign(createBody(setId, a));
    if (!r.ok) {
      setBusy(false);
      const p = startProblem(r);
      if (p.kind === 'not_set_up') return setNotSetUp(true);
      if (p.kind === 'consent') {
        // The status was out of date: read it again; the next press shows the consent step.
        ctx.reloadStatus();
        return setError(ERRORS.AI_CONSENT_REQUIRED);
      }
      return setError(p.text);
    }
    router.push(wallResultPath(r.data.run.id));
  }

  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        if (!on || busy || paused || usedUp) return;
        ctx.withConsent(() => void make());
      }}
    >
      {asks && on ? (
        <section className={styles.card} aria-labelledby={`${ids}-consent`}>
          <h2 id={`${ids}-consent`} className="t-title-3">
            {DESIGN.consentTitle}
          </h2>
          <p className={styles.lede}>{DESIGN.consentBody}</p>
          <div>
            <Button variant="secondary" onClick={ctx.openConsent}>
              {DESIGN.consentReview}
            </Button>
          </div>
        </section>
      ) : null}
      {paused ? <StatePanel state="service_paused" /> : null}
      {usedUp ? <StatePanel state="limit_reached" /> : null}
      <UsageLine status={usage} />

      <div className={styles.field}>
        <label htmlFor={`${ids}-idea`} className={styles.label}>
          {DESIGN.idea}
        </label>
        <p id={`${ids}-idea-help`} className={styles.meta}>
          {DESIGN.ideaHelp}
        </p>
        <textarea
          id={`${ids}-idea`}
          className={styles.textarea}
          value={a.text}
          maxLength={WALL_TEXT_MAX}
          rows={3}
          aria-describedby={`${ids}-idea-help ${ids}-idea-count`}
          onChange={(e) => set({ text: e.target.value.slice(0, WALL_TEXT_MAX) })}
        />
        <p id={`${ids}-idea-count`} className={styles.meta} aria-live="polite">
          {DESIGN.counter(a.text.length, WALL_TEXT_MAX)}
        </p>
        <div className={styles.chips} role="group" aria-label={DESIGN.chipsLabel}>
          {DESIGN.chips.map((c) => {
            const added = hasWords(a.text, c);
            return (
              <button
                key={c}
                type="button"
                className={styles.chip}
                aria-pressed={added}
                onClick={() => set({ text: appendWords(a.text, c) })}
              >
                {c}
              </button>
            );
          })}
        </div>
      </div>

      <fieldset className={styles.fieldset}>
        <legend className={styles.label}>{DESIGN.change}</legend>
        <div className={styles.segmented}>
          {WALL_BUDGETS.map((b) => (
            <label key={b} className={styles.segment}>
              <input
                type="radio"
                name={`${ids}-budget`}
                value={b}
                checked={a.budget === b}
                onChange={() => set({ budget: b })}
              />
              <span>{DESIGN.budget[b].label}</span>
            </label>
          ))}
        </div>
        <p className={styles.meta}>{DESIGN.budget[a.budget].help}</p>
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend className={styles.label}>{DESIGN.keep}</legend>
        <p className={styles.meta}>{DESIGN.keepHelp}</p>
        <div className={styles.chips}>
          {WALL_KEEPS.map((k) => (
            <label key={k} className={styles.chipCheck}>
              <input
                type="checkbox"
                value={k}
                checked={a.keep.includes(k)}
                onChange={() => toggleKeep(k)}
              />
              <span>{DESIGN.keepWords[k]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend className={styles.label}>{DESIGN.count}</legend>
        <div className={styles.segmented}>
          {Array.from({ length: WALL_DESIGNS_MAX }, (_, i) => i + 1).map((n) => (
            <label key={n} className={styles.segment}>
              <input
                type="radio"
                name={`${ids}-count`}
                value={n}
                checked={a.count === n}
                onChange={() => set({ count: n })}
              />
              <span>{n}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {error ? <Banner tone="danger" urgent title={error} /> : null}

      {on ? (
        <div className={styles.sticky}>
          <Button
            type="submit"
            full
            loading={busy}
            loadingLabel={DESIGN.making}
            disabled={paused || usedUp}
          >
            {DESIGN.make}
          </Button>
        </div>
      ) : (
        <section className={styles.card} aria-labelledby={`${ids}-off`} data-panel="not-on">
          <h2 id={`${ids}-off`} className="t-title-3">
            {DESIGN.notOnTitle}
          </h2>
          <p className={styles.lede}>{DESIGN.notOnBody}</p>
          <div className={styles.actions}>
            <Link href={WALL_START_PATH}>{DESIGN.another}</Link>
            <Link href={AI_HUB_PATH}>{WALL.back}</Link>
          </div>
        </section>
      )}
    </form>
  );
}
