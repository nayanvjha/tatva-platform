'use client';

import type {
  BudgetBand,
  Facing,
  PlanBrief,
  PlanBriefField,
  PlanBriefReadResult,
} from '@tatva/contracts';
import {
  BRIEF_DRAFT_FIELDS,
  HOME_TYPOLOGIES,
  HOME_TYPOLOGY_ORDER,
  readBriefByGrammar,
} from '@tatva/design';
import { useState } from 'react';
import { MODEL_PATH_COPY } from '@/lib/plan-interpreter';
import { HONESTY_LABELS } from './honesty';
import styles from './studio.module.css';

/**
 * DS-044 (D-DS-233): the wizard's first step, "Describe your home". The person's words are read
 * into the brief; every filled field shows "from your words" with the quote; facing, plot size and
 * budget are never pre-filled, and each missing field is a short question with its control inline.
 *
 * The web has no member sign-in yet (DS-008), so the reader is the fixed reader in this browser
 * (`readBriefByGrammar`, the same engine merge the API uses). A `readBrief` prop (the API route
 * `POST /plans/brief/read`) can be passed once a session exists; its answer is shown the same way.
 */

/** BF-072 (D-BF-0725): the one reader label (`honesty.ts`), as in the Simple workspace. */
export const READER_NOTE_GRAMMAR = HONESTY_LABELS.ruleReader;
// BF-110 (D-BF-1102): the model label is the one approved label, shown only for `reader: 'model'`.
export const READER_NOTE_MODEL = HONESTY_LABELS.model;
export const READ_ERROR =
  'We could not read that. Your words are kept; you can fill the steps below.';
export const DESCRIBE_HINT =
  'For example: 3BHK, 30 by 40 feet, east facing, pooja room. Hindi or Hinglish is fine.';

const FIELD_LABEL: Record<PlanBriefField, string> = {
  home: 'Home',
  plot: 'Size',
  facing: 'Entrance faces',
  bedrooms: 'Bedrooms',
  bathrooms: 'Bathrooms',
  kitchen: 'Kitchen',
  extras: 'Extra rooms',
  priorities: 'What matters most',
  vastu: 'Vastu',
  budget: 'Budget band',
};

const BANDS: Exclude<BudgetBand, 'unknown'>[] = ['essential', 'comfort', 'premium', 'luxury'];
const FACINGS: Facing[] = ['north', 'east', 'south', 'west'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');

function valueText(field: PlanBriefField, b: PlanBrief): string {
  switch (field) {
    case 'home':
      return b.home === 'apartment' ? 'Apartment or flat' : 'Independent house';
    case 'plot':
      return `${(b.plot_width_mm / 1_000).toFixed(2)} m by ${(b.plot_depth_mm / 1_000).toFixed(2)} m`;
    case 'facing':
      return b.facing ? cap(b.facing) : 'Not known';
    case 'bedrooms':
      return String(b.bedrooms);
    case 'bathrooms':
      return String(b.bathrooms);
    case 'kitchen':
      return b.kitchen === 'open' ? 'Open kitchen' : 'Closed kitchen';
    case 'extras':
      return b.extras.length ? b.extras.map(cap).join(', ') : 'None';
    case 'priorities':
      return b.priorities.length ? b.priorities.map(cap).join(', ') : 'None';
    case 'vastu':
      return b.vastu ? 'As a preference' : 'No';
    case 'budget':
      return b.budget === 'unknown' ? 'Not said' : cap(b.budget);
  }
}

/** Never shown as a value when not said: the person must give it. */
const NEVER_PREFILLED: readonly PlanBriefField[] = ['plot', 'facing', 'budget'];

export function DescribeStep({
  brief,
  onBrief,
  readBrief,
  initialText,
}: {
  brief: PlanBrief;
  /** The brief changed; `plotFromPerson` when the plot came from their words or answer. */
  onBrief: (b: PlanBrief, plotFromPerson: boolean) => void;
  readBrief?: (text: string, base: PlanBrief) => Promise<PlanBriefReadResult>;
  /** BF-012 (D-BF-0120): starting words from the home screen, read once when the step opens. */
  initialText?: string;
}) {
  const [text, setText] = useState(() => initialText ?? '');
  const [stage, setStage] = useState<'idle' | 'reading' | 'done' | 'error'>('idle');
  const [result, setResult] = useState<PlanBriefReadResult | null>(null);
  const [answered, setAnswered] = useState<PlanBriefField[]>([]);
  const [skipped, setSkipped] = useState<PlanBriefField[]>([]);
  const [plotW, setPlotW] = useState('');
  const [plotD, setPlotD] = useState('');
  const [plotUnit, setPlotUnit] = useState<'ft' | 'm'>('ft');
  const [plotError, setPlotError] = useState<string | null>(null);

  const read = async () => {
    setStage('reading');
    try {
      const r: PlanBriefReadResult = readBrief
        ? await readBrief(text, brief)
        : (() => {
            const g = readBriefByGrammar(text, brief);
            return {
              reader: 'grammar',
              brief: g.brief,
              from_words: g.fromWords,
              needs: g.needs,
              questions: g.questions,
              language: g.language,
              understood: g.understood,
              ignored: g.ignored,
            };
          })();
      setResult(r);
      setAnswered([]);
      setSkipped([]);
      setStage('done');
      onBrief(r.brief, 'plot' in r.from_words);
    } catch {
      setStage('error');
    }
  };

  const answer = (field: PlanBriefField, patch: Partial<PlanBrief>, plot = false) => {
    if (!result) return;
    const next = { ...result.brief, ...patch };
    setResult({ ...result, brief: next });
    setAnswered((a) => (a.includes(field) ? a : [...a, field]));
    onBrief(next, plot || 'plot' in result.from_words || answered.includes('plot'));
  };

  const usePlot = () => {
    const k = plotUnit === 'm' ? 1_000 : 304.8;
    const w = Math.round(Number(plotW) * k);
    const d = Math.round(Number(plotD) * k);
    if (
      !Number.isFinite(w) ||
      !Number.isFinite(d) ||
      w < 3_000 ||
      d < 3_000 ||
      w > 60_000 ||
      d > 60_000
    ) {
      setPlotError('Type both sizes, between 3 m and 60 m (10 ft and 196 ft).');
      return;
    }
    setPlotError(null);
    answer('plot', { plot_width_mm: w, plot_depth_mm: d }, true);
  };

  const control = (field: PlanBriefField) => {
    const b = result!.brief;
    switch (field) {
      case 'plot':
        return (
          <div className={styles.row}>
            <label className={styles.field}>
              <span>Width</span>
              <input
                className={styles.input}
                inputMode="decimal"
                value={plotW}
                onChange={(e) => setPlotW(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>Depth</span>
              <input
                className={styles.input}
                inputMode="decimal"
                value={plotD}
                onChange={(e) => setPlotD(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>Unit</span>
              <select
                className={styles.select}
                value={plotUnit}
                onChange={(e) => setPlotUnit(e.target.value as 'ft' | 'm')}
              >
                <option value="ft">Feet</option>
                <option value="m">Metres</option>
              </select>
            </label>
            <button type="button" className={styles.btn} onClick={usePlot}>
              Use this size
            </button>
            {plotError ? <p className={styles.error}>{plotError}</p> : null}
          </div>
        );
      case 'facing':
        return (
          <div className={styles.chips} role="group" aria-label="Entrance faces">
            {FACINGS.map((f) => (
              <button
                key={f}
                type="button"
                className={`${styles.chip} ${answered.includes('facing') && b.facing === f ? styles.chipOn : ''}`}
                aria-pressed={answered.includes('facing') && b.facing === f}
                onClick={() => answer('facing', { facing: f })}
              >
                {cap(f)}
              </button>
            ))}
            <button
              type="button"
              className={`${styles.chip} ${answered.includes('facing') && b.facing === null ? styles.chipOn : ''}`}
              aria-pressed={answered.includes('facing') && b.facing === null}
              onClick={() => answer('facing', { facing: null })}
            >
              I don&apos;t know
            </button>
          </div>
        );
      case 'budget':
        return (
          <div className={styles.chips} role="group" aria-label="Budget band">
            {BANDS.map((band) => (
              <button
                key={band}
                type="button"
                className={`${styles.chip} ${b.budget === band ? styles.chipOn : ''}`}
                aria-pressed={b.budget === band}
                onClick={() => answer('budget', { budget: band })}
              >
                {cap(band)}
              </button>
            ))}
          </div>
        );
      case 'home':
        return (
          <div className={styles.chips} role="group" aria-label="Home">
            {HOME_TYPOLOGY_ORDER.map((h) => (
              <button
                key={h}
                type="button"
                className={`${styles.chip} ${answered.includes('home') && b.home === h ? styles.chipOn : ''}`}
                aria-pressed={answered.includes('home') && b.home === h}
                onClick={() => answer('home', { home: h })}
              >
                {HOME_TYPOLOGIES[h].label}
              </button>
            ))}
          </div>
        );
      case 'bedrooms':
      case 'bathrooms':
        return (
          <div className={styles.chips} role="group" aria-label={FIELD_LABEL[field]}>
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                type="button"
                className={`${styles.chip} ${answered.includes(field) && b[field] === n ? styles.chipOn : ''}`}
                aria-pressed={answered.includes(field) && b[field] === n}
                onClick={() => answer(field, { [field]: n })}
              >
                {n}
              </button>
            ))}
          </div>
        );
      default:
        return <p className={styles.caption}>You can set this in the steps below.</p>;
    }
  };

  return (
    <div className={styles.describe}>
      <label className={styles.field}>
        <span className={styles.h3}>In your own words</span>
        <span className={styles.caption} id="describe-hint">
          {DESCRIBE_HINT}
        </span>
        <textarea
          className={styles.textarea}
          maxLength={2_000}
          value={text}
          aria-describedby="describe-hint"
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className={styles.row}>
        <button
          type="button"
          className={styles.btn}
          disabled={!text.trim() || stage === 'reading'}
          aria-describedby={!text.trim() ? 'describe-empty' : undefined}
          onClick={() => void read()}
        >
          Read my words
        </button>
        {!text.trim() ? (
          <span className={styles.caption} id="describe-empty">
            Write a few words first, or press Next to fill the steps yourself.
          </span>
        ) : null}
      </div>
      {stage === 'reading' ? (
        <p className={styles.caption} aria-live="polite">
          Reading your words
        </p>
      ) : null}
      {stage === 'error' ? (
        <p className={styles.error} role="alert">
          {READ_ERROR}
        </p>
      ) : null}
      {stage === 'done' && result ? (
        <div aria-live="polite">
          <ul className={styles.draftList} aria-label="What we read">
            {BRIEF_DRAFT_FIELDS.map((field) => {
              const quote = result.from_words[field];
              const asked = result.questions.find((q) => q.field === field);
              const needed = result.needs.includes(field);
              const done = answered.includes(field);
              const skip = skipped.includes(field);
              return (
                <li key={field} className={styles.draftRow}>
                  <span className={styles.draftLabel}>{FIELD_LABEL[field]}</span>
                  {quote ? (
                    <span>
                      {valueText(field, result.brief)}{' '}
                      <span className={styles.fromWords} aria-label={`From your words: "${quote}"`}>
                        {`from your words: "${quote}"`}
                      </span>
                    </span>
                  ) : done ? (
                    <span>
                      {valueText(field, result.brief)}{' '}
                      <span className={styles.caption}>you answered</span>
                    </span>
                  ) : NEVER_PREFILLED.includes(field) || needed ? (
                    <span className={styles.muted}>not said</span>
                  ) : (
                    <span>
                      {valueText(field, result.brief)}{' '}
                      <span className={styles.muted}>not said, please check</span>
                    </span>
                  )}
                  {asked && !quote && !done && !skip ? (
                    <div className={styles.question}>
                      <p className={styles.caption}>{asked.text}</p>
                      {control(field)}
                      <button
                        type="button"
                        className={styles.btnGhost}
                        onClick={() => setSkipped((s) => [...s, field])}
                      >
                        Skip
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className={styles.caption}>
            {result.reader === 'model' ? READER_NOTE_MODEL : READER_NOTE_GRAMMAR}
            {result.fallback_reason === 'limit_reached' && result.paused_until
              ? `. Tatva AI reading is paused for you until ${new Date(result.paused_until).toLocaleDateString('en-IN')}; the fixed reader was used.`
              : '.'}
          </p>
          {result.reader === 'grammar' && result.fallback_reason === 'model_failed' ? (
            <p className={styles.caption} data-testid="reader-fallback">
              {MODEL_PATH_COPY.fallback}
            </p>
          ) : null}
          {result.ignored?.length ? (
            <p
              className={styles.muted}
            >{`Not handled in this version: ${result.ignored.join(', ')}`}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
