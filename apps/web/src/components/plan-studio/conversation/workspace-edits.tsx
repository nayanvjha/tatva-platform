'use client';

import type {
  InterpretResult,
  PlanAssistantProposal,
  PlanConversationTurn,
  PlanScene,
  PlanToolCall,
  RegeneratePreference,
} from '@tatva/contracts';
import {
  applyLockChanges,
  applyPlanCommands,
  checkToolStep,
  checksView,
  type EditContext,
  type EditMemory,
  emptyEditMemory,
  type LockChange,
  markApplied,
  type PlanCommand,
  pendingEdit,
  readEdit,
  rememberTurn,
  type SimpleUnits,
} from '@tatva/design';
import { Info } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { HONESTY_LABELS } from '../honesty';
import styles from './conversation.module.css';
import { readPlanLocks, writePlanLocks } from './draft-store';
import { type ConversationContext, type Interpret, ruleInterpretNow } from './interpret';

/**
 * BF-072 (D-BF-0720, D-BF-0726, REVIEW): edits in words in the Simple workspace. Every turn goes
 * to the one interpreter (`ruleInterpretNow`) with the design context: the whole plan, the
 * selected rooms, the active floor, the locks (`draft-store.ts`), the person's units and the
 * conversation's memory of the last six turns. A `commands` result becomes a preview through
 * BF-071's `checkToolStep` (locks, geometry, hard checks, trade-offs, why Apply is off); nothing
 * changes until Apply. Apply puts the previewed plan in the editor's history as one undo step
 * (`onApplyPlan`) and writes lock changes to `draft-store.ts`. A request for new designs goes to
 * "Show me other designs" (`onRegenerate`). `PS/Editor.tsx` and `PS/store.ts` are not changed.
 */

export const EDIT_UI_COPY = {
  'edit.apply': 'Apply',
  'edit.discard': 'Discard',
  'edit.title': 'Change to apply',
  'edit.also': 'What else changes',
  'edit.new_issues': 'New things the checks will mention',
  'edit.kept': 'Checked against what you asked to keep',
  'edit.failed': 'That change could not be made. Your design is unchanged.',
  'edit.done_plan': 'Done. Undo at the top takes it back.',
  'edit.done_lock': 'Done. Tatva will keep this from now on.',
  'edit.done_unlock': 'Done. Tatva no longer keeps this.',
  'edit.discarded': 'Discarded. Your design is unchanged.',
  'edit.advanced': 'Use Advanced editing',
} as const;

interface Preview {
  summary: string;
  calls: PlanToolCall[];
  said: string;
  /** The plan the preview was made on; Apply checks again if the plan changed since. */
  on: PlanScene;
  after: PlanScene;
  commands: PlanCommand[];
  lockChanges: LockChange[];
  rooms: string[];
  proposal: PlanAssistantProposal | null;
  blocked: string | null;
}

type Built = { ok: true; preview: Preview } | { ok: false; reply: InterpretResult };

/** Each call through BF-071's validation order, on a copy, one after another. */
export function buildPreview(
  calls: readonly PlanToolCall[],
  plan: PlanScene,
  said: string,
  opts: {
    selection: readonly string[];
    level_id: string | null;
    units: SimpleUnits;
    planId: string;
  },
  summary: string,
): Built {
  const say = (text: string): Built => ({
    ok: false,
    reply: { kind: 'answer', reader: 'rule', text: text.slice(0, 2_000), sources: [] },
  });
  let current = plan;
  let locks = readPlanLocks(opts.planId);
  const commands: PlanCommand[] = [];
  const lockChanges: LockChange[] = [];
  const rooms: string[] = [];
  let proposal: PlanAssistantProposal | null = null;
  let blocked: string | null = null;
  try {
    for (const call of calls) {
      const step = checkToolStep(call, current, said, {
        selection: opts.selection,
        level_id: opts.level_id,
        locks,
        units: opts.units,
      });
      if (!step.ok) {
        if (step.question)
          return {
            ok: false,
            reply: {
              kind: 'question',
              reader: 'rule',
              question: step.question.text.slice(0, 200),
              ...(step.question.options.length
                ? {
                    options: step.question.options
                      .slice(0, 6)
                      .map((o) => ({ id: o.id.slice(0, 40), label: o.label.slice(0, 80) })),
                  }
                : {}),
            },
          };
        if (step.proposal?.apply_blocked) {
          // Shown with Apply off and the reason (a lock, a new Important issue, a measured length).
          proposal = step.proposal;
          blocked = step.proposal.apply_blocked;
          rooms.push(...step.proposal.room_ids);
          break;
        }
        return say(step.detail);
      }
      commands.push(...step.commands);
      lockChanges.push(...step.lock_changes);
      rooms.push(...step.rooms);
      if (step.proposal) proposal = step.proposal;
      current = step.after;
      locks = applyLockChanges(locks, step.lock_changes);
    }
  } catch {
    return say(EDIT_UI_COPY['edit.failed']);
  }
  return {
    ok: true,
    preview: {
      summary,
      calls: [...calls],
      said,
      on: plan,
      after: current,
      commands,
      lockChanges,
      rooms: [...new Set(rooms)],
      proposal,
      blocked,
    },
  };
}

const sayTurn = (text: string): PlanConversationTurn => ({
  id: (() => {
    try {
      return crypto.randomUUID();
    } catch {
      return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    }
  })(),
  at: new Date().toISOString(),
  from: 'tatva',
  text,
  result: { kind: 'answer', reader: 'rule', text, sources: [] },
});

/**
 * The workspace's conversation wiring: the interpreter with the design context, the `commands`
 * handler and the preview card.
 */
export function useWorkspaceEdits({
  planId,
  doc,
  levelId,
  selection,
  units,
  onApplyPlan,
  onRegenerate,
  onSay,
}: {
  planId: string;
  /** The whole plan (every floor). */
  doc: PlanScene;
  levelId: string | null;
  /** Selected room ids. */
  selection: readonly string[];
  units: SimpleUnits;
  /** The previewed plan, as one undo step in the editor's history. */
  onApplyPlan: (scene: PlanScene) => void;
  /** New designs (BF-051), after any locks in the same sentence were written. */
  onRegenerate: (prefer: RegeneratePreference[]) => void;
  /** A Tatva message in the conversation (after Apply or Discard). */
  onSay: (turn: PlanConversationTurn) => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const memory = useRef<EditMemory>(emptyEditMemory());
  const live = useRef({ doc, levelId, selection, units });
  useLayoutEffect(() => {
    live.current = { doc, levelId, selection, units };
  });

  const editContext = (): EditContext => ({
    plan: live.current.doc,
    selection: live.current.selection,
    level_id: live.current.levelId,
    locks: readPlanLocks(planId),
    units: live.current.units,
    memory: memory.current,
  });

  const interpret: Interpret = (text, context: ConversationContext) => {
    const words = text.slice(0, 600);
    const edit = editContext();
    const pending = pendingEdit(memory.current);
    let result = ruleInterpretNow(words, { ...context, designs: true, edit });
    const reading = readEdit(words, edit);
    const fromEdit = JSON.stringify(reading.result) === JSON.stringify(result);
    let rooms = fromEdit ? reading.rooms : [];
    const isRegen =
      result.kind === 'commands' && result.commands.some((c) => c.name === 'regenerate');
    if (result.kind === 'commands' && !isRegen) {
      // Quotes may come from the words of the question this answers ("2 ft" for "By how much?").
      const said = pending && fromEdit ? `${pending.said} ${words}`.trim() : words;
      const built = buildPreview(
        result.commands,
        live.current.doc,
        said,
        {
          selection: live.current.selection,
          level_id: live.current.levelId,
          units: live.current.units,
          planId,
        },
        result.summary,
      );
      if (built.ok) {
        setPreview(built.preview);
        rooms = built.preview.rooms.length ? built.preview.rooms : rooms;
      } else {
        setPreview(null);
        result = built.reply;
      }
    }
    memory.current = rememberTurn(memory.current, {
      text: words,
      kind: result.kind,
      room_ids: rooms,
      applied: false,
      ...(fromEdit && result.kind === 'question' && reading.pending
        ? { pending: reading.pending }
        : {}),
    });
    return Promise.resolve(result);
  };

  /** BF-051 through words: "show me another design", "keep the pooja room and show me others". */
  const onCommands = (result: Extract<InterpretResult, { kind: 'commands' }>, words: string) => {
    const regen = result.commands.find((c) => c.name === 'regenerate');
    if (!regen || regen.name !== 'regenerate') return;
    const locks = result.commands.filter((c) => c.name === 'add_lock');
    if (locks.length) {
      // The person asked to keep these in the same sentence as new designs: written now.
      const built = buildPreview(
        locks,
        live.current.doc,
        words,
        {
          selection: live.current.selection,
          level_id: live.current.levelId,
          units: live.current.units,
          planId,
        },
        result.summary,
      );
      if (built.ok && built.preview.lockChanges.length) {
        try {
          writePlanLocks(
            planId,
            applyLockChanges(readPlanLocks(planId), built.preview.lockChanges),
          );
        } catch {
          /* A lock that cannot be kept: new designs still come, with the locks there are. */
        }
      }
    }
    onRegenerate(regen.args.prefer);
  };

  const apply = () => {
    const p = preview;
    if (!p || p.blocked) return;
    let after = p.after;
    let commands = p.commands;
    let lockChanges = p.lockChanges;
    if (live.current.doc !== p.on) {
      // The plan changed since the preview: check the same change again on today's plan.
      const again = buildPreview(
        p.calls,
        live.current.doc,
        p.said,
        {
          selection: live.current.selection,
          level_id: live.current.levelId,
          units: live.current.units,
          planId,
        },
        p.summary,
      );
      if (!again.ok || again.preview.blocked) {
        setPreview(null);
        onSay(sayTurn(EDIT_UI_COPY['edit.failed']));
        return;
      }
      ({ after, commands, lockChanges } = again.preview);
    }
    try {
      if (commands.length) {
        // The preview's plan, checked once more by the engine, as one undo step.
        applyPlanCommands(live.current.doc, commands);
        onApplyPlan(after);
      }
      if (lockChanges.length)
        writePlanLocks(planId, applyLockChanges(readPlanLocks(planId), lockChanges));
    } catch {
      setPreview(null);
      onSay(sayTurn(EDIT_UI_COPY['edit.failed']));
      return;
    }
    memory.current = markApplied(memory.current, p.rooms.length ? p.rooms : undefined);
    setPreview(null);
    onSay(
      sayTurn(
        commands.length
          ? EDIT_UI_COPY['edit.done_plan']
          : lockChanges.some((c) => c.op === 'add')
            ? EDIT_UI_COPY['edit.done_lock']
            : EDIT_UI_COPY['edit.done_unlock'],
      ),
    );
  };

  const discard = () => {
    setPreview(null);
    onSay(sayTurn(EDIT_UI_COPY['edit.discarded']));
  };

  const card = preview ? (
    <PreviewCard preview={preview} onApply={apply} onDiscard={discard} />
  ) : null;
  return { interpret, onCommands, card, preview };
}

/** The preview of one change: what it does, what else changes, and Apply or Discard. */
function PreviewCard({
  preview,
  onApply,
  onDiscard,
}: {
  preview: Preview;
  onApply: () => void;
  onDiscard: () => void;
}) {
  const p = preview.proposal;
  const C = EDIT_UI_COPY;
  const blockedId = 'ws-edit-blocked';
  // New checks in BF-120's homeowner words (never the engine's technical messages).
  const issues = (() => {
    if (!p?.findings_added.length) return [];
    try {
      return [
        ...new Set(
          checksView(preview.after, p.findings_added)
            .cards.filter((c) => c.status === 'important_issue' || c.status === 'needs_attention')
            .map((c) => (c.where ? `${c.title} (${c.where})` : c.title)),
        ),
      ].slice(0, 5);
    } catch {
      return [];
    }
  })();
  return (
    <section className={styles.editCard} aria-label={C['edit.title']} data-testid="edit-preview">
      <p className={styles.body}>{preview.summary}</p>
      {p && p.summary !== preview.summary ? <p className={styles.body}>{p.summary}</p> : null}
      {p?.tradeoffs?.length ? (
        <>
          <p className={styles.editHead}>{C['edit.also']}</p>
          <ul className={styles.lines}>
            {p.tradeoffs.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </>
      ) : null}
      {issues.length ? (
        <>
          <p className={styles.editHead}>{C['edit.new_issues']}</p>
          <ul className={styles.lines}>
            {issues.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </>
      ) : null}
      {p?.locks_checked?.length ? (
        <p className={styles.editHead}>
          {C['edit.kept']}: {p.locks_checked.join(', ')}
        </p>
      ) : null}
      {preview.blocked ? (
        <p className={styles.body} id={blockedId} role="note">
          {preview.blocked}
        </p>
      ) : null}
      <div className={styles.row}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          onClick={onApply}
          disabled={Boolean(preview.blocked)}
          aria-describedby={preview.blocked ? blockedId : undefined}
        >
          {C['edit.apply']}
        </button>
        <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onDiscard}>
          {C['edit.discard']}
        </button>
      </div>
      <p className={styles.honest}>
        <Info size={16} aria-hidden="true" />
        <span>{HONESTY_LABELS.ruleReader}</span>
      </p>
    </section>
  );
}
