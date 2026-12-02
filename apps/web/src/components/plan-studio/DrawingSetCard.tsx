'use client';

import {
  DRAWING_ISSUE_PURPOSE_LABELS,
  type A3SetInclude,
  type DrawingIssue,
} from '@tatva/contracts';
import { useEffect, useRef, useState } from 'react';
import {
  SHEETS_DELETE_AFTER_MS,
  SHEETS_DELIVERED,
  SHEETS_OFF,
  SHEETS_REMOVED,
  SHEETS_RENDER_FAILED,
  SHEETS_SIGNED_OUT,
  SHEETS_SIGNED_OUT_REASON,
  sheetsStageText,
  useExportPoll,
  type SheetsAccount,
  type SheetsView,
} from './DrawingSheetsCard';
import styles from './studio.module.css';

/**
 * Scenario 2 W2.10: the "Full A3 drawing set" card. Asks the server for one A3 PDF of the last
 * saved version holding a cover with the sheet index, the floor plans, elevations, sections,
 * reflected ceiling plans and schedules, with the revision of the latest drawing issue of that
 * version (W1.09) in every title block. Same stage words, polling, download and removal after
 * delivery as the drawing sheets card; stage changes are announced in a polite live region.
 */
export const SET_COPY = {
  title: 'Full A3 drawing set (PDF, made on Tatva)',
  caption:
    'One numbered A3 set: a cover with the sheet index and revision table, then floor plans, elevations, sections, ceiling plans and schedules. Made from your saved plan.',
  nothing: 'Choose at least one kind of sheet.',
  forbidden: 'Only the plan owner or an editor can make the drawing set.',
  noIssue: (v: number) =>
    `No drawing issue of version ${v} yet: the set says "not issued". Issue the drawings first to print a revision letter.`,
  issue: (i: Pick<DrawingIssue, 'revision' | 'purpose'>) =>
    `Revision ${i.revision}, ${DRAWING_ISSUE_PURPOSE_LABELS[i.purpose]}, prints on every sheet.`,
  start: 'Make the drawing set',
  again: 'Make it again',
} as const;

export const SET_PARTS = [
  ['plans', 'Floor plans'],
  ['elevations', 'Elevations'],
  ['sections', 'Sections'],
  ['rcp', 'Ceiling plans'],
  ['schedules', 'Schedules'],
] as const;

const ALL: A3SetInclude = {
  plans: true,
  elevations: true,
  sections: true,
  rcp: true,
  schedules: true,
};

/** The newest issue of the saved version, if any (the list may come in any order). */
export function latestIssueOf(issues: readonly DrawingIssue[], version: number) {
  return (
    issues
      .filter((i) => i.version === version)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
  );
}

type View = SheetsView | { kind: 'forbidden' };

export function DrawingSetCard({ account }: { account: SheetsAccount | null }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [include, setInclude] = useState<A3SetInclude>(ALL);
  const [view, setView] = useState<View>({ kind: 'idle' });
  const [issue, setIssue] = useState<DrawingIssue | null>(null);
  const runningId = view.kind === 'running' ? view.exp.id : null;
  useExportPoll(account, runningId, setView);

  const planId = account?.planId;
  const savedVersion = account?.savedVersion;
  const listIssues = account?.client.issues;
  useEffect(() => {
    if (!planId || !savedVersion || !listIssues) return undefined;
    let stopped = false;
    void listIssues(planId)
      .then((list) => {
        if (!stopped) setIssue(latestIssueOf(list, savedVersion));
      })
      .catch(() => undefined);
    return () => {
      stopped = true;
    };
  }, [planId, savedVersion, listIssues]);

  if (!account || !account.client.createSet) {
    return (
      <div className={styles.card} data-testid="set-card">
        <span className={styles.cardTitle}>{SET_COPY.title}</span>
        <p className={styles.muted} role="note">
          {SHEETS_SIGNED_OUT}
        </p>
        <span className={styles.caption}>{SHEETS_SIGNED_OUT_REASON}</span>
      </div>
    );
  }
  const createSet = account.client.createSet;
  const nothing = !Object.values(include).some(Boolean);

  const make = async () => {
    try {
      const e = await createSet(account.planId, {
        version: account.savedVersion,
        ...(issue ? { issue_id: issue.id } : {}),
        include,
      });
      if (e === 'off') setView({ kind: 'off' });
      else if (e === 'forbidden') setView({ kind: 'forbidden' });
      else if (e.status === 'ready') setView({ kind: 'ready', exp: e });
      else setView({ kind: 'running', exp: e });
    } catch {
      setView({ kind: 'failed', text: SHEETS_RENDER_FAILED });
    }
  };

  const stop = async (id: string) => {
    await account.client.remove(account.planId, id);
    setView({ kind: 'idle' });
  };

  const delivered = (id: string) => {
    setTimeout(() => void account.client.remove(account.planId, id), SHEETS_DELETE_AFTER_MS);
    setView({ kind: 'delivered' });
    cardRef.current?.focus();
  };

  const busy = view.kind === 'running';
  const status =
    view.kind === 'running' || view.kind === 'ready'
      ? sheetsStageText(view.exp)
      : view.kind === 'failed'
        ? view.text
        : view.kind === 'gone'
          ? SHEETS_REMOVED
          : view.kind === 'delivered'
            ? SHEETS_DELIVERED
            : view.kind === 'forbidden'
              ? SET_COPY.forbidden
              : '';
  return (
    <div className={styles.card} data-testid="set-card" ref={cardRef} tabIndex={-1}>
      <span className={styles.cardTitle}>{SET_COPY.title}</span>
      <span className={styles.caption}>{SET_COPY.caption}</span>
      {account.unsaved ? (
        <p className={styles.muted} role="note">
          {`The set uses your last saved version (version ${account.savedVersion}).`}
        </p>
      ) : null}
      <p className={styles.muted} data-testid="set-revision">
        {issue ? SET_COPY.issue(issue) : SET_COPY.noIssue(account.savedVersion)}
      </p>
      {view.kind === 'off' ? (
        <p className={styles.muted} role="note">
          {SHEETS_OFF}
        </p>
      ) : (
        <fieldset className={styles.boqUnits} disabled={busy}>
          <legend className={styles.caption}>Sheets in the set</legend>
          {SET_PARTS.map(([key, label]) => (
            <label key={key} className={styles.boqRadio}>
              <input
                type="checkbox"
                checked={include[key]}
                onChange={(ev) => setInclude({ ...include, [key]: ev.target.checked })}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      <p className={styles.muted} role="status" aria-live="polite">
        {status}
      </p>
      {view.kind === 'ready' && view.exp.url ? (
        <a
          className={styles.btnPrimary}
          href={view.exp.url}
          download={view.exp.file_name}
          onClick={() => delivered(view.exp.id)}
        >
          {`Download (${view.exp.page_count ?? 0} sheets)`}
        </a>
      ) : null}
      {view.kind === 'running' ? (
        <button type="button" className={styles.btn} onClick={() => void stop(view.exp.id)}>
          Stop
        </button>
      ) : null}
      {view.kind === 'idle' ||
      view.kind === 'failed' ||
      view.kind === 'gone' ||
      view.kind === 'delivered' ? (
        <>
          <button
            type="button"
            className={styles.btn}
            disabled={nothing}
            aria-describedby={nothing ? `${account.planId}-set-nothing` : undefined}
            onClick={() => void make()}
          >
            {view.kind === 'idle' ? SET_COPY.start : SET_COPY.again}
          </button>
          {nothing ? (
            <span id={`${account.planId}-set-nothing`} className={styles.caption}>
              {SET_COPY.nothing}
            </span>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
