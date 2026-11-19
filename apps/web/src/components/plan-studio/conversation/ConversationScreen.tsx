'use client';

import {
  type HomeRequirements,
  PLAN_CONVERSATION_MAX_TURNS,
  type PlanConversationTurn,
} from '@tatva/contracts';
import {
  cannotFitView,
  type RegenerateResult,
  type RelaxSuggestion,
  regenerateHome,
} from '@tatva/design';
import type { InterpretResult, RegeneratePreference } from '@tatva/contracts';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HONESTY_LABELS } from '../honesty';
import { CannotFitCard } from '../options/CannotFitCard';
import { OPTIONS_COPY as OC, fill } from '../options/copy';
import { OptionCards } from '../options/OptionCards';
import {
  applyRelax,
  type OptionsState,
  optionsFromHome,
  optionsTurnText,
  personTurn,
  relaxChange,
  requirementsHash,
  roomsWords,
  type StoredOption,
  tatvaTurn,
} from '../options/options-state';
import optionStyles from '../options/options.module.css';
import { RegenerateBar } from '../options/RegenerateBar';
import { timingStart } from '../timing';
import { emptyRegenerate, nextVariation } from '../options/regenerate-state';
import type { PlanMode } from '../prefs';
import studio from '../studio.module.css';
import {
  type ConfirmOutcome,
  Conversation,
  type SheetHeight,
  useConversationLayout,
} from './Conversation';
import { CONV_COPY as C } from './copy';
import styles from './conversation.module.css';
import { type ConversationDraft, appendTurns, writeDraft } from './draft-store';
import { designBrief, noLayoutsText, startDesigns } from './generate-from-requirements';
import { type Interpret, ruleInterpret, startRequirements } from './interpret';
import { emptyFlow } from './requirement-flow';

/** BF-050: what one run of the layout engine gave the screen. */
type RunOutcome = 'shown' | 'failed' | { needs: string };

/**
 * BF-020: the conversation screen before a plan exists: the empty plan area ("Your plan will
 * appear here") with the conversation beside it (panel), over it (drawer) or below it (sheet).
 * The draft (turns, requirements and, from BF-021, the requirement flow) is kept on this device
 * through `draft-store.ts` after every change, so a reload resumes at the same question; when
 * storage is blocked or full, it lasts for this visit and says so once.
 *
 * BF-050: with `optionCards`, "Looks right, make my designs" makes the layouts here (once, through
 * `generateHome`) and the plan area shows up to three option cards, or the cannot-fit card with
 * relax buttons. The options are kept with the draft and cleared when the requirements change.
 */
export function ConversationScreen({
  draft: initialDraft,
  initialText,
  mode,
  onBack,
  onConfirm,
  interpret = ruleInterpret,
  onUpload,
  confirmGenerates = false,
  optionCards,
}: {
  draft: ConversationDraft;
  initialText: string | null;
  mode: PlanMode;
  onBack: () => void;
  onConfirm: (draft: ConversationDraft) => Promise<ConfirmOutcome>;
  interpret?: Interpret;
  /** BF-021: "Upload a plan I have" when the plot is not known (the existing upload). */
  onUpload?: () => void;
  /** BF-032: the confirm card is editable and makes designs (`PlanStudioApp` passes true). */
  confirmGenerates?: boolean;
  /**
   * BF-050: show option cards in the plan area instead of handing over to the wizard. `engine` is
   * the wizard's default engine (unchanged); `onChoose` saves the chosen option as the plan.
   */
  optionCards?: {
    engine: 'v1' | 'v2';
    onChoose: (draft: ConversationDraft, option: StoredOption) => void;
  };
}) {
  const layout = useConversationLayout();
  const [draft, setDraft] = useState<ConversationDraft>(initialDraft);
  // Turns and requirements can change in the same tick, so each change builds on the latest.
  const latest = useRef(initialDraft);
  const [notSaved, setNotSaved] = useState(false);
  // BF-050: the plan area's own state (not kept): working, failed, options gone stale, and the
  // requirements before each relax change (for "Undo my last change").
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [undo, setUndo] = useState<{ requirements: HomeRequirements; change: string }[]>([]);
  // BF-198 (D-BF-1987): opening the compare panel closes the tablet drawer (768 to 1199 px).
  const [drawerClose, setDrawerClose] = useState(0);
  const [sheetRequest, setSheetRequest] = useState<{ height: SheetHeight; key: number } | null>(
    null,
  );
  const askSheet = (height: SheetHeight) =>
    setSheetRequest((r) => ({ height, key: (r?.key ?? 0) + 1 }));

  const save = (change: Partial<ConversationDraft>) => {
    let next: ConversationDraft = { ...latest.current, ...change };
    // BF-050: options made from other requirements are cleared, and the person is asked.
    if (
      'requirements' in change &&
      next.options &&
      !('options' in change) &&
      next.options.requirementsHash !== requirementsHash(next.requirements)
    ) {
      const { options: _gone, regenerate: _regen, ...rest } = next;
      next = rest;
      setStale(true);
    }
    latest.current = next;
    setDraft(next);
    if (!writeDraft(next)) setNotSaved(true);
  };

  // A draft reloaded with options from other requirements (should not happen; kept safe).
  useEffect(() => {
    const d = latest.current;
    if (d.options && d.options.requirementsHash !== requirementsHash(d.requirements)) {
      const { options: _gone, ...rest } = d;
      latest.current = rest;
      setDraft(rest);
      writeDraft(rest);
      setStale(true);
    }
  }, []);

  const requirements: HomeRequirements = draft.requirements ?? startRequirements();
  const units = requirements.units;

  /** Makes the layouts once for the current requirements and keeps the answer with the draft. */
  const run = (extraTurns: PlanConversationTurn[] = []): Promise<RunOutcome> =>
    new Promise((resolve) => {
      if (!optionCards) return resolve('failed');
      // BF-150: the timing readout's "Make my designs" to options (only with `?timing=1`).
      timingStart('designs');
      setWorking(true);
      setFailed(false);
      setStale(false);
      // A tick first, so the words show before the engine runs.
      window.setTimeout(() => {
        const req = latest.current.requirements;
        let outcome: RunOutcome = 'failed';
        try {
          if (req) {
            const made = startDesigns(req, optionCards.engine);
            if (made.ok) {
              const state: OptionsState | null = optionsFromHome(made.home, requirementsHash(req));
              if (state) {
                const say = state.list
                  ? optionsTurnText(state.list.length, req)
                  : (() => {
                      const v = cannotFitView(state.cannotFit!, req.units);
                      return `${v.heading}. ${v.sentence}`;
                    })();
                save({
                  options: state,
                  conversation: appendTurns(latest.current.conversation, [
                    ...extraTurns,
                    tatvaTurn(say),
                  ]),
                });
                outcome = 'shown';
                askSheet('peek');
              } else if (!made.home.ok) {
                outcome = { needs: noLayoutsText(made.home) };
              }
            }
          }
        } catch {
          outcome = 'failed';
        }
        setWorking(false);
        if (outcome === 'failed') setFailed(true);
        resolve(outcome);
      }, 0);
    });

  const confirmHere = async (): Promise<ConfirmOutcome> => {
    const o = await run();
    if (o === 'shown') return 'generated';
    if (o === 'failed') return 'failed';
    return { no_layouts: o.needs };
  };

  /** A relax button: the change is applied, said in the conversation, and the layouts made again. */
  const relax = (s: RelaxSuggestion) => {
    const before = latest.current.requirements;
    if (!before) return;
    const next = applyRelax(before, s);
    if (!next) return;
    const change = relaxChange(s, before);
    setUndo((u) => [...u, { requirements: before, change }]);
    save({ requirements: next });
    void run([personTurn(fill(OC['options.relax_chosen'], { change }))]);
  };

  const undoLast = () => {
    const last = undo[undo.length - 1];
    if (!last) return;
    setUndo((u) => u.slice(0, -1));
    save({ requirements: last.requirements });
    void run([personTurn(fill(OC['options.undone'], { change: last.change }))]);
  };

  /**
   * BF-051: new designs on this screen (no design chosen yet, so no current card and no locks):
   * the next variation with the chosen preferences, through `regenerateHome`. The new set
   * replaces the cards; an answer with no new design is said in the conversation and the cards
   * stay as they were.
   */
  const regenerate = (prefer: RegeneratePreference[], extraTurns: PlanConversationTurn[] = []) => {
    const d = latest.current;
    const req = d.requirements;
    if (!req || !optionCards) return;
    const b = designBrief(req);
    if (!b.ok) return;
    const last = d.regenerate ?? emptyRegenerate();
    const variation = nextVariation(last.variation);
    setWorking(true);
    setFailed(false);
    window.setTimeout(() => {
      let r: RegenerateResult | null = null;
      try {
        r = regenerateHome(
          { requirements: req, plan: null, locks: [], brief: b.brief },
          { keep: [], prefer, variation },
        );
      } catch {
        r = null;
      }
      setWorking(false);
      const regen = { variation, prefer, lastResult: null };
      if (r && r.ok) {
        const state = optionsFromHome(r, requirementsHash(req));
        if (state) {
          save({
            options: state,
            regenerate: regen,
            conversation: appendTurns(latest.current.conversation, [
              ...extraTurns,
              tatvaTurn(optionsTurnText(state.list?.length ?? 0, req)),
            ]),
          });
          askSheet('peek');
          return;
        }
      }
      let say: string = OC['regen.error'];
      if (r && !r.ok && r.kind === 'no_layouts' && 'cannot_fit' in r.home) {
        const v = cannotFitView(r.home.cannot_fit, req.units);
        say = `${r.cause_preference === 'lower_cost' ? `${OC['regen.lower_cost_cause']} ` : ''}${v.heading}. ${v.sentence}`;
      } else if (r && !r.ok && (r.kind === 'blocked' || r.kind === 'refused')) say = r.message;
      else if (r && !r.ok && r.kind === 'question') say = r.question;
      save({
        regenerate: regen,
        conversation: appendTurns(latest.current.conversation, [...extraTurns, tatvaTurn(say)]),
      });
    }, 0);
  };

  /** BF-051: a typed request for new designs (`regenerate`, with any `add_lock` first). */
  const onCommands = (result: Extract<InterpretResult, { kind: 'commands' }>) => {
    const call = result.commands.find((c) => c.name === 'regenerate');
    if (!call || call.name !== 'regenerate') return;
    // No design is chosen on this screen yet, so there is no room to keep.
    const keep = result.commands.some((c) => c.name === 'add_lock')
      ? [tatvaTurn(OC['regen.keep_needs_plan'])]
      : [];
    regenerate(call.args.prefer, keep);
  };

  /** "Change my answers": the conversation's card, with focus on its first "Change" button. */
  const changeAnswers = () => {
    askSheet('full');
    window.setTimeout(() => {
      const region = document.querySelector('section[data-layout]');
      const btn = region?.querySelector<HTMLButtonElement>('button[aria-label^="Change "]');
      btn?.focus();
    }, 0);
  };

  const choose = (o: StoredOption) => {
    if (!optionCards || !latest.current.options) return;
    save({ options: { ...latest.current.options, chosenKey: o.key } });
    optionCards.onChoose(latest.current, o);
  };

  const opts = draft.options;
  const planArea = (() => {
    if (!optionCards) return null;
    if (working)
      return (
        <div className={optionStyles.state} role="status">
          <p>{fill(OC['generate.fitting'], { rooms: roomsWords(draft.requirements) })}</p>
          <p className={optionStyles.honest}>{HONESTY_LABELS.layout}</p>
        </div>
      );
    if (failed)
      return (
        <div className={optionStyles.state} role="alert">
          <p>{OC['generate.error']}</p>
          <button type="button" className={optionStyles.btn} onClick={() => void run()}>
            {OC['common.retry']}
          </button>
        </div>
      );
    if (stale && !opts)
      return (
        <div className={optionStyles.state}>
          <p>{OC['options.stale']}</p>
          <button
            type="button"
            className={`${optionStyles.btn} ${optionStyles.btnPrimary}`}
            onClick={() => void run()}
          >
            {OC['options.stale_go']}
          </button>
        </div>
      );
    if (!opts) return null;
    const undoButton = undo.length ? (
      <button
        type="button"
        className={`${optionStyles.btn} ${optionStyles.btnGhost}`}
        onClick={undoLast}
      >
        {OC['options.undo']}
      </button>
    ) : null;
    if (opts.list && opts.list.length)
      return (
        <>
          <OptionCards
            key={`${opts.requirementsHash}-${draft.regenerate?.variation ?? 0}-${opts.list.map((o) => o.key).join('')}`}
            options={opts.list}
            units={units}
            requirements={draft.requirements}
            onChoose={choose}
            onCompare={(open) => {
              if (open) setDrawerClose((n) => n + 1);
            }}
          />
          {undoButton}
        </>
      );
    if (opts.cannotFit)
      return (
        <>
          <CannotFitCard
            cannotFit={opts.cannotFit}
            units={units}
            onRelax={relax}
            onChangeAnswers={changeAnswers}
          />
          {undoButton}
        </>
      );
    return null;
  })();

  return (
    <>
      <header className={studio.topbar}>
        <button type="button" className={studio.btnGhost} onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          {C['common.back']}
        </button>
        <span className={studio.brand}>{C['brand.name']}</span>
      </header>
      <div className={`${styles.screen} ${layout === 'panel' ? styles.screenPanel : ''}`}>
        <main className={planArea ? optionStyles.area : styles.planArea} data-plan-area="">
          {planArea ? (
            <>
              {notSaved ? (
                <p className={styles.notSaved} role="status">
                  {C['conv.not_saved']}
                </p>
              ) : null}
              {planArea}
            </>
          ) : (
            <div>
              {notSaved ? (
                <p className={styles.notSaved} role="status">
                  {C['conv.not_saved']}
                </p>
              ) : null}
              <p className={styles.planEmpty}>{C['conv.plan_empty']}</p>
            </div>
          )}
        </main>
        <Conversation
          turns={draft.conversation.turns}
          onTurns={(turns: PlanConversationTurn[]) =>
            save({ conversation: { turns: turns.slice(-PLAN_CONVERSATION_MAX_TURNS) } })
          }
          interpret={interpret}
          context={{ requirements, designs: !!opts?.list?.length }}
          layout={layout}
          mode={mode}
          hasPlan={!!opts?.list?.length}
          initialText={initialText}
          onRequirements={(next) => save({ requirements: next })}
          flow={draft.flow ?? emptyFlow()}
          onFlow={(flow) => save({ flow })}
          onUpload={onUpload}
          onConfirm={optionCards ? confirmHere : () => onConfirm(latest.current)}
          confirmGenerates={confirmGenerates}
          sheetRequest={sheetRequest}
          drawerCloseRequest={drawerClose}
          onCommands={optionCards ? onCommands : undefined}
          belowComposer={
            // BF-051: under the input on a laptop, in the bottom sheet on a phone.
            optionCards && opts?.list?.length ? (
              <RegenerateBar
                prefer={draft.regenerate?.prefer ?? []}
                onPrefer={(prefer) =>
                  save({ regenerate: { ...(draft.regenerate ?? emptyRegenerate()), prefer } })
                }
                onRun={() => regenerate(draft.regenerate?.prefer ?? [])}
                kept={[]}
                busy={working}
              />
            ) : null
          }
        />
      </div>
    </>
  );
}
