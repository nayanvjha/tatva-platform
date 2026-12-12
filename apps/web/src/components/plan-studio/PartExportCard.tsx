'use client';

import { PART_EXPORT_LABELS, type PartExportKind, type PlanExport } from '@tatva/contracts';
import { useRef, useState } from 'react';
import {
  SHEETS_DELETE_AFTER_MS,
  SHEETS_DELIVERED,
  SHEETS_REMOVED,
  SHEETS_SIGNED_OUT_REASON,
  sheetsStageText,
  useExportPoll,
  type SheetsAccount,
  type SheetsView,
} from './DrawingSheetsCard';
import styles from './studio.module.css';

/**
 * AHS-P03.5: the selected piece's exports, shown only while `part_model` is on and the piece has a
 * part spec. The 3D preview as a GLB with one node per part, its honest label next to it (the same
 * words are in the file and its name); the STEP draft is built but not offered (D-AHS-02). Both are made on Tatva from the piece's built preview of the last saved version; the
 * card uses the drawing sheets card's stage words, polling, download and removal after delivery.
 */
export const PART_EXPORT_COPY = {
  title: 'This piece (made on Tatva)',
  caption:
    'Files of the selected piece from its checked 3D preview of your saved plan. Open the 3D preview of the piece first.',
  options: {
    part_glb: { name: '3D preview of the parts (GLB)', start: 'Make the GLB' },
    step_draft: { name: 'STEP draft for CAD', start: 'Make the STEP draft' },
  },
  signedOut: 'Save this plan to your account to export the piece.',
  notReady:
    'The 3D preview of this piece is not ready. Open its 3D preview, wait for it, then try again.',
  busy: 'Another piece is exporting. Try again in a moment.',
  failed: 'The 3D preview of this piece did not pass its checks, so it cannot be exported.',
  noStep: 'A STEP draft is not offered yet. The GLB is available.',
  forbidden: 'You cannot export this piece from this plan.',
  off: 'Piece exports are not switched on.',
  error: 'The file could not be made. Try again.',
  // AHS-P05.8 (doc 23 section 5.14): a file of an older saved version is not handed out.
  stale: (made: number, now: number) =>
    `This file was made from version ${made}; the plan is now version ${now}. Make it again to download it.`,
  makeAgain: 'Make again',
} as const;

/** AHS-P05.8: a ready export of an older saved version than the plan's now is stale. */
export function exportIsStale(exp: Pick<PlanExport, 'version'>, savedVersion: number): boolean {
  return exp.version < savedVersion;
}

/** What `createPart` answers besides an export (one per refusal the card words differently). */
export type PartExportRefusal = 'off' | 'forbidden' | 'not_ready' | 'busy' | 'failed' | 'no_step';

const REFUSAL_TEXT: Record<PartExportRefusal, string> = {
  off: PART_EXPORT_COPY.off,
  forbidden: PART_EXPORT_COPY.forbidden,
  not_ready: PART_EXPORT_COPY.notReady,
  busy: PART_EXPORT_COPY.busy,
  failed: PART_EXPORT_COPY.failed,
  no_step: PART_EXPORT_COPY.noStep,
};

export interface ExportPiece {
  id: string;
  name: string;
}

/**
 * The kinds offered. The STEP draft is built but not offered: the recorded founder decision
 * D-AHS-02 says "STEP is not offered", so only the GLB shows until the founder decides (then add
 * 'step_draft' here with `MANIFOLD_CAPABILITIES.step`).
 */
const KINDS: PartExportKind[] = ['part_glb'];

export function PartExportCard({
  account,
  piece,
}: {
  account: SheetsAccount | null;
  piece: ExportPiece;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [kind, setKind] = useState<PartExportKind>('part_glb');
  const [view, setView] = useState<SheetsView>({ kind: 'idle' });
  const runningId = view.kind === 'running' ? view.exp.id : null;
  useExportPoll(account, runningId, setView, PART_EXPORT_COPY.error);

  if (!account?.client.createPart) {
    return (
      <div className={styles.card} data-testid="part-export-card">
        <span className={styles.cardTitle}>{PART_EXPORT_COPY.title}</span>
        <p className={styles.muted} role="note">
          {PART_EXPORT_COPY.signedOut}
        </p>
        <span className={styles.caption}>{SHEETS_SIGNED_OUT_REASON}</span>
      </div>
    );
  }
  const createPart = account.client.createPart;

  const make = async () => {
    try {
      const e: PlanExport | PartExportRefusal = await createPart(account.planId, {
        kind,
        version: account.savedVersion,
        object_id: piece.id,
      });
      if (typeof e === 'string') setView({ kind: 'failed', text: REFUSAL_TEXT[e] });
      else if (e.status === 'ready') setView({ kind: 'ready', exp: e });
      else setView({ kind: 'running', exp: e });
    } catch {
      setView({ kind: 'failed', text: PART_EXPORT_COPY.error });
    }
  };

  const delivered = (id: string) => {
    setTimeout(() => void account.client.remove(account.planId, id), SHEETS_DELETE_AFTER_MS);
    setView({ kind: 'delivered' });
    cardRef.current?.focus();
  };

  const busy = view.kind === 'running';
  const stale = view.kind === 'ready' && exportIsStale(view.exp, account.savedVersion);
  return (
    <div className={styles.card} data-testid="part-export-card" ref={cardRef} tabIndex={-1}>
      <span className={styles.cardTitle}>{PART_EXPORT_COPY.title}</span>
      <span className={styles.caption}>{`${piece.name}. ${PART_EXPORT_COPY.caption}`}</span>
      {account.unsaved ? (
        <p className={styles.muted} role="note">
          {`The piece is exported from your last saved version (version ${account.savedVersion}).`}
        </p>
      ) : null}
      <fieldset className={styles.boqUnits} disabled={busy}>
        <legend className={styles.caption}>File</legend>
        {KINDS.map((k) => (
          <label key={k} className={styles.boqRadio}>
            <input
              type="radio"
              name="part-export-kind"
              value={k}
              checked={kind === k}
              onChange={() => {
                setKind(k);
                if (view.kind !== 'running') setView({ kind: 'idle' });
              }}
            />
            <span>
              {PART_EXPORT_COPY.options[k].name}
              <span className={styles.caption} data-testid={`part-export-label-${k}`}>
                {` (${PART_EXPORT_LABELS[k]})`}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className={styles.muted} role="status">
        {stale && view.kind === 'ready'
          ? PART_EXPORT_COPY.stale(view.exp.version, account.savedVersion)
          : view.kind === 'running' || view.kind === 'ready'
            ? sheetsStageText(view.exp)
            : view.kind === 'failed'
              ? view.text
              : view.kind === 'gone'
                ? SHEETS_REMOVED
                : view.kind === 'delivered'
                  ? SHEETS_DELIVERED
                  : ''}
      </p>
      {view.kind === 'ready' && view.exp.url && !stale ? (
        <a
          className={styles.btnPrimary}
          href={view.exp.url}
          download={view.exp.file_name}
          onClick={() => delivered(view.exp.id)}
        >
          {`Download (${view.exp.label ?? PART_EXPORT_LABELS[kind]})`}
        </a>
      ) : null}
      {stale ? (
        <button type="button" className={styles.btn} onClick={() => void make()}>
          {PART_EXPORT_COPY.makeAgain}
        </button>
      ) : null}
      {view.kind === 'idle' ||
      view.kind === 'failed' ||
      view.kind === 'gone' ||
      view.kind === 'delivered' ? (
        <button type="button" className={styles.btn} onClick={() => void make()}>
          {PART_EXPORT_COPY.options[kind].start}
        </button>
      ) : null}
    </div>
  );
}
