'use client';

import type {
  CreateA3Set,
  CreatePartExport,
  CreatePlanSheets,
  DrawingIssue,
  PlanExport,
  PlanSheetPaper,
} from '@tatva/contracts';
import { useEffect, useId, useRef, useState } from 'react';
import styles from './studio.module.css';

/**
 * DS-063 drawing sheets card (D-DS-254). Asks the server for a saved plan version as a PDF made on
 * Tatva (J-39), shows the real stage the worker reports (no percentage, no spinner without words),
 * offers the file once it is ready and deletes it from Tatva after the download has started.
 *
 * The card talks to the plans API through `SheetsAccount.client`. When the person is signed out,
 * or the plan is kept only on this device, the editor passes no account and the card says why it
 * cannot be used instead of showing a dead button. Every state is tested with a fake client.
 */

/** How often the card asks for progress (PROPOSED, D-DS-254). */
export const SHEETS_POLL_MS = 2_000;
/** How long after the download starts the file is deleted from Tatva (PROPOSED, D-DS-252). */
export const SHEETS_DELETE_AFTER_MS = 10_000;

export const SHEETS_SIGNED_OUT = 'Save this plan to your account to make drawing sheets.';
/** EC-014 (D-EC-1406): web sign-in exists (DS-008), so the reason no longer says it does not. */
export const SHEETS_SIGNED_OUT_REASON =
  'Sheets are made on Tatva from a plan saved to your account; a plan kept only on this device cannot be sent. Sign in and save the plan to your account, or use Quick print for now.';
export const SHEETS_OFF = 'Drawing sheets are not switched on yet.';
export const SHEETS_PLAN_GONE = 'This plan version no longer exists.';
export const SHEETS_RENDER_FAILED = 'The sheets could not be drawn. Try again, or use Quick print.';
export const SHEETS_REMOVED = 'This file was removed after delivery. Make it again.';
export const SHEETS_DELIVERED = 'Download started. The file is removed from Tatva after delivery.';

/** The plans API calls the card needs (`/api/v1/plans/:id/exports...`). */
export interface SheetsClient {
  /** `POST /plans/:id/exports/sheets`; `'off'` when the server answers 404 (a switch is off). */
  create(planId: string, body: CreatePlanSheets): Promise<PlanExport | 'off'>;
  /** `GET /plans/:id/exports/:exportId`; `'gone'` on 404 (swept after delivery). */
  get(planId: string, exportId: string): Promise<PlanExport | 'gone'>;
  /** `DELETE /plans/:id/exports/:exportId`. */
  remove(planId: string, exportId: string): Promise<void>;
  /** W2.10 `POST /plans/:id/exports/a3-set`; `'off'` on 404, `'forbidden'` on 403 (a viewer). */
  createSet?: (planId: string, body: CreateA3Set) => Promise<PlanExport | 'off' | 'forbidden'>;
  /** AHS-P03.5 `POST /plans/:id/exports/part`: a piece export, or the refusal in words the card
   * can say (404 `off`, 403 `forbidden`, 409 `not_ready`, `busy` or `no_step`, 422 `failed`). */
  createPart?: (
    planId: string,
    body: CreatePartExport,
  ) => Promise<PlanExport | 'off' | 'forbidden' | 'not_ready' | 'busy' | 'failed' | 'no_step'>;
  /** W1.09 `GET /plans/:id/issues`: the plan's drawing issues, newest first. */
  issues?: (planId: string) => Promise<DrawingIssue[]>;
}

export interface SheetsAccount {
  planId: string;
  /** The last version saved to the account. */
  savedVersion: number;
  /** The editor holds changes not yet saved to the account. */
  unsaved: boolean;
  client: SheetsClient;
}

/** The words for a stage: "Reading the plan", "Drawing sheet 2 of 4", "Saving the file". */
export function sheetsStageText(e: Pick<PlanExport, 'stage' | 'progress_done' | 'progress_total'>) {
  switch (e.stage) {
    case 'queued':
      return 'Waiting to start';
    case 'reading_plan':
      return 'Reading the plan';
    case 'drawing_sheets':
      return e.progress_total > 0
        ? `Drawing sheet ${Math.min(e.progress_done + 1, e.progress_total)} of ${e.progress_total}`
        : 'Drawing the sheets';
    case 'writing_file':
      return 'Saving the file';
    case 'ready':
      return 'Ready to download';
    case 'cancelled':
      return 'Stopped';
    case 'failed':
      return 'Not made';
  }
}

export type SheetsView =
  | { kind: 'idle' }
  | { kind: 'off' }
  | { kind: 'running'; exp: PlanExport }
  | { kind: 'ready'; exp: PlanExport }
  | { kind: 'delivered' }
  | { kind: 'failed'; text: string }
  | { kind: 'gone' };
type View = SheetsView;

/**
 * Polls a running export every SHEETS_POLL_MS until it ends, moving the card's view (shared by the
 * drawing sheets card and the W2.10 drawing set card).
 */
export function useExportPoll(
  account: SheetsAccount | null,
  runningId: string | null,
  setView: (v: SheetsView) => void,
  /** The words for a failed export (AHS-P03.5: a piece is not "sheets"). */
  renderFailed: string = SHEETS_RENDER_FAILED,
) {
  useEffect(() => {
    if (!account || !runningId) return undefined;
    let stopped = false;
    const timer = setInterval(() => {
      void account.client.get(account.planId, runningId).then((e) => {
        if (stopped) return;
        if (e === 'gone') setView({ kind: 'gone' });
        else if (e.status === 'ready') setView({ kind: 'ready', exp: e });
        else if (e.status === 'failed')
          setView({
            kind: 'failed',
            text: e.failure_reason === 'plan_gone' ? SHEETS_PLAN_GONE : renderFailed,
          });
        else if (e.status === 'cancelled') setView({ kind: 'idle' });
        else setView({ kind: 'running', exp: e });
      });
    }, SHEETS_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [account, runningId, setView, renderFailed]);
}

const ALL = { doors: true, windows: true, furniture: true, materials: true };
const SCHEDULES = [
  ['doors', 'Doors'],
  ['windows', 'Windows'],
  ['furniture', 'Furniture'],
  ['materials', 'Materials'],
] as const;

export function DrawingSheetsCard({ account }: { account: SheetsAccount | null }) {
  const name = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const [paper, setPaper] = useState<PlanSheetPaper>('A4');
  const [schedules, setSchedules] = useState(ALL);
  const [view, setView] = useState<View>({ kind: 'idle' });

  // Poll the running export every SHEETS_POLL_MS until it ends.
  const runningId = view.kind === 'running' ? view.exp.id : null;
  useExportPoll(account, runningId, setView);

  if (!account) {
    return (
      <div className={styles.card} data-testid="sheets-card">
        <span className={styles.cardTitle}>Drawing sheets (PDF, made on Tatva)</span>
        <p className={styles.muted} role="note">
          {SHEETS_SIGNED_OUT}
        </p>
        <span className={styles.caption}>{SHEETS_SIGNED_OUT_REASON}</span>
      </div>
    );
  }

  const make = async () => {
    try {
      const e = await account.client.create(account.planId, {
        version: account.savedVersion,
        paper,
        schedules,
      });
      if (e === 'off') setView({ kind: 'off' });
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
    // The browser fetches the file from the signed link; it is removed from Tatva shortly after.
    setTimeout(() => void account.client.remove(account.planId, id), SHEETS_DELETE_AFTER_MS);
    setView({ kind: 'delivered' });
    cardRef.current?.focus();
  };

  const busy = view.kind === 'running';
  return (
    <div className={styles.card} data-testid="sheets-card" ref={cardRef} tabIndex={-1}>
      <span className={styles.cardTitle}>Drawing sheets (PDF, made on Tatva)</span>
      <span className={styles.caption}>
        A title block, a scale and scale bar, one plan per floor, and door, window, furniture and
        material schedules. Made from your saved plan, not from this screen.
      </span>
      {account.unsaved ? (
        <p className={styles.muted} role="note">
          {`Sheets use your last saved version (version ${account.savedVersion}).`}
        </p>
      ) : null}
      {view.kind === 'off' ? (
        <p className={styles.muted} role="note">
          {SHEETS_OFF}
        </p>
      ) : (
        <>
          <fieldset className={styles.boqUnits} disabled={busy}>
            <legend className={styles.caption}>Paper (landscape)</legend>
            {(['A4', 'A3'] as const).map((p) => (
              <label key={p} className={styles.boqRadio}>
                <input
                  type="radio"
                  name={name}
                  value={p}
                  checked={paper === p}
                  onChange={() => setPaper(p)}
                />
                {p}
              </label>
            ))}
          </fieldset>
          <fieldset className={styles.boqUnits} disabled={busy}>
            <legend className={styles.caption}>Schedules</legend>
            {SCHEDULES.map(([key, label]) => (
              <label key={key} className={styles.boqRadio}>
                <input
                  type="checkbox"
                  checked={schedules[key]}
                  onChange={(ev) => setSchedules({ ...schedules, [key]: ev.target.checked })}
                />
                {label}
              </label>
            ))}
          </fieldset>
        </>
      )}
      <p className={styles.muted} role="status">
        {view.kind === 'running'
          ? sheetsStageText(view.exp)
          : view.kind === 'ready'
            ? sheetsStageText(view.exp)
            : view.kind === 'failed'
              ? view.text
              : view.kind === 'gone'
                ? SHEETS_REMOVED
                : view.kind === 'delivered'
                  ? SHEETS_DELIVERED
                  : ''}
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
        <button type="button" className={styles.btn} onClick={() => void make()}>
          {view.kind === 'idle' ? 'Make drawing sheets' : 'Make them again'}
        </button>
      ) : null}
    </div>
  );
}
