'use client';

import type { AiCapabilityStatus, AiRun } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Banner } from '@/components/ui/Status';
import { readRun } from './ai-client';
import { formatDay, isTerminal, stageIndex, usageLevel, type AiErrorView } from './ai-model';
import { AI_TAG, PROGRESS, USAGE, stateCopy, type AiStateName } from './copy';
import styles from './ai.module.css';

/** AITag (68.3): every AI result carries the words, never an icon alone. */
export function AiTag({ text = AI_TAG }: { text?: string }) {
  return (
    <span className={styles.tag}>
      <Icon name="ai" size={16} />
      {text}
    </span>
  );
}

/** One AI-11 state (68.2) as a banner, with the page's own actions under it. */
export function StatePanel({
  state,
  resetDate,
  action,
  urgent = false,
}: {
  state: AiStateName;
  resetDate?: string;
  action?: ReactNode;
  /** MVP-T46: an error answer announces as an alert, like the line it replaces. */
  urgent?: boolean;
}) {
  const c = stateCopy(state, { resetDate });
  return (
    <Banner
      tone={c.tone === 'danger' ? 'danger' : c.tone === 'warning' ? 'warning' : c.tone}
      title={c.title ?? c.body}
      message={c.title ? c.body : undefined}
      urgent={urgent}
      action={action ? <div className={styles.actions}>{action}</div> : undefined}
    />
  );
}

/**
 * MVP-T46: an error answer on a page. A Tatva AI failure is its state panel (the phone's words);
 * any other error stays one urgent line.
 */
export function ErrorView({ error }: { error: AiErrorView | null }) {
  if (!error) return null;
  if (typeof error === 'string') return <Banner tone="danger" urgent title={error} />;
  return <StatePanel state={error.state} resetDate={error.resetDate} urgent />;
}

/**
 * UsageMeter (68.6): uses left this period, only when the API sends `remaining` (limits exist,
 * OD-08). Low turns to words with the gauge icon; none draws nothing (the page shows "Limit
 * reached"). No buy or upgrade control, ever.
 */
export function UsageLine({ status }: { status: AiCapabilityStatus | null | undefined }) {
  const level = usageLevel(status);
  if (!level) return null;
  const reset = level.resetAt ? formatDay(level.resetAt) : null;
  if (level.low)
    return (
      <p className={styles.usageLow}>
        <Icon name="score" size={16} />
        <span>{USAGE.low(level.n)}</span>
        {reset ? <span className={styles.meta}>{USAGE.resets(reset)}</span> : null}
      </p>
    );
  return <p className={styles.meta}>{USAGE.plenty(level.n, reset)}</p>;
}

/** How often a page re-reads a run that is still working (as the phone, 2 s). */
export const RUN_POLL_MS = 2_000;

export type RunLoad =
  | { k: 'loading' }
  | { k: 'ready'; run: AiRun; working: boolean }
  | { k: 'failed'; message: string | null };

/** One run for a page: re-read every 2 s until it ends, then stop (the phone's `useAiRun`). */
export function useRun(id: string): {
  load: RunLoad;
  setRun: (run: AiRun) => void;
  reload: () => void;
} {
  const [load, setLoad] = useState<RunLoad>({ k: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const r = await readRun(id);
      if (!live) return;
      if (!r.ok) {
        setLoad({ k: 'failed', message: r.status === 404 ? 'gone' : null });
        return;
      }
      const working = !isTerminal(r.data.status);
      setLoad({ k: 'ready', run: r.data, working });
      if (working) timer = setTimeout(() => void tick(), RUN_POLL_MS);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [id, attempt]);
  const setRun = useCallback((run: AiRun) => setLoad({ k: 'ready', run, working: false }), []);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  return { load, setRun, reload };
}

/** GenerationProgress (68.5): named stages, never a percentage. */
export function Stages({ labels, run }: { labels: readonly string[]; run: AiRun | null }) {
  const at = run ? Math.min(stageIndex(run), labels.length - 1) : 0;
  return (
    <div className={styles.section} role="status" aria-live="polite">
      <ol className={styles.stages}>
        {labels.map((label, i) => (
          <li key={label} aria-current={i === at ? 'step' : undefined}>
            {label}
            {i < at ? <span className="t-tertiary">{` (${PROGRESS.done})`}</span> : null}
          </li>
        ))}
      </ol>
      <p className={styles.meta}>{PROGRESS.leave}</p>
    </div>
  );
}

/** A drawn colour swatch: an SVG fill, since style attributes are not allowed under the CSP. */
export function Swatch({ hex, label }: { hex: string; label?: string }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <rect width="24" height="24" rx="6" fill={hex} />
    </svg>
  );
}
