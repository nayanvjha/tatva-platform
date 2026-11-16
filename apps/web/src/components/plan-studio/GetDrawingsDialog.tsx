'use client';

import type { HomeRequirements, PlanScene, PlanStatusStep } from '@tatva/contracts';
import { planLevel, planSvg, type SimpleUnits, type VastuEngineVersion } from '@tatva/design';
import { FileArchive, FileStack, Printer } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { SheetsAccount } from './DrawingSheetsCard';
import { download, STEP_LABEL } from './format';
import { Modal } from './Modal';
import type { ArchitectPack } from './pack/build-pack';
import { PACK_COPY as C } from './pack/copy';
import styles from './studio.module.css';

/**
 * BF-160 item 8: the Simple "Get drawings" dialog. First "Download the pack for my architect" (one
 * ZIP made on this device, `pack/build-pack.ts`), then "Print drawing sheets" (the browser's quick
 * print of the floor on screen), then "More file types", which opens today's export dialog
 * unchanged. Signed in with server sheets on (`sheets`), "Include drawing sheets" is offered and
 * ticked. Progress is said in words in a live region; the words SVG, DXF and JSON never show here.
 * Behind `PLAN_STUDIO_SIMPLE=on` (only the simple workspace opens it).
 */

/** The `plan_pack_downloaded` props (D-BF-1606): counts and a flag, no plan content. */
export function packEventProps(pack: Pick<ArchitectPack, 'levelCount' | 'hasSheets' | 'files'>) {
  return {
    level_count: pack.levelCount,
    has_sheets: pack.hasSheets,
    file_count: pack.files.length,
  };
}

type State =
  | { kind: 'idle' }
  | { kind: 'busy'; text: string }
  | { kind: 'done'; notes: string[] }
  | { kind: 'error' };

export function GetDrawingsDialog({
  open,
  onClose,
  plan,
  planId,
  levelId,
  status,
  requirements,
  units,
  vastuEngine,
  sheets = null,
  onMore,
}: {
  open: boolean;
  onClose: () => void;
  plan: PlanScene;
  /** The browser design's id (for BF-050's chosen design in the conversation draft). */
  planId: string;
  /** The floor on screen (Print drawing sheets prints it). */
  levelId?: string;
  status: PlanStatusStep;
  requirements: HomeRequirements | null;
  units: SimpleUnits;
  vastuEngine?: VastuEngineVersion;
  /** DS-063 server sheets: present only when signed in with the design saved to the account. */
  sheets?: SheetsAccount | null;
  /** "More file types": the export dialog. */
  onMore: () => void;
}) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [withSheets, setWithSheets] = useState(true);
  const [printMsg, setPrintMsg] = useState<string | null>(null);
  const helpId = useId();
  const running = useRef(false);
  const empty = plan.walls.length === 0;
  const busy = state.kind === 'busy';

  const makePack = async () => {
    if (running.current) return;
    running.current = true;
    setPrintMsg(null);
    const say = (text: string) => setState({ kind: 'busy', text });
    say(C['progress.summary']);
    try {
      // Loaded only now: the editor's first load does not carry the PDF writer (D-BF-1601).
      const [{ buildArchitectPack }, browser, packSheetsMod] = await Promise.all([
        import('./pack/build-pack'),
        import('./pack/browser'),
        import('./pack/sheets'),
      ]);
      const account = sheets && withSheets ? sheets : null;
      const pack = await buildArchitectPack({
        plan,
        status,
        requirements,
        units,
        vastuEngine,
        when: new Date(),
        chosen: browser.chosenDesign(planId, units === 'metric' ? 'metric' : 'imperial'),
        fonts: await browser.loadPackFonts(),
        rasterize: browser.svgToPng,
        sheets: account
          ? () =>
              packSheetsMod.packSheets(account, {
                onStage: (stage) => say(`${C['progress.sheets']}: ${stage}`),
              })
          : null,
        onProgress: say,
      });
      download(pack.name, 'application/zip', pack.bytes as BlobPart);
      // The web has no `plan_*` event client yet (BF-100, BF-130): the props are ready for it.
      void packEventProps(pack);
      setState({ kind: 'done', notes: pack.notes });
    } catch {
      setState({ kind: 'error' });
    } finally {
      running.current = false;
    }
  };

  const print = () => {
    const w = window.open('', '_blank');
    if (!w) {
      setPrintMsg(C['pack.print_blocked']);
      return;
    }
    const level = planLevel(plan, levelId);
    const svg = planSvg(plan, { title: true, status: STEP_LABEL[status], levelId: level.id });
    w.document.title = plan.levels.length > 1 ? `${plan.name}, ${level.name}` : plan.name;
    w.document.body.innerHTML = svg.replace('<svg ', '<svg preserveAspectRatio="xMidYMin meet" ');
    const el = w.document.body.querySelector('svg');
    if (el) {
      el.setAttribute('width', '100%');
      el.removeAttribute('height');
    }
    w.focus();
    w.print();
    setPrintMsg(C['pack.print_opened']);
  };

  const message =
    state.kind === 'busy'
      ? state.text
      : state.kind === 'done'
        ? [C['pack.success'], ...state.notes].join(' ')
        : state.kind === 'error'
          ? C['pack.error']
          : (printMsg ?? '');

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={C['pack.dialog_title']}
    >
      <div className={styles.packSheet} data-testid="get-drawings">
        <div className={styles.packMain}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary} ${styles.packButton}`}
            onClick={() => void makePack()}
            disabled={busy || empty}
            aria-describedby={helpId}
            data-testid="pack-download"
          >
            <FileArchive size={18} aria-hidden="true" />
            {C['pack.button']}
          </button>
          <p id={helpId} className={styles.caption}>
            {empty ? C['pack.empty_plan'] : C['pack.help']}
          </p>
          {sheets ? (
            <label className={styles.boqRadio}>
              <input
                type="checkbox"
                checked={withSheets}
                disabled={busy}
                onChange={(e) => setWithSheets(e.target.checked)}
              />
              <span>
                {C['pack.include_sheets']}
                <span className={styles.caption}>{` ${C['pack.include_sheets_help']}`}</span>
              </span>
            </label>
          ) : null}
        </div>
        <p
          className={state.kind === 'error' ? styles.notice : styles.muted}
          role="status"
          aria-live="polite"
          data-testid="pack-status"
        >
          {message}
        </p>
        <button type="button" className={styles.card} onClick={print} disabled={busy || empty}>
          <span className={styles.cardTitle}>
            <Printer size={16} aria-hidden="true" /> {C['pack.print']}
          </span>
          <span className={styles.caption}>{C['pack.print_help']}</span>
        </button>
        <button type="button" className={styles.card} onClick={onMore} disabled={busy}>
          <span className={styles.cardTitle}>
            <FileStack size={16} aria-hidden="true" /> {C['pack.more']}
          </span>
          <span className={styles.caption}>{C['pack.more_help']}</span>
        </button>
      </div>
    </Modal>
  );
}
