'use client';

/*
 * AI3-10: "Tatva checks" in the web Spec tab, the same content as the phone. The member runs the
 * checks (code on the server, no Tatva AI call) and reads each record: what was checked, the
 * indicator words (never "passes" or "safe"), "Needs an engineer", the missing data, the rule
 * findings and the formula with its numbers. A shelf can be typed in to check (books only, the one
 * sourced load). Every method is a draft, so each record says "an indicator only". Hidden while
 * the switch is off (404). Existing tokens and classes only.
 */

import {
  ENGINEERING_INDICATOR_NOTE,
  ENGINEERING_NEEDS_ENGINEER,
  ENGINEERING_STATUS_LABELS,
  SHELF_MATERIAL_LABELS,
  ShelfMaterial,
  type EngineeringCheckLatest,
  type EngineeringCheckRecord,
  type EngineeringCheckRun,
  type MemberCheckItem,
  type ShelfMounting,
  type ValidateProjectRequest,
} from '@tatva/contracts';
import { useCallback, useEffect, useId, useState } from 'react';
import { buttonClass } from '@/components/ui/button-class';
import type { MemberResult } from '@/lib/member-api';
import { DesignStatusChip } from './DesignStatusChip';
import { getEngineeringChecks, validateProject } from './workspace-client';
import { t } from './workspace-copy';
import styles from './workspace.module.css';

export interface ChecksApi {
  latest: (
    projectId: string,
    signal?: AbortSignal,
  ) => Promise<MemberResult<EngineeringCheckLatest>>;
  validate: (
    projectId: string,
    body: ValidateProjectRequest,
  ) => Promise<MemberResult<EngineeringCheckRun>>;
}

const defaultApi: ChecksApi = {
  latest: (id, signal) => getEngineeringChecks(id, { signal }),
  validate: (id, body) => validateProject(id, body),
};

type Load =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'error' }
  | { kind: 'ready'; run: EngineeringCheckRun | null; empty: boolean };

/** A typed whole number of millimetres, or null. */
export function wholeMm(raw: string): number | null {
  const v = raw.trim();
  return /^\d{1,5}$/.test(v) ? Number(v) : null;
}

function RecordCard({ rec }: { rec: EngineeringCheckRecord }) {
  return (
    <article className={styles.memoryBox} aria-label={rec.subject_label} data-check={rec.id}>
      <p className={styles.label}>{rec.subject_label}</p>
      <p className={rec.status === 'fail' ? styles.error : styles.meta} data-check-status="">
        {ENGINEERING_STATUS_LABELS[rec.status]}
      </p>
      {rec.needs_engineer ? (
        <p className={styles.error} data-check-engineer="">
          {ENGINEERING_NEEDS_ENGINEER}
        </p>
      ) : null}
      {rec.result.note ? <p className={styles.help}>{rec.result.note}</p> : null}
      {rec.missing.length > 0 ? (
        <p className={styles.meta} data-check-missing="">
          {t('ws.checks.missing', { list: rec.missing.join(', ') })}
        </p>
      ) : null}
      {rec.result.findings.length > 0 ? (
        <div>
          <p className={styles.meta}>{t('ws.checks.findings')}</p>
          <ul className={styles.memoryList}>
            {rec.result.findings.slice(0, 8).map((f, i) => (
              <li key={`${f.rule_id}-${i}`}>
                {t('ws.checks.finding', { rule: f.rule_id, message: f.message })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {rec.result.formula ? (
        <p className={styles.meta}>{t('ws.checks.formula', { formula: rec.result.formula })}</p>
      ) : null}
      {rec.method_status !== 'approved' ? (
        <p className={styles.meta}>
          {t('ws.checks.method', { method: rec.method_id, version: rec.method_version })}
        </p>
      ) : null}
    </article>
  );
}

export function ChecksPanel({
  projectId,
  online = true,
  api = defaultApi,
}: {
  projectId: string;
  online?: boolean;
  api?: ChecksApi;
}) {
  const spanId = useId();
  const thickId = useId();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [span, setSpan] = useState('');
  const [thickness, setThickness] = useState('');
  const [material, setMaterial] = useState<ShelfMaterial>('plywood_mr');
  const [mounting, setMounting] = useState<ShelfMounting>('both_ends');
  const gone = load.kind === 'off';

  useEffect(() => {
    if (gone) return;
    const ctl = new AbortController();
    void api.latest(projectId, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      if (r.ok) setLoad({ kind: 'ready', run: r.data.run, empty: false });
      else if (r.status === 404) setLoad({ kind: 'off' });
      else setLoad({ kind: 'error' });
    });
    return () => ctl.abort();
  }, [api, gone, projectId, attempt]);

  const reload = useCallback(() => {
    setLoad({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  if (load.kind === 'off') return null;

  const run = (withShelf: boolean) => {
    let items: MemberCheckItem[] = [];
    if (withShelf) {
      const s1 = wholeMm(span);
      const s2 = wholeMm(thickness);
      if (s1 === null || s2 === null) {
        setFailure(t('ws.checks.shelf_bad'));
        return;
      }
      items = [{ kind: 'shelf', span_mm: s1, thickness_mm: s2, material, load: 'books', mounting }];
    }
    setRunning(true);
    setFailure(null);
    void api.validate(projectId, { items }).then((r) => {
      setRunning(false);
      if (r.ok) {
        setLoad({ kind: 'ready', run: r.data, empty: r.data.records.length === 0 });
        if (withShelf) {
          setSpan('');
          setThickness('');
        }
      } else if (r.status === 404) setLoad({ kind: 'off' });
      else setFailure(r.status === 429 ? t('ws.checks.fail_busy') : t('ws.checks.fail'));
    });
  };

  const current = load.kind === 'ready' ? load.run : null;
  const disabled = !online || running;

  return (
    <section className={styles.memoryBox} aria-label={t('ws.checks.title')} data-checks="">
      <p className={styles.label}>{t('ws.checks.title')}</p>
      <p className={styles.meta}>{t('ws.checks.note')}</p>
      <button
        type="button"
        className={buttonClass('primary')}
        disabled={disabled}
        onClick={() => run(false)}
        data-checks-run=""
      >
        {running ? t('ws.checks.running') : t('ws.checks.run')}
      </button>

      <fieldset className={styles.dialogFields} disabled={disabled} data-checks-shelf="">
        <legend className={styles.label}>{t('ws.checks.shelf')}</legend>
        <label htmlFor={spanId} className={styles.meta}>
          {t('ws.checks.span')}
        </label>
        <input
          id={spanId}
          className={styles.input}
          inputMode="numeric"
          maxLength={5}
          value={span}
          onChange={(e) => setSpan(e.target.value)}
        />
        <label htmlFor={thickId} className={styles.meta}>
          {t('ws.checks.thickness')}
        </label>
        <input
          id={thickId}
          className={styles.input}
          inputMode="numeric"
          maxLength={3}
          value={thickness}
          onChange={(e) => setThickness(e.target.value)}
        />
        <div role="radiogroup" aria-label={t('ws.checks.material')} className={styles.chips}>
          {ShelfMaterial.options.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={material === m}
              className={styles.chip}
              onClick={() => setMaterial(m)}
            >
              {SHELF_MATERIAL_LABELS[m]}
            </button>
          ))}
        </div>
        <div role="radiogroup" aria-label={t('ws.checks.mounting')} className={styles.chips}>
          {(['both_ends', 'floating'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mounting === m}
              className={styles.chip}
              onClick={() => setMounting(m)}
            >
              {t(m === 'both_ends' ? 'ws.checks.both_ends' : 'ws.checks.floating')}
            </button>
          ))}
        </div>
        <p className={styles.meta}>{t('ws.checks.load')}</p>
        <button
          type="button"
          className={buttonClass('secondary')}
          disabled={!span.trim() || !thickness.trim()}
          onClick={() => run(true)}
          data-checks-shelf-run=""
        >
          {t('ws.checks.run')}
        </button>
      </fieldset>

      {failure ? (
        <p className={styles.error} role="alert">
          {failure}
        </p>
      ) : null}

      {load.kind === 'loading' ? (
        <p role="status">{t('ws.checks.loading')}</p>
      ) : load.kind === 'error' ? (
        <div>
          <p className={styles.error} role="alert">
            {t('ws.checks.error')}
          </p>
          <button type="button" className={buttonClass('secondary')} onClick={reload}>
            {t('ws.checks.retry')}
          </button>
        </div>
      ) : load.empty ? (
        <p role="status" className={styles.help}>
          {t('ws.checks.empty')}
        </p>
      ) : !current ? (
        <p className={styles.help}>{t('ws.checks.none')}</p>
      ) : (
        <div data-checks-result="">
          {current.room ? <DesignStatusChip status={current.design_status} /> : null}
          <p role="status" className={styles.meta}>
            {t('ws.checks.summary', {
              fail: current.summary.fail,
              incomplete: current.summary.incomplete,
              pass: current.summary.pass,
              engineer: current.summary.needs_engineer,
            })}
          </p>
          {current.records.map((rec) => (
            <RecordCard key={rec.id} rec={rec} />
          ))}
          <p className={styles.meta} data-checks-indicator="">
            {ENGINEERING_INDICATOR_NOTE}
          </p>
        </div>
      )}
    </section>
  );
}
