'use client';

import type {
  InterpretResult,
  Lock,
  PlanAssistantProposal,
  PlanConversationTurn,
  PlanScene,
  PlanToolCall,
  RegeneratePreference,
} from '@tatva/contracts';
import {
  analysePlan,
  applyLockChanges,
  buildDesignContext,
  checkToolStep,
  describeLock,
  type DesignStep,
  type EditContext,
  type EditMemory,
  emptyEditMemory,
  FURNITURE_COPY,
  type CatalogueFurnitureEntry,
  catalogueLabel,
  genericFurniture,
  isFurnitureCall,
  type LockChange,
  markApplied,
  type PlanCommand,
  pendingEdit,
  readEdit,
  rememberTurn,
  removeLockQuestion,
  type SimpleUnits,
  VASTU_EDIT_COPY,
  VASTU_NO_DIRECTION_TEXT,
  type VastuRequirements,
  VastuSearchError,
  type VastuStepInfo,
  type PlacementConfig,
} from '@tatva/design';
import { Icon } from '@tatva/icons/web';
import { useLayoutEffect, useRef, useState } from 'react';
import { ChangePreview, keptThing, type VastuPreview } from '../ChangePreview';
import { CompassPicker } from '../CompassPicker';
import { useFurnitureOn, useFurniturePlacement } from '../furniture-flag';
import { useFurnishChoice, useRealProducts } from '../real-products';
import { HONESTY_LABELS } from '../honesty';
import { usePlanInterpretersContext } from '../model-path';
import styles from './conversation.module.css';
import { type ConversationContext, type Interpret, ruleInterpretNow } from './interpret';

/**
 * BF-072 (D-BF-0720, D-BF-0726, REVIEW): edits in words in the Simple workspace. Every turn goes
 * to the one interpreter (`ruleInterpretNow`) with the design context: the whole plan, the
 * selected rooms, the active floor, the locks, the person's units and the conversation's memory of
 * the last six turns. A `commands` result becomes a preview through BF-071's `checkToolStep`
 * (locks, geometry, hard checks, trade-offs, why Apply is off); nothing changes until Apply.
 *
 * BF-073 (D-BF-0730 to D-BF-0732, REVIEW): the preview is the shared `ChangePreview`, with the
 * after-state outlines on the plan while it is open. A held change offers its own way forward:
 * "Stop keeping ..." for a lock (the `remove_lock` proposal), "Ask for a different change" for a
 * new Important issue, and "Yes, change the length I gave" for a measured length, which checks the
 * change again with that length allowed. Apply is one step of the editor's design history (plan
 * commands and lock changes together, `onApplyStep`), saved before the next turn is read. The
 * locks come from the editor's history (`locks`), never from a second store. If reading or
 * checking throws, the plan is unchanged and the conversation offers Try again.
 */

export const EDIT_UI_COPY = {
  'edit.apply': 'Apply',
  'edit.cancel': 'Cancel',
  'edit.title': 'Change to apply',
  'edit.failed': 'That change could not be made. Your design is unchanged.',
  'edit.done_plan': 'Done. Undo at the top takes it back.',
  'edit.done_lock': 'Done. Tatva will keep this from now on.',
  'edit.done_unlock': 'Done. Tatva no longer keeps this.',
  'edit.discarded': 'Discarded. Your design is unchanged.',
  'edit.advanced': 'Use Advanced editing',
  'preview.confirm_length': 'Yes, change the length I gave',
  // BF-194: the answers to the Vastu questions' buttons.
  'vastu.turned_on': 'Vastu is on now. Say "Make it more Vastu friendly" to look for a change.',
  'vastu.stays_off': 'Vastu stays off for this design.',
  'vastu.front_question': 'Which way does the front of the house face?',
  'vastu.compass_help': 'Turn the compass to where north is, then set it.',
  'vastu.north_set': 'North is set. Ask again to look for a Vastu-friendly change.',
  'vastu.retry': 'Try again',
} as const;

/** BF-194: the front direction answers (each is a sentence the reader turns into `set_facing`). */
const FRONT_OPTIONS = (['north', 'east', 'south', 'west'] as const).map((f) => ({
  id: `front-${f}`,
  label: `The front faces ${f}`,
}));

export interface Preview {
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
  /** BF-073: the person ticked "Yes, change the length I gave" (D-BF-0732). */
  confirmed: boolean;
  /** BF-073: with a lock in the way, the lock to offer "Stop keeping ..." for. */
  lock: Lock | null;
  /** BF-073: why Apply is off, as a code (a lock may hold a change before a proposal is made). */
  why: PlanAssistantProposal['blocked_reason'] | null;
  /** BF-194: an `improve_vastu` change (the choice shown and how many there are). */
  vastu: VastuStepInfo | null;
  /** BF-091: a furniture change's piece lines, and "Could not fit" lines. */
  pieces: string[];
}

type Built = { ok: true; preview: Preview } | { ok: false; reply: InterpretResult };

export interface PreviewOptions {
  selection: readonly string[];
  level_id: string | null;
  units: SimpleUnits;
  /** The locks in force (the editor's design history). */
  locks: readonly Lock[];
  /** BF-073: the person confirmed moving a length they gave. */
  confirm_measured?: boolean;
  /** BF-194: the Vastu settings, north and facing `improve_vastu` reads. */
  vastu?: VastuRequirements | null;
  /** BF-194: the Vastu search's time budget (longer on a phone). */
  vastu_budget_ms?: number;
  /** BF-092 (DS-035): the verified products the picker read, for words naming one. */
  catalogue?: readonly CatalogueFurnitureEntry[];
  /** BF-092 (DS-036): the person's furnish choice; `real` furnishes with real products first. */
  furnish_products?: 'real' | 'generic';
  /** IE-M1c/d/e: the placement rules the server switched on (`PLAN_STUDIO_PLACEMENT`). */
  placement?: PlacementConfig;
}

/**
 * Each call through BF-071's validation order, on a copy, one after another. Throws when the
 * engine throws (BF-073 item 11: the conversation then says so and offers Try again).
 */
export function buildPreview(
  calls: readonly PlanToolCall[],
  plan: PlanScene,
  said: string,
  opts: PreviewOptions,
  summary: string,
): Built {
  const say = (text: string): Built => ({
    ok: false,
    reply: { kind: 'answer', reader: 'rule', text: text.slice(0, 2_000), sources: [] },
  });
  let current = plan;
  let locks: Lock[] = [...opts.locks];
  const commands: PlanCommand[] = [];
  const lockChanges: LockChange[] = [];
  const rooms: string[] = [];
  let proposal: PlanAssistantProposal | null = null;
  let blocked: string | null = null;
  let why: Preview['why'] = null;
  let vastu: VastuStepInfo | null = null;
  const pieces: string[] = [];
  for (const raw of calls) {
    // BF-092 (D-BF-0926): "Furnish the bedroom" follows the choice set in the picker.
    const call: PlanToolCall =
      raw.name === 'furnish_room' && opts.furnish_products && !raw.args.products
        ? { ...raw, args: { ...raw.args, products: opts.furnish_products } }
        : raw;
    const step = checkToolStep(call, current, said, {
      selection: opts.selection,
      level_id: opts.level_id,
      locks,
      units: opts.units,
      confirm_measured: opts.confirm_measured ?? false,
      ...(opts.vastu ? { vastu: opts.vastu } : {}),
      ...(opts.vastu_budget_ms ? { vastu_budget_ms: opts.vastu_budget_ms } : {}),
      ...(opts.catalogue ? { catalogue: opts.catalogue } : {}),
      ...(opts.placement ? { placement: opts.placement } : {}),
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
        why = step.proposal.blocked_reason ?? null;
        rooms.push(...step.proposal.room_ids);
        break;
      }
      if (step.stage === 'lock') {
        // A lock stopped it before a proposal was made: still a held preview, with its reason.
        blocked = step.detail;
        why = 'lock';
        break;
      }
      if (step.reason_kind === 'no_space' && isFurnitureCall(call)) {
        // BF-091: a piece that does not fit is a held preview with the engine's reason; a
        // furnish lists every piece it could not fit (the reason of one piece is the reason).
        blocked = step.detail;
        if (call.name === 'furnish_room') pieces.push(...(step.pieces ?? []));
        // IE-M1b: a real product that does not fit lists the verified products of the same kind
        // that do (after its "Could not fit" line, which the reason above already says).
        else if (call.name === 'place_furniture') pieces.push(...(step.pieces ?? []).slice(1));
        break;
      }
      return say(step.detail);
    }
    if (step.vastu) vastu = step.vastu;
    commands.push(...step.commands);
    lockChanges.push(...step.lock_changes);
    if (step.pieces) pieces.push(...step.pieces);
    rooms.push(...step.rooms);
    if (step.proposal) proposal = step.proposal;
    current = step.after;
    locks = applyLockChanges(locks, step.lock_changes);
  }
  const lock = why === 'lock' ? blockingLock(calls, plan, said, opts) : null;
  return {
    ok: true,
    preview: {
      summary,
      calls: [...calls],
      said,
      on: plan,
      after: current,
      commands: blocked ? [] : commands,
      lockChanges: blocked ? [] : lockChanges,
      rooms: [...new Set(rooms)],
      proposal,
      blocked,
      confirmed: opts.confirm_measured ?? false,
      lock,
      why,
      vastu,
      pieces,
    },
  };
}

/** BF-194: the same `improve_vastu` request for the next choice (back to the first after the
 * last). */
export function nextVastuChoice(
  calls: readonly PlanToolCall[],
  info: VastuStepInfo,
): PlanToolCall[] {
  const next = info.index >= info.count ? 1 : info.index + 1;
  return calls.map((c) =>
    c.name === 'improve_vastu' ? { ...c, args: { ...c.args, choice: next } } : c,
  );
}

/** BF-194: the preview's Vastu part, in the person's units. */
export function vastuPreviewOf(info: VastuStepInfo): Omit<VastuPreview, 'other'> {
  return {
    moves: info.choice.moves,
    line: info.choice.vastu_line,
    rules: info.choice.rule_changes.map((r) => r.text),
    areas: info.choice.area_changes.map((a) => ({
      name: a.name,
      before_mm2: a.before_mm2,
      after_mm2: a.after_mm2,
    })),
    choice: info.index,
    count: info.count,
  };
}

/** BF-194: how long the working line shows before the search starts (about one frame). */
const VASTU_PAINT_MS = 20;

const hasImprove = (r: InterpretResult) =>
  r.kind === 'commands' && r.commands.some((c) => c.name === 'improve_vastu');

/** The lock that holds a change: the one whose removal lets the change past the lock step. */
export function blockingLock(
  calls: readonly PlanToolCall[],
  plan: PlanScene,
  said: string,
  opts: PreviewOptions,
): Lock | null {
  for (const lock of opts.locks) {
    const rest = opts.locks.filter((l) => l.id !== lock.id);
    try {
      const again = buildPreview(calls, plan, said, { ...opts, locks: rest }, '');
      if (!again.ok || again.preview.why !== 'lock') return lock;
    } catch {
      /* not this one */
    }
  }
  return null;
}

/** The touched rooms' outlines after the change, for the canvas (none while Apply is off). */
export function previewOutlines(preview: Preview | null): { x: number; y: number }[][] | null {
  if (!preview || preview.blocked || !preview.commands.length || !preview.rooms.length) return null;
  try {
    const lines = analysePlan(preview.after)
      .rooms.filter((r) => preview.rooms.includes(r.room.id) && r.polygon)
      .map((r) => r.polygon!);
    return lines.length ? lines : null;
  } catch {
    return null;
  }
}

/**
 * BF-091: the piece "it" means after a change is applied: the last piece added, moved or turned;
 * none after a piece is removed or a room change.
 */
export function pieceAfter(commands: readonly PlanCommand[], before: string | null): string | null {
  let piece = before;
  for (const c of commands) {
    if (c.type === 'add_furniture') piece = c.id ?? piece;
    else if (c.type === 'rotate_furniture' || c.type === 'move_furniture') piece = c.id;
    else if (c.type === 'remove_furniture') piece = piece === c.id ? null : piece;
    else piece = null;
  }
  return piece;
}

const newTurnId = () => {
  try {
    return crypto.randomUUID();
  } catch {
    return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }
};

export const sayTurn = (text: string): PlanConversationTurn => ({
  id: newTurnId(),
  at: new Date().toISOString(),
  from: 'tatva',
  text,
  result: { kind: 'answer', reader: 'rule', text, sources: [] },
});

const personTurn = (text: string): PlanConversationTurn => ({
  id: newTurnId(),
  at: new Date().toISOString(),
  from: 'person',
  text,
});

/**
 * The workspace's conversation wiring: the interpreter with the design context, the `commands`
 * handler and the preview card.
 */
export function useWorkspaceEdits({
  doc,
  levelId,
  selection,
  units,
  locks,
  onApplyStep,
  onRegenerate,
  onSay,
  onPreview,
  onAskDifferent,
  vastu = null,
  onTurnOnVastu,
  onSetNorth,
  compassOutline = null,
  vastuBudgetMs,
}: {
  /** The whole plan (every floor). */
  doc: PlanScene;
  levelId: string | null;
  /** Selected room ids. */
  selection: readonly string[];
  units: SimpleUnits;
  /** The locks in force (the editor's design history). */
  locks: readonly Lock[];
  /**
   * BF-073: plan commands and lock changes as one step of the editor's design history, with the
   * one-line summary for the undo toast. False when the editor refused it.
   */
  onApplyStep: (step: DesignStep, summary: string) => boolean;
  /** New designs (BF-051), after any locks in the same sentence were kept. */
  onRegenerate: (prefer: RegeneratePreference[]) => void;
  /** A message in the conversation (after Apply or Cancel). */
  onSay: (turn: PlanConversationTurn) => void;
  /** The after-state outlines on the plan while a preview is open (null clears them). */
  onPreview?: (outlines: { x: number; y: number }[][] | null) => void;
  /** "Ask for a different change": the preview closes and the message box takes focus. */
  onAskDifferent?: () => void;
  /** BF-194: the Vastu settings, north and facing (for Vastu edits and questions). */
  vastu?: VastuRequirements | null;
  /** BF-194: "Turn on Vastu" (the editor writes the brief and the requirements). */
  onTurnOnVastu?: () => void;
  /** BF-194: north from the compass ("Show me on a compass"), as one undo step. */
  onSetNorth?: (bearing_deg: number) => void;
  /** BF-194: the plan outline for the compass. */
  compassOutline?: readonly { x: number; y: number }[] | null;
  /** BF-194: the Vastu search's time budget (the workspace gives phones longer). */
  vastuBudgetMs?: number;
}) {
  const [preview, setPreviewState] = useState<Preview | null>(null);
  const memory = useRef<EditMemory>(emptyEditMemory());
  // BF-091: furniture sentences only while `PLAN_STUDIO_FURNITURE` is on; "it" for a piece.
  const furniture = useFurnitureOn();
  const placementRules = useFurniturePlacement();
  // BF-110: the edit interpreter (local with every switch off; the API first when allowed).
  const editInterpreter = usePlanInterpretersContext().edit;
  const lastPiece = useRef<string | null>(null);
  const live = useRef({ doc, levelId, selection, units, locks, vastu, furniture });
  useLayoutEffect(() => {
    live.current = { doc, levelId, selection, units, locks, vastu, furniture };
  });
  // BF-194: the open Vastu question (its buttons are answered here), the compass, the working
  // line while a Vastu change is looked for, and a search that failed (with Try again).
  const vastuAsk = useRef<'mode_off' | 'no_direction' | null>(null);
  const [compass, setCompass] = useState(false);
  const [working, setWorking] = useState(false);
  // BF-194: the design on which a Vastu search found nothing (the chip rests until it changes).
  const [spentOn, setSpentOn] = useState<PlanScene | null>(null);
  const [vastuFailed, setVastuFailed] = useState<{
    calls: PlanToolCall[];
    said: string;
    summary: string;
  } | null>(null);
  const setPreview = (next: Preview | null) => {
    setPreviewState(next);
    onPreview?.(previewOutlines(next));
  };
  // BF-092: the verified products and the furnish choice, for words about furniture.
  const real = useRealProducts(furniture);
  const [furnishChoice] = useFurnishChoice();
  const realProducts = useRef<readonly CatalogueFurnitureEntry[]>([]);
  useLayoutEffect(() => {
    realProducts.current = real.state === 'ready' ? real.entries : [];
  });
  const opts = (extra: Partial<PreviewOptions> = {}): PreviewOptions => ({
    selection: live.current.selection,
    level_id: live.current.levelId,
    units: live.current.units,
    locks: live.current.locks,
    vastu: live.current.vastu,
    ...(vastuBudgetMs ? { vastu_budget_ms: vastuBudgetMs } : {}),
    catalogue: realProducts.current,
    furnish_products: furnishChoice,
    placement: placementRules,
    ...extra,
  });

  const editContext = (): EditContext => ({
    plan: live.current.doc,
    selection: live.current.selection,
    level_id: live.current.levelId,
    locks: [...live.current.locks],
    units: live.current.units,
    memory: memory.current,
    vastu: live.current.vastu,
    furniture: live.current.furniture,
    last_piece: lastPiece.current,
  });

  /** BF-194: the Vastu questions' buttons ("Turn on Vastu", "Show me on a compass"), or null. */
  const vastuButton = (words: string): InterpretResult | null => {
    const asked = vastuAsk.current;
    if (!asked) return null;
    const w = words.trim().toLowerCase();
    const say = (t: string): InterpretResult => ({
      kind: 'answer',
      reader: 'rule',
      text: t,
      sources: [],
    });
    vastuAsk.current = null;
    if (asked === 'mode_off' && w === VASTU_EDIT_COPY.turn_on.toLowerCase() && onTurnOnVastu) {
      onTurnOnVastu();
      return say(EDIT_UI_COPY['vastu.turned_on']);
    }
    if (asked === 'mode_off' && w === VASTU_EDIT_COPY.not_now.toLowerCase())
      return say(EDIT_UI_COPY['vastu.stays_off']);
    if (asked === 'no_direction' && w === VASTU_EDIT_COPY.set_front.toLowerCase())
      return {
        kind: 'question',
        reader: 'rule',
        question: EDIT_UI_COPY['vastu.front_question'],
        options: FRONT_OPTIONS,
      };
    if (
      asked === 'no_direction' &&
      w === VASTU_EDIT_COPY.show_compass.toLowerCase() &&
      onSetNorth
    ) {
      setCompass(true);
      return say(EDIT_UI_COPY['vastu.compass_help']);
    }
    vastuAsk.current = asked;
    return null;
  };

  /**
   * BF-110: `remote` is a model answer from the API; it takes the rule-based reader's place and
   * goes through the same engine checks (`buildPreview`) before anything is shown.
   */
  const read = (
    text: string,
    context: ConversationContext,
    remote?: InterpretResult,
  ): InterpretResult => {
    const words = text.slice(0, 600);
    setVastuFailed(null);
    setCompass(false);
    const button = vastuButton(words);
    if (button) {
      setPreview(null);
      memory.current = rememberTurn(memory.current, {
        text: words,
        kind: button.kind,
        room_ids: [],
        applied: false,
      });
      return button;
    }
    const edit = editContext();
    const pending = pendingEdit(memory.current);
    let result = remote ?? ruleInterpretNow(words, { ...context, designs: true, edit });
    const first = result;
    const reading = readEdit(words, edit);
    const fromEdit = !remote && JSON.stringify(reading.result) === JSON.stringify(result);
    let rooms = fromEdit ? reading.rooms : [];
    const isRegen =
      result.kind === 'commands' && result.commands.some((c) => c.name === 'regenerate');
    let next: Preview | null = null;
    if (result.kind === 'commands' && !isRegen) {
      // Quotes may come from the words of the question this answers ("2 ft" for "By how much?").
      const said = pending && fromEdit ? `${pending.said} ${words}`.trim() : words;
      let built: Built;
      try {
        built = buildPreview(result.commands, live.current.doc, said, opts(), result.summary);
      } catch (err) {
        // BF-194 (spec section 14): the search ran out of time; the plan is unchanged, Try again.
        if (!(err instanceof VastuSearchError)) throw err;
        setVastuFailed({ calls: result.commands, said, summary: result.summary });
        built = {
          ok: false,
          reply: { kind: 'answer', reader: 'rule', text: VASTU_EDIT_COPY.error, sources: [] },
        };
      }
      if (built.ok) {
        next = built.preview;
        rooms = built.preview.rooms.length ? built.preview.rooms : rooms;
      } else result = built.reply;
    }
    if (
      hasImprove(first) &&
      result.kind === 'answer' &&
      (result.text.startsWith(VASTU_EDIT_COPY.no_help) ||
        result.text.startsWith(VASTU_EDIT_COPY.already))
    )
      setSpentOn(live.current.doc);
    // BF-194: a Vastu question's buttons are answered by `vastuButton` on the next turn.
    vastuAsk.current =
      result.kind === 'question'
        ? result.question === VASTU_EDIT_COPY.mode_off
          ? 'mode_off'
          : result.question === VASTU_NO_DIRECTION_TEXT
            ? 'no_direction'
            : null
        : null;
    setPreview(next);
    memory.current = rememberTurn(memory.current, {
      text: words,
      kind: result.kind,
      room_ids: rooms,
      applied: false,
      ...(fromEdit && result.kind === 'question' && reading.pending
        ? { pending: reading.pending }
        : {}),
    });
    return result;
  };

  // BF-073 (item 11): a reader or engine error leaves the plan as it was; the conversation shows
  // "Something went wrong reading that. Your design is unchanged. Try again." with Try again.
  const interpret: Interpret = async (text, context) => {
    try {
      // BF-194: a Vastu search shows "Looking for a Vastu-friendly change" while it runs.
      const peek = readEdit(text.slice(0, 600), editContext()).result;
      if (hasImprove(peek)) {
        setWorking(true);
        // Let the working line paint before the search runs (a timer, not a frame: a frame
        // never comes in a hidden tab).
        await new Promise<void>((r) => setTimeout(r, VASTU_PAINT_MS));
      }
      if (editInterpreter.kind === 'local') return read(text, context);
      const outcome = await editInterpreter.interpret({
        text,
        purpose: 'edit',
        context: buildDesignContext({
          project_id: null,
          requirements: context.requirements,
          locks: [...live.current.locks],
          plan: live.current.doc,
          level_id: live.current.levelId,
          selection: live.current.selection,
        }),
        rules: () => read(text, context),
      });
      return outcome.reader === 'model' ? read(text, context, outcome.result) : outcome.result;
    } catch (err) {
      setPreview(null);
      throw err instanceof Error ? err : new Error(String(err));
    } finally {
      setWorking(false);
    }
  };

  /** BF-051 through words: "show me another design", "keep the pooja room and show me others". */
  const onCommands = (result: Extract<InterpretResult, { kind: 'commands' }>, words: string) => {
    const regen = result.commands.find((c) => c.name === 'regenerate');
    if (!regen || regen.name !== 'regenerate') return;
    const adds = result.commands.filter((c) => c.name === 'add_lock');
    if (adds.length) {
      // The person asked to keep these in the same sentence as new designs: one history step now.
      try {
        const built = buildPreview(adds, live.current.doc, words, opts(), result.summary);
        if (built.ok && built.preview.lockChanges.length)
          onApplyStep({ commands: [], lock_changes: built.preview.lockChanges }, result.summary);
      } catch {
        /* A lock that cannot be kept: new designs still come, with the locks there are. */
      }
    }
    onRegenerate(regen.args.prefer);
  };

  const failed = () => {
    setPreview(null);
    onSay(sayTurn(EDIT_UI_COPY['edit.failed']));
  };

  const apply = () => {
    const p = preview;
    if (!p || p.blocked) return;
    let { commands, lockChanges } = p;
    if (live.current.doc !== p.on) {
      // The plan changed since the preview: check the same change again on today's plan.
      let again: Built;
      try {
        again = buildPreview(
          p.calls,
          live.current.doc,
          p.said,
          opts({ confirm_measured: p.confirmed }),
          p.summary,
        );
      } catch {
        return failed();
      }
      if (!again.ok || again.preview.blocked) return failed();
      ({ commands, lockChanges } = again.preview);
    }
    // D-BF-0732: a confirmed measured length is recorded in the conversation as the person's turn.
    if (p.confirmed) onSay(personTurn(EDIT_UI_COPY['preview.confirm_length']));
    // BF-091: "Added King-size bed." for a placement (the undo toast and the conversation).
    const placed = p.calls.find((c) => c.name === 'place_furniture');
    const placedItem = placed?.name === 'place_furniture' ? placed.args.item : null;
    const product =
      placedItem && typeof placedItem !== 'string'
        ? realProducts.current.find((e) => e.catalogue_id === placedItem.catalogue_id)
        : undefined;
    const label =
      typeof placedItem === 'string'
        ? genericFurniture(placedItem)?.label
        : product
          ? catalogueLabel(product)
          : null;
    const summary = label
      ? FURNITURE_COPY.applied.replace('{label}', label)
      : (p.proposal?.summary ?? p.summary);
    if (!onApplyStep({ commands, lock_changes: lockChanges }, summary)) return failed();
    lastPiece.current = pieceAfter(commands, lastPiece.current);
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

  /** "Yes, change the length I gave": the same change checked again with that length allowed. */
  const confirmMeasured = (yes: boolean) => {
    const p = preview;
    if (!p) return;
    try {
      const again = buildPreview(
        p.calls,
        live.current.doc,
        p.said,
        opts({ confirm_measured: yes }),
        p.summary,
      );
      if (!again.ok) return failed();
      // Unticked, the held preview stays (its reason and the box); ticked, Apply is on.
      setPreview({ ...again.preview, confirmed: yes });
    } catch {
      failed();
    }
  };

  /** BF-194: "Show the other choice": the next Vastu choice, previewed the same way. */
  const otherChoice = () => {
    const p = preview;
    if (!p?.vastu || p.vastu.count < 2) return;
    try {
      const calls = nextVastuChoice(p.calls, p.vastu);
      const built = buildPreview(calls, live.current.doc, p.said, opts(), p.summary);
      if (built.ok) setPreview(built.preview);
      else failed();
    } catch {
      failed();
    }
  };

  /** BF-194: Try again after a Vastu search that failed. */
  const retryVastu = () => {
    const f = vastuFailed;
    if (!f) return;
    setVastuFailed(null);
    try {
      const built = buildPreview(f.calls, live.current.doc, f.said, opts(), f.summary);
      if (built.ok) setPreview(built.preview);
      else
        onSay(
          sayTurn(built.reply.kind === 'answer' ? built.reply.text : EDIT_UI_COPY['edit.failed']),
        );
    } catch {
      setVastuFailed(f);
    }
  };

  /** "Stop keeping the Pooja room": the `remove_lock` proposal, as its own preview. */
  const stopKeeping = (lock: Lock) => {
    const call = { name: 'remove_lock', args: { lock_id: lock.id } } as PlanToolCall;
    try {
      const built = buildPreview(
        [call],
        live.current.doc,
        '',
        opts(),
        removeLockQuestion(lock, live.current.doc),
      );
      if (built.ok) setPreview(built.preview);
      else failed();
    } catch {
      failed();
    }
  };

  const card = preview ? (
    <section
      className={styles.editCard}
      aria-label={EDIT_UI_COPY['edit.title']}
      data-testid="edit-preview"
    >
      <ChangePreview
        proposal={preview.proposal}
        summary={preview.proposal?.summary ?? preview.summary}
        units={units}
        canApply={
          !preview.blocked && (preview.commands.length > 0 || preview.lockChanges.length > 0)
        }
        onApply={apply}
        onCancel={discard}
        blocked={preview.blocked}
        blockedReason={preview.why}
        pieces={preview.pieces}
        stopKeeping={
          preview.lock
            ? {
                thing: keptThing(describeLock(preview.lock, doc)),
                onSelect: () => stopKeeping(preview.lock!),
              }
            : null
        }
        onAskDifferent={() => {
          setPreview(null);
          onAskDifferent?.();
        }}
        measured={
          preview.why === 'measured_length' || preview.confirmed
            ? { confirmed: preview.confirmed, onChange: confirmMeasured }
            : null
        }
        title={false}
        vastu={
          preview.vastu
            ? {
                ...vastuPreviewOf(preview.vastu),
                other: preview.vastu.count > 1 ? otherChoice : null,
              }
            : null
        }
        footer={
          <p className={styles.honest}>
            <Icon name="status-info" size={16} />
            <span>{HONESTY_LABELS.ruleReader}</span>
          </p>
        }
      />
    </section>
  ) : null;
  // BF-194: the working line, the failed search with Try again, and the compass.
  const extra =
    working || vastuFailed || (compass && onSetNorth) ? (
      <section className={styles.editCard} aria-label={VASTU_EDIT_COPY.preview_heading}>
        {working ? (
          <p role="status" data-testid="vastu-working">
            {VASTU_EDIT_COPY.working}
          </p>
        ) : null}
        {vastuFailed ? (
          <div role="alert" data-testid="vastu-error">
            <p>{VASTU_EDIT_COPY.error}</p>
            <button type="button" onClick={retryVastu}>
              {EDIT_UI_COPY['vastu.retry']}
            </button>
          </div>
        ) : null}
        {compass && onSetNorth ? (
          <CompassPicker
            outline={compassOutline}
            onSet={(b) => {
              setCompass(false);
              onSetNorth(b);
              onSay(sayTurn(EDIT_UI_COPY['vastu.north_set']));
            }}
            onCancel={() => setCompass(false)}
          />
        ) : null}
      </section>
    ) : null;
  return {
    interpret,
    onCommands,
    card:
      card || extra ? (
        <>
          {extra}
          {card}
        </>
      ) : null,
    preview,
    working,
    vastuFailed: vastuFailed !== null,
    /** BF-194: a Vastu search on this very design found no change (the chip rests). */
    vastuSpent: spentOn !== null && spentOn === doc,
  };
}
