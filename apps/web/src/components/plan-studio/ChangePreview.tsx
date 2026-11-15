'use client';

import type { PlanAssistantProposal } from '@tatva/contracts';
import { areaText, GENERIC_BADGE, PLAIN_RULE_WORDS, UNKNOWN_FINDING_TITLE } from '@tatva/design';
import { type ReactNode, useId } from 'react';
import type { Units } from './format';
import styles from './studio.module.css';

/** BF-073: the change preview's words (copy deck keys in `design-sheets/copy.md`). */
export const PREVIEW_COPY = {
  'preview.title': 'Here is the change',
  'preview.summary': '{room}: {before} to {after}',
  'preview.also_head': 'What else moves',
  'preview.checks': 'Checks',
  'preview.new_issue': 'New: {issue}',
  'preview.fixed': 'Fixed: {issue}',
  'preview.no_new': 'No new issues.',
  'preview.keeps': 'Keeps: {things}',
  'preview.blocked': 'Cannot apply this change',
  'preview.stop_keeping': 'Stop keeping {thing}',
  'preview.ask_different': 'Ask for a different change',
  'preview.confirm_length': 'Yes, change the length I gave',
  'preview.apply': 'Apply',
  'common.cancel': 'Cancel',
} as const;

const P = PREVIEW_COPY;
const LINES_MAX = 6;
const CHECKS_MAX = 4;

export const fillCopy = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? `{${k}}`));

/** A check in homeowner words (BF-120's plain title), never the engine's own message. */
const plainTitle = (ruleId: string) =>
  PLAIN_RULE_WORDS[ruleId]?.plain_title ?? UNKNOWN_FINDING_TITLE;

/** "Keep the Pooja room" becomes "the Pooja room" (the lock's thing, for Keeps and Stop keeping). */
export const keptThing = (label: string) => /^Keep (.+)$/.exec(label)?.[1] ?? label;

/** The lines a preview shows, worked out from a proposal (exported for tests). */
export function previewSections(proposal: PlanAssistantProposal | null, units: Units) {
  if (!proposal) return { sizes: [], also: [], added: [], fixed: [], keeps: [] };
  const area = (m2: number) => areaText(m2 * 1_000_000, units);
  const own = proposal.area_changes.filter((a) => proposal.summary.includes(a.name));
  const sizes = (own.length ? own : proposal.area_changes.slice(0, 1)).map((a) =>
    fillCopy(P['preview.summary'], {
      room: a.name,
      before: area(a.before_m2),
      after: area(a.after_m2),
    }),
  );
  const titles = (fs: typeof proposal.findings_added) => [
    ...new Set(fs.filter((f) => f.severity !== 'info').map((f) => plainTitle(f.rule_id))),
  ];
  const cleared = titles(proposal.findings_removed);
  const raised = titles(proposal.findings_added);
  return {
    sizes: sizes.slice(0, 2),
    also: (proposal.tradeoffs ?? []).slice(0, LINES_MAX),
    added: raised.filter((t) => !cleared.includes(t)).slice(0, CHECKS_MAX),
    fixed: cleared.filter((t) => !raised.includes(t)).slice(0, CHECKS_MAX),
    keeps: [...new Set((proposal.locks_checked ?? []).map(keptThing))],
  };
}

/**
 * BF-091 (D-BF-0918): a furniture preview's pieces, one line each ("King-size bed, 6 ft 1 in x
 * 6 ft 9 in, against the north wall", "Could not fit: ..."), then the generic badge. Text only.
 */
export function FurnishPreviewList({ pieces }: { pieces: readonly string[] }) {
  const lines = pieces.filter((l) => l !== GENERIC_BADGE);
  const generic = pieces.includes(GENERIC_BADGE);
  if (!lines.length && !generic) return null;
  return (
    <>
      {lines.length ? (
        <ul className={styles.list} data-testid="preview-pieces">
          {lines.map((l) => (
            <li key={l} className={/^Could not fit:/.test(l) ? styles.error : styles.muted}>
              {l}
            </li>
          ))}
        </ul>
      ) : null}
      {generic ? (
        <p className={styles.muted} data-testid="preview-generic">
          {GENERIC_BADGE}
        </p>
      ) : null}
    </>
  );
}

/**
 * BF-073 (item 1; D-BF-0730, REVIEW): the one change preview, used by the Simple conversation, the
 * selected-thing card and the Advanced assistant panel, so every change reads the same. In order:
 * the one-line summary (and the room's size before and after), "What else moves" (the proposal's
 * trade-offs), "Checks" as plain New and Fixed lines, "Keeps" (the locks the change was checked
 * against), then why Apply is off with its own way forward, and Apply (the one primary button) and
 * Cancel. A held change keeps its reason visible next to the disabled Apply.
 */
export function ChangePreview({
  proposal,
  summary,
  units,
  canApply,
  onApply,
  onCancel,
  blocked,
  blockedReason,
  stopKeeping,
  onAskDifferent,
  measured,
  title = true,
  footer,
  testId = 'change-preview',
  pieces = null,
}: {
  /** The checked proposal (null for a change to locks only). */
  proposal: PlanAssistantProposal | null;
  /** The one line: what changes. */
  summary: string;
  units: Units;
  canApply: boolean;
  onApply: () => void;
  onCancel: () => void;
  /** Why Apply is off (the proposal's `apply_blocked`, or a reason from the caller). */
  blocked?: string | null;
  /** Why Apply is off, as a code, when there is no proposal to carry it (default: the
   * proposal's `blocked_reason`). */
  blockedReason?: PlanAssistantProposal['blocked_reason'] | null;
  /** With `blocked_reason: 'lock'`: the kept thing and the way to stop keeping it. */
  stopKeeping?: { thing: string; onSelect: () => void } | null;
  /** With `blocked_reason: 'new_important_issue'`: back to the conversation for another change. */
  onAskDifferent?: (() => void) | null;
  /** With `blocked_reason: 'measured_length'` (and after ticking it): the person confirms
   * changing a length they gave; ticked, the reason gives way to an enabled Apply. */
  measured?: { confirmed: boolean; onChange: (yes: boolean) => void } | null;
  /** Shows "Here is the change" above the summary. */
  title?: boolean;
  footer?: ReactNode;
  testId?: string;
  /** BF-091: a furniture change's piece lines (shown under the summary). */
  pieces?: readonly string[] | null;
}) {
  const id = useId();
  const s = previewSections(proposal, units);
  const reason = blocked ?? proposal?.apply_blocked ?? null;
  const why = blockedReason ?? proposal?.blocked_reason ?? null;
  const showReason = Boolean(reason);
  const describedBy = showReason ? `${id}-blocked` : undefined;
  return (
    <div className={styles.selPreview} data-testid={testId}>
      {title ? <p className={styles.selTitle}>{P['preview.title']}</p> : null}
      <p className={styles.selExplain} data-testid="preview-summary">
        {summary}
      </p>
      {pieces?.length ? <FurnishPreviewList pieces={pieces} /> : null}
      {s.sizes.map((line) => (
        <p key={line} className={styles.muted}>
          {line}
        </p>
      ))}
      {s.also.length ? (
        <>
          <p className={styles.selGroupLabel}>{P['preview.also_head']}</p>
          <ul className={styles.list} data-testid="preview-also">
            {s.also.map((t) => (
              <li key={t} className={styles.muted}>
                {t}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {proposal ? (
        <>
          <p className={styles.selGroupLabel}>{P['preview.checks']}</p>
          {s.added.length || s.fixed.length ? (
            <ul className={styles.list} data-testid="preview-checks">
              {s.added.map((t) => (
                <li key={`a${t}`} className={styles.muted}>
                  {fillCopy(P['preview.new_issue'], { issue: t })}
                </li>
              ))}
              {s.fixed.map((t) => (
                <li key={`f${t}`} className={styles.muted}>
                  {fillCopy(P['preview.fixed'], { issue: t })}
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.muted}>{P['preview.no_new']}</p>
          )}
        </>
      ) : null}
      {s.keeps.length ? (
        <p className={styles.muted} data-testid="preview-keeps">
          {fillCopy(P['preview.keeps'], { things: s.keeps.join(', ') })}
        </p>
      ) : null}
      {showReason ? (
        <div id={`${id}-blocked`} className={styles.selBlocked} data-testid="preview-blocked">
          <p className={styles.error}>{P['preview.blocked']}</p>
          <p className={styles.error}>{reason}</p>
        </div>
      ) : null}
      {measured ? (
        <label className={styles.previewConfirm}>
          <input
            type="checkbox"
            checked={measured.confirmed}
            onChange={(e) => measured.onChange(e.target.checked)}
          />
          <span>{P['preview.confirm_length']}</span>
        </label>
      ) : null}
      {(why === 'lock' && stopKeeping) || (why === 'new_important_issue' && onAskDifferent) ? (
        <div className={styles.row}>
          {why === 'lock' && stopKeeping ? (
            <button type="button" className={styles.selAction} onClick={stopKeeping.onSelect}>
              {fillCopy(P['preview.stop_keeping'], { thing: stopKeeping.thing })}
            </button>
          ) : null}
          {why === 'new_important_issue' && onAskDifferent ? (
            <button type="button" className={styles.selAction} onClick={onAskDifferent}>
              {P['preview.ask_different']}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={styles.row}>
        <button
          type="button"
          className={`${styles.selAction} ${styles.btnPrimary}`}
          onClick={onApply}
          disabled={!canApply}
          aria-describedby={describedBy}
        >
          {P['preview.apply']}
        </button>
        <button type="button" className={styles.selAction} onClick={onCancel}>
          {P['common.cancel']}
        </button>
      </div>
      {footer}
    </div>
  );
}
