'use client';

import {
  AdminEvalNextPair,
  AdminEvalSummaryResponse,
  FAILURE_CODES,
  FAILURE_LABEL,
  type AdminEvalPair,
  type AdminEvalRatingRequest,
  type EvalChoice,
  type FailureCode,
} from '@tatva/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/Button';
import { AdminApiError, adminPost, adminRead, OFFLINE_LINE } from '@/lib/admin-client';
import styles from './eval.module.css';

/** ARD 12 blind review words (written for the build). */
export const REVIEW_COPY = {
  loading: 'Loading the next pair.',
  empty: 'This run has no pairs to rate.',
  emptyLine: 'Pairs appear when a run stored its output pictures. Fake runs store none.',
  failed: "We couldn't load the next pair. Try again.",
  saveFailed: "We couldn't save this rating. Nothing was saved. Try again.",
  retry: 'Try again',
  input: 'Room photo',
  noInput: 'The room photo is not available.',
  left: 'Left picture',
  right: 'Right picture',
  pickFirst: 'Choose left, right, tie or both bad first.',
  next: 'Save and next',
  saving: 'Saving',
  keys: 'Keys: 1 left, 2 right, 3 tie, 4 both bad, Enter to save.',
  scoresLegend: 'Scores (optional, 1 to 5)',
  notScored: 'Not scored',
  failuresLegend: 'What went wrong (optional)',
  done: 'You have rated every pair in this run.',
  hidden: (rated: number, total: number) =>
    `Providers stay hidden until every rater has finished. You rated ${rated} of ${total}.`,
  revealed: 'Results',
  raters: (n: number, ratings: number) =>
    `${n} ${n === 1 ? 'rater' : 'raters'}, ${ratings} ${ratings === 1 ? 'rating' : 'ratings'}.`,
  noRate: 'No decided ratings',
} as const;

export const CHOICES: { value: EvalChoice; key: string; label: string }[] = [
  { value: 'left', key: '1', label: 'Left is better' },
  { value: 'right', key: '2', label: 'Right is better' },
  { value: 'tie', key: '3', label: 'Tie' },
  { value: 'both_bad', key: '4', label: 'Both bad' },
];

export const SCORE_KEYS = [
  { key: 'realism', label: 'Realism' },
  { key: 'still_my_room', label: 'Still my room' },
  { key: 'brief_match', label: 'Matches the brief' },
] as const;
type ScoreKey = (typeof SCORE_KEYS)[number]['key'];
export type Scores = Partial<Record<ScoreKey, number>>;

/** The rating body for a pair (opaque refs and the pair key exactly as the API gave them). */
export function ratingBody(
  pair: AdminEvalPair,
  choice: EvalChoice,
  scores: Scores,
  failures: readonly FailureCode[],
): AdminEvalRatingRequest {
  return {
    pair_key: pair.pair_key,
    left_ref: pair.left.ref,
    right_ref: pair.right.ref,
    choice,
    scores,
    failures: [...failures],
  };
}

/** Maps a key press to a choice ("1" to "4"), else null. */
export function choiceForKey(key: string): EvalChoice | null {
  return CHOICES.find((c) => c.key === key)?.value ?? null;
}

const Saved = z.unknown();

function problemLine(err: unknown, fallback: string): string {
  return err instanceof AdminApiError && err.code === 'NETWORK' ? OFFLINE_LINE : fallback;
}

/** One pair as drawn (pure, so render tests can draw it). Never names a provider. */
export function EvalPairView({
  pair,
  choice,
  scores,
  failures,
  saving = false,
  problem = null,
  onChoice,
  onScore,
  onFailure,
  onNext,
}: {
  pair: AdminEvalPair;
  choice: EvalChoice | null;
  scores: Scores;
  failures: readonly FailureCode[];
  saving?: boolean;
  problem?: string | null;
  onChoice?: (c: EvalChoice) => void;
  onScore?: (k: ScoreKey, v: number) => void;
  onFailure?: (c: FailureCode) => void;
  onNext?: () => void;
}) {
  return (
    <section className={styles.review} aria-label="Blind pair">
      <p className={styles.progress} aria-live="polite">
        Pair {pair.position} of {pair.total}
      </p>
      <p className={styles.brief}>
        <span className={styles.label}>Brief</span> {pair.brief}
      </p>
      <figure className={styles.input}>
        {pair.input_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link
          <img src={pair.input_url} alt={REVIEW_COPY.input} className={styles.image} />
        ) : (
          <p className={styles.line}>{REVIEW_COPY.noInput}</p>
        )}
        <figcaption className={styles.caption}>{REVIEW_COPY.input}</figcaption>
      </figure>
      <div className={styles.pair}>
        {(['left', 'right'] as const).map((side) => (
          <figure key={side} className={`${styles.side} ${choice === side ? styles.chosen : ''}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link */}
            <img
              src={pair[side].url}
              alt={side === 'left' ? REVIEW_COPY.left : REVIEW_COPY.right}
              className={styles.image}
            />
            <figcaption className={styles.caption}>
              {side === 'left' ? REVIEW_COPY.left : REVIEW_COPY.right}
            </figcaption>
          </figure>
        ))}
      </div>
      <fieldset className={styles.choices}>
        <legend className={styles.label}>Which is better?</legend>
        {CHOICES.map((c) => (
          <Button
            key={c.value}
            size="sm"
            variant={choice === c.value ? 'primary' : 'secondary'}
            aria-pressed={choice === c.value}
            onClick={() => onChoice?.(c.value)}
          >
            {`${c.key}. ${c.label}`}
          </Button>
        ))}
      </fieldset>
      <p className={styles.hint}>{REVIEW_COPY.keys}</p>
      <fieldset className={styles.scores}>
        <legend className={styles.label}>{REVIEW_COPY.scoresLegend}</legend>
        {SCORE_KEYS.map((s) => (
          <label key={s.key} className={styles.score}>
            <span>{s.label}</span>
            <input
              type="range"
              min={1}
              max={5}
              step={1}
              value={scores[s.key] ?? 3}
              aria-valuetext={
                scores[s.key] === undefined ? REVIEW_COPY.notScored : String(scores[s.key])
              }
              onChange={(e) => onScore?.(s.key, Number(e.target.value))}
            />
            <span className={styles.scoreValue}>{scores[s.key] ?? REVIEW_COPY.notScored}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className={styles.chips}>
        <legend className={styles.label}>{REVIEW_COPY.failuresLegend}</legend>
        {FAILURE_CODES.map((code) => (
          <button
            key={code}
            type="button"
            className={`${styles.chip} ${failures.includes(code) ? styles.chipOn : ''}`}
            aria-pressed={failures.includes(code)}
            onClick={() => onFailure?.(code)}
          >
            {FAILURE_LABEL[code]}
          </button>
        ))}
      </fieldset>
      {problem ? (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      ) : null}
      <div>
        <Button
          onClick={onNext}
          disabled={!choice || saving}
          loading={saving}
          loadingLabel={REVIEW_COPY.saving}
        >
          {REVIEW_COPY.next}
        </Button>
      </div>
    </section>
  );
}

/** The summary as drawn: hidden says how far the rater is; revealed lists candidates. */
export function EvalSummaryView({ summary }: { summary: AdminEvalSummaryResponse }) {
  if (summary.state === 'hidden') {
    return (
      <section className={styles.review} aria-label="Eval results">
        <p className={styles.line}>{REVIEW_COPY.done}</p>
        <p className={styles.line}>{REVIEW_COPY.hidden(summary.rated, summary.total)}</p>
      </section>
    );
  }
  return (
    <section className={styles.review} aria-label="Eval results">
      <h2 className="t-title-2">{REVIEW_COPY.revealed}</h2>
      <p className={styles.line}>{REVIEW_COPY.raters(summary.raters, summary.ratings)}</p>
      <table className={styles.table}>
        <caption className={styles.label}>Win rates by candidate</caption>
        <thead>
          <tr>
            <th scope="col">Provider</th>
            <th scope="col">Model</th>
            <th scope="col">Wins</th>
            <th scope="col">Losses</th>
            <th scope="col">Ties</th>
            <th scope="col">Both bad</th>
            <th scope="col">Win rate</th>
          </tr>
        </thead>
        <tbody>
          {summary.candidates.map((c) => (
            <tr key={`${c.provider}:${c.model_id}`}>
              <td>{c.provider}</td>
              <td>{c.model_id}</td>
              <td>{c.wins}</td>
              <td>{c.losses}</td>
              <td>{c.ties}</td>
              <td>{c.both_bad}</td>
              <td>
                {c.win_rate === null ? REVIEW_COPY.noRate : `${Math.round(c.win_rate * 100)}%`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

type View =
  | { kind: 'loading' }
  | { kind: 'error'; line: string }
  | { kind: 'empty' }
  | { kind: 'pair'; pair: AdminEvalPair }
  | { kind: 'summary'; summary: AdminEvalSummaryResponse };

/**
 * ARD 12 blind A/B review (prompt 12 G): loads one pair at a time (fresh signed links per pair),
 * saves a rating and moves on; after the last pair, reads the summary, which reveals providers
 * only when the API says so. Works with the keyboard alone.
 */
export function EvalReview({ runId }: { runId: string }) {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [choice, setChoice] = useState<EvalChoice | null>(null);
  const [scores, setScores] = useState<Scores>({});
  const [failures, setFailures] = useState<FailureCode[]>([]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const base = `/ai/eval-runs/${encodeURIComponent(runId)}`;

  /** Reads the next pair, or the summary once every pair is rated. Sets no state itself. */
  const fetchView = useCallback(async (): Promise<View> => {
    try {
      const next = await adminRead(`${base}/pairs/next`, AdminEvalNextPair);
      if (next.state === 'pair') return { kind: 'pair', pair: next.pair };
      if (next.state === 'empty') return { kind: 'empty' };
      const summary = await adminRead(`${base}/summary`, AdminEvalSummaryResponse);
      return { kind: 'summary', summary };
    } catch (err) {
      return { kind: 'error', line: problemLine(err, REVIEW_COPY.failed) };
    }
  }, [base]);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    setChoice(null);
    setScores({});
    setFailures([]);
    setProblem(null);
    setView(await fetchView());
  }, [fetchView]);

  useEffect(() => {
    let live = true;
    void fetchView().then((v) => {
      if (live) setView(v);
    });
    return () => {
      live = false;
    };
  }, [fetchView]);

  const save = useCallback(async () => {
    if (view.kind !== 'pair' || saving) return;
    if (!choice) return setProblem(REVIEW_COPY.pickFirst);
    setSaving(true);
    setProblem(null);
    try {
      await adminPost(`${base}/ratings`, ratingBody(view.pair, choice, scores, failures), Saved);
      setSaving(false);
      await load();
    } catch (err) {
      setSaving(false);
      setProblem(problemLine(err, REVIEW_COPY.saveFailed));
    }
  }, [base, choice, failures, load, saving, scores, view]);

  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  useEffect(() => {
    if (view.kind !== 'pair') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.getAttribute('type') !== 'range'))
      )
        return;
      const c = choiceForKey(e.key);
      if (c) {
        e.preventDefault();
        setChoice(c);
        return;
      }
      if (e.key === 'Enter' && t?.tagName !== 'BUTTON') {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view.kind]);

  if (view.kind === 'loading')
    return (
      <p className={styles.line} role="status">
        {REVIEW_COPY.loading}
      </p>
    );
  if (view.kind === 'error')
    return (
      <section className={styles.review} aria-label="Blind pair">
        <p className={styles.problem} role="alert">
          {view.line}
        </p>
        <div>
          <Button size="sm" variant="secondary" onClick={() => void load()}>
            {REVIEW_COPY.retry}
          </Button>
        </div>
      </section>
    );
  if (view.kind === 'empty')
    return (
      <section className={styles.review} aria-label="Blind pair">
        <p className={styles.line}>{REVIEW_COPY.empty}</p>
        <p className={styles.line}>{REVIEW_COPY.emptyLine}</p>
      </section>
    );
  if (view.kind === 'summary') return <EvalSummaryView summary={view.summary} />;
  return (
    <EvalPairView
      pair={view.pair}
      choice={choice}
      scores={scores}
      failures={failures}
      saving={saving}
      problem={problem}
      onChoice={(c) => {
        setChoice(c);
        setProblem(null);
      }}
      onScore={(k, v) => setScores((s) => ({ ...s, [k]: v }))}
      onFailure={(code) =>
        setFailures((f) => (f.includes(code) ? f.filter((x) => x !== code) : [...f, code]))
      }
      onNext={() => void save()}
    />
  );
}
