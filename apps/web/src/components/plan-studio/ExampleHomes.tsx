'use client';

import { ArrowLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PlanThumb } from './BriefWizard';
import { EXAMPLE_BRIEFS, type ExampleHome, makeExample } from './examples';
import { EXAMPLES_COPY as C } from './examples-page';
import { area } from './format';
import { HOME_COPY } from './HomeAsk';
import { newPlanId, savePlan } from './store';
import styles from './studio.module.css';

type State =
  | { kind: 'making'; done: (ExampleHome | null)[] }
  | { kind: 'ready'; homes: ExampleHome[]; failed: number };

/**
 * BF-012: "Example homes" (`/studio/plan/examples`). The three fixed briefs in `examples.ts` are
 * laid out here in the browser, one at a time so the words "Making three example homes" show
 * while the engine works. An example that fails is skipped with one plain line; the others show.
 */
export default function ExampleHomes({
  studioHref = '/studio/plan',
}: {
  /** Where the studio lives; "Start from this example" opens `?open=<id>` there. */
  studioHref?: string;
}) {
  const [state, setState] = useState<State>({ kind: 'making', done: [] });
  const [saveError, setSaveError] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    const made: (ExampleHome | null)[] = [];
    // One example per task, so the page paints the loading line between them.
    const next = (i: number) => {
      if (cancelled) return;
      if (i >= EXAMPLE_BRIEFS.length) {
        const homes = made.filter((h): h is ExampleHome => h !== null);
        setState({ kind: 'ready', homes, failed: made.length - homes.length });
        return;
      }
      made.push(makeExample(EXAMPLE_BRIEFS[i]!));
      setState({ kind: 'making', done: [...made] });
      window.setTimeout(() => next(i + 1), 0);
    };
    const t = window.setTimeout(() => next(0), 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, []);

  const start = async (home: ExampleHome) => {
    const id = newPlanId();
    // The engine's own origin stays: `generated`, with its variant and seed.
    const saved = await savePlan(id, home.scene);
    if (!saved.ok) {
      setSaveError(true);
      return;
    }
    router.push(`${studioHref}?open=${encodeURIComponent(id)}`);
  };

  return (
    <div className={`${styles.app} ${styles.homeApp}`}>
      <header className={styles.topbar}>
        <span className={styles.brand}>{HOME_COPY['brand.name']}</span>
      </header>
      <main className={styles.home}>
        <div className={styles.homeInner}>
          <p className={styles.askOther}>
            <a className={`${styles.btnGhost} ${styles.askAction}`} href={studioHref}>
              <ArrowLeft size={16} aria-hidden="true" />
              {C['examples.back']}
            </a>
          </p>
          <div className={styles.askHead}>
            <h1 className={styles.askTitle}>{C['examples.title']}</h1>
            <p className={styles.lede}>{C['examples.lede']}</p>
          </div>
          <div role="status" className={styles.askAlert}>
            {state.kind === 'making' ? (
              <p className={styles.muted}>{C['examples.making']}</p>
            ) : state.failed > 0 ? (
              <p className={styles.error}>{C['examples.failed_one']}</p>
            ) : null}
          </div>
          {saveError ? (
            <p className={styles.error} role="alert">
              {C['examples.save_failed']}
            </p>
          ) : null}
          {state.kind === 'ready' ? (
            <ul className={styles.exampleList}>
              {state.homes.map((h) => (
                <li key={h.id} className={styles.exampleCard}>
                  <h2 className={styles.h2}>{h.name}</h2>
                  <PlanThumb scene={h.scene} label={h.name} />
                  <p className={styles.caption}>{C['examples.label']}</p>
                  <p className={styles.askLabel}>{C['examples.brief']}</p>
                  <p className={styles.askHint}>{h.words}</p>
                  <p className={styles.caption}>
                    {C['examples.rooms'].replace('{n}', String(h.rooms))}
                    {h.builtUpMm2 !== null
                      ? ` · ${C['examples.area'].replace('{area}', area(h.builtUpMm2, 'imperial'))}`
                      : null}
                  </p>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.askAction}`}
                    aria-label={C['examples.start_aria'].replace('{name}', h.name)}
                    onClick={() => void start(h)}
                  >
                    {C['examples.start']}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </main>
    </div>
  );
}
