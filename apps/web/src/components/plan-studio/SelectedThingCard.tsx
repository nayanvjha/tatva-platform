'use client';

import type { Lock, PlanAssistantProposal, PlanScene } from '@tatva/contracts';
import {
  buildProposal,
  checkToolStep,
  describeLock,
  type DesignStep,
  explainRoom,
  catalogueLabel,
  genericFurniture,
  type LockChange,
  type PlanCommand,
  removeLockQuestion,
  type VastuRequirements,
  vastuRoomLine,
  type PlacementConfig,
} from '@tatva/design';
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ChangePreview, keptThing } from './ChangePreview';
import type { Units } from './format';
import { FurniturePicker } from './FurniturePicker';
import { useFurnitureOn, useFurniturePlacement } from './furniture-flag';
import { useCatalogueFinishes } from './real-products';
import { HONESTY_LABELS } from './honesty';
import {
  type ActionBuild,
  type ActionStep,
  actionsFor,
  readTypedSize,
  SELECTED_COPY,
  type SelectedThing,
  SIZE_TEXT_MAX,
  thingHeading,
} from './selected-actions';
import styles from './studio.module.css';

/** The card's own words (copy deck keys); the action labels are in `SELECTED_COPY`. */
export const CARD_COPY = {
  'selected.aria': '{room} actions',
  'selected.announce': '{room} selected. {n} actions.',
  'selected.working': 'Working out {change}',
  'selected.working_this': 'this change',
  'selected.error': 'Tatva could not work that out. Your plan has not changed.',
  'selected.size_error': 'Please type a size with a unit, such as 2 ft or 600 mm.',
  'selected.size_go': 'Show the change',
  'selected.units_note': 'Sizes in feet and inches',
  'selected.you_chose': 'You chose: {change}',
  'selected.applied': 'Done. Undo takes it back.',
  'selected.cancelled': 'Cancelled. Your plan has not changed.',
  'common.close': 'Close',
  'common.cancel': 'Cancel',
  'common.retry': 'Try again',
  'preview.title': 'Here is the change',
  'preview.what_changes': 'What changes',
  'preview.summary': '{room}: {before} to {after}',
  'preview.checks': 'Checks',
  'preview.no_new': 'No new issues.',
  'preview.new_issue': 'New: {issue}',
  'preview.cleared': 'Clears: {issue}',
  'preview.blocked': 'Cannot apply this change',
  'preview.apply': 'Apply',
  'preview.confirm_length': 'Yes, change the length I gave',
} as const;

const K = CARD_COPY;
const fill = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? `{${k}}`));

type View =
  | { s: 'idle' }
  | { s: 'furniture' }
  | { s: 'choose'; path: ActionStep[]; typing: boolean; text: string; error: string | null }
  | { s: 'checking' }
  | {
      s: 'preview';
      /** Null for a change to locks only ("Stop keeping the Pooja room?"). */
      proposal: PlanAssistantProposal | null;
      summary: string;
      commands: PlanCommand[];
      lockChanges: LockChange[];
      /** BF-073: what was checked, so "Yes, change the length I gave" can check it again. */
      build: ActionBuild | null;
      confirmed: boolean;
      /** BF-073: the lock that holds the change, for "Stop keeping ...". */
      lock: Lock | null;
    }
  | { s: 'error'; detail: string | null }
  | { s: 'explain'; lines: string[] };

export type CardPlacement = 'float' | 'sheet';

/**
 * A change checked the way a typed request is: a BF-071 tool through `checkToolStep` (references,
 * quotes, locks, geometry, hard checks, measured lengths), or door and window commands through
 * `buildProposal` with the same lock, hard-check and measured-length options. Returns the preview
 * to show (Apply off when blocked) or the reason it could not be made.
 */
export function checkAction(
  build: ActionBuild,
  doc: PlanScene,
  opts: {
    roomIds: string[];
    levelId: string | null;
    locks: readonly Lock[];
    units: Units;
    /** BF-073: the person confirmed moving a length they gave. */
    confirm_measured?: boolean;
    /** IE-M1c/d/e: the placement rules the server switched on. */
    placement?: PlacementConfig;
  },
):
  | { ok: true; proposal: PlanAssistantProposal; commands: PlanCommand[] }
  | { ok: false; detail: string } {
  if (build.kind === 'refused') return { ok: false, detail: build.reason };
  if (build.kind === 'tool') {
    let blocked: PlanAssistantProposal | null = null;
    let detail: string | null = null;
    for (const call of build.calls) {
      const r = checkToolStep(call, doc, build.said, {
        selection: opts.roomIds,
        level_id: opts.levelId,
        locks: opts.locks,
        units: opts.units,
        confirm_measured: opts.confirm_measured ?? false,
        ...(opts.placement ? { placement: opts.placement } : {}),
      });
      if (r.ok && r.proposal) return { ok: true, proposal: r.proposal, commands: r.commands };
      if (!r.ok && r.proposal && !blocked)
        blocked = { ...r.proposal, apply_blocked: r.proposal.apply_blocked ?? r.detail };
      if (!r.ok && detail === null) detail = r.detail;
    }
    if (blocked) return { ok: true, proposal: blocked, commands: [] };
    return { ok: false, detail: detail ?? K['selected.error'] };
  }
  const built = buildProposal(doc, build.commands, build.summary, undefined, {
    locks: opts.locks,
    units: opts.units,
    block_hard: true,
    check_measured: true,
    confirm_measured: opts.confirm_measured ?? false,
  });
  if (!built.ok) return { ok: false, detail: built.error };
  if (build.measured && !opts.confirm_measured && !built.proposal.apply_blocked)
    return {
      ok: true,
      commands: [],
      proposal: {
        ...built.proposal,
        apply_blocked: SELECTED_COPY['preview.blocked_measured'],
        blocked_reason: 'measured_length',
      },
    };
  return {
    ok: true,
    proposal: built.proposal,
    commands: built.proposal.apply_blocked ? [] : [...build.commands],
  };
}

/**
 * BF-061 (D-BF-0610, REVIEW): the selected-thing card in the simple workspace. It shows the one
 * selected room, door or window with plain actions (`actionsFor`). Every change goes one way: the
 * person's choice is added to the conversation ("You chose: ..."), checked like a typed request,
 * and shown as a preview with Apply and Cancel. Nothing changes until Apply, which runs the
 * commands through the editor's history as one step. "Explain this room" answers from Tatva's
 * rule table (`explainRoom`). At 768 px and wider the card floats beside the selected thing
 * (`placement="float"`); under 768 px BF-062's sheet holds it (`placement="sheet"`).
 */
export function SelectedThingCard({
  doc,
  plan,
  item,
  units,
  unitsKnown,
  levelId,
  locks,
  placement,
  onApply,
  onTurn,
  onClose,
  announce,
  vastu = null,
}: {
  /** The whole plan: changes are checked on it, as they are saved. */
  doc: PlanScene;
  /** The active floor, as the canvas draws it. */
  plan: PlanScene;
  item: SelectedThing;
  units: Units;
  /** False when the person never said their units (the card then says it uses feet). */
  unitsKnown: boolean;
  levelId: string | null;
  /** The locks in force now (read when an action runs). */
  locks: () => readonly Lock[];
  placement: CardPlacement;
  /**
   * Apply: the commands and lock changes as one step of the design history, with the summary for
   * the undo toast (BF-073). False when the editor refused it.
   */
  onApply: (step: DesignStep, summary: string) => boolean;
  /** Adds a turn to the conversation. */
  onTurn: (from: 'person' | 'tatva', text: string) => void;
  /** Escape or Close: the card closes and the selection clears. */
  onClose: () => void;
  /** The polite live region. */
  announce?: (text: string) => void;
  /** BF-194: with Vastu on, "Explain this room" adds the room's Vastu line. */
  vastu?: VastuRequirements | null;
}) {
  const id = useId();
  const cardRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ s: 'idle' });
  const focusBody = useRef(false);
  const seq = useRef(0);
  const heading = thingHeading(plan, item, units);
  // BF-090 (D-BF-0906): "Add furniture" shows only while PLAN_STUDIO_FURNITURE is on.
  const furnitureOn = useFurnitureOn();
  const placementRules = useFurniturePlacement();
  // Scenario 2 W0.06: finish swatches come from the catalogue finishes (code list as fallback).
  const finishes = useCatalogueFinishes();
  const actions = actionsFor(plan, item, units, { furniture: furnitureOn, finishes });
  const name = heading?.name ?? '';

  // Selection changes are said once (focus stays on the plan; Tab reaches the card next).
  const said = useRef(false);
  useEffect(() => {
    if (said.current || !name) return;
    said.current = true;
    announce?.(fill(K['selected.announce'], { room: name, n: actions.length }));
  }, [announce, name, actions.length]);

  // After a step inside the card, focus moves to its first control (never on selection).
  useEffect(() => {
    if (!focusBody.current) return;
    focusBody.current = false;
    bodyRef.current?.querySelector<HTMLElement>('button, input')?.focus();
  }, [view]);

  useEffect(
    () => () => {
      seq.current += 1;
    },
    [],
  );

  usePlacement(cardRef, placement, item);

  if (!heading) return null;

  const go = (next: View) => {
    focusBody.current = true;
    setView(next);
  };

  const check = (build: ActionBuild, confirm: boolean) => {
    const roomIds = item.kind === 'room' ? [item.id] : [];
    const all = locks();
    const out = checkAction(build, doc, {
      roomIds,
      levelId,
      locks: all,
      units,
      confirm_measured: confirm,
      placement: placementRules,
    });
    if (!out.ok || out.proposal.blocked_reason !== 'lock') return { out, lock: null };
    // The lock that holds it: the one whose removal lets the change past the lock step.
    const lock =
      all.find((l) => {
        try {
          const r = checkAction(build, doc, {
            roomIds,
            levelId,
            locks: all.filter((x) => x.id !== l.id),
            units,
            confirm_measured: confirm,
            placement: placementRules,
          });
          return !r.ok || r.proposal.blocked_reason !== 'lock';
        } catch {
          return false;
        }
      }) ?? null;
    return { out, lock };
  };

  const previewOf = (
    out: { ok: true; proposal: PlanAssistantProposal; commands: PlanCommand[] },
    build: ActionBuild,
    confirmed: boolean,
    lock: Lock | null,
  ): View => ({
    s: 'preview',
    proposal: out.proposal,
    summary: out.proposal.summary,
    commands: out.commands,
    lockChanges: [],
    build,
    confirmed,
    lock,
  });

  const run = (build: ActionBuild) => {
    onTurn('person', fill(K['selected.you_chose'], { change: build.words }));
    go({ s: 'checking' });
    const mine = ++seq.current;
    // The checks run after the "Working out" line has been drawn.
    setTimeout(() => {
      if (seq.current !== mine) return;
      let out: ReturnType<typeof checkAction>;
      let lock: Lock | null = null;
      try {
        ({ out, lock } = check(build, false));
      } catch {
        out = { ok: false, detail: K['selected.error'] };
      }
      if (!out.ok) {
        onTurn('tatva', out.detail);
        announce?.(out.detail);
        go({ s: 'error', detail: out.detail === K['selected.error'] ? null : out.detail });
        return;
      }
      const reply = out.proposal.apply_blocked
        ? `${out.proposal.summary} ${K['preview.blocked']}: ${out.proposal.apply_blocked}`
        : out.proposal.summary;
      onTurn('tatva', reply);
      announce?.(reply);
      go(previewOf(out, build, false, lock));
    }, 0);
  };

  /** BF-073 item 4: "Yes, change the length I gave" checks the same change with it allowed. */
  const confirmMeasured = (yes: boolean) => {
    if (view.s !== 'preview' || !view.build) return;
    try {
      const { out, lock } = check(view.build, yes);
      if (!out.ok) {
        go({ s: 'error', detail: out.detail });
        return;
      }
      setView(previewOf(out, view.build, yes, lock));
    } catch {
      go({ s: 'error', detail: null });
    }
  };

  /** BF-073 item 3: "Stop keeping the Pooja room" opens the `remove_lock` change. */
  const stopKeeping = (lock: Lock) =>
    go({
      s: 'preview',
      proposal: null,
      summary: removeLockQuestion(lock, doc),
      commands: [],
      lockChanges: [{ op: 'remove', lock_id: lock.id }],
      build: null,
      confirmed: false,
      lock: null,
    });

  const pick = (step: ActionStep) => {
    if (step.id === 'room.furniture' && item.kind === 'room') return go({ s: 'furniture' });
    if (step.explain && item.kind === 'room') {
      const e = explainRoom(doc, item.id, units);
      let line: string | null = null;
      try {
        line = vastu ? vastuRoomLine(doc, item.id, vastu) : null;
      } catch {
        line = null; // the room's other lines still show
      }
      go(
        e
          ? { s: 'explain', lines: line ? [...e.lines, line] : e.lines }
          : { s: 'error', detail: null },
      );
      return;
    }
    if (step.build) return run(step.build());
    if (step.choices || step.typed) {
      const path = view.s === 'choose' ? [...view.path, step] : [step];
      go({ s: 'choose', path, typing: false, text: '', error: null });
    }
  };

  const cancel = () => go({ s: 'idle' });

  /** Closes the card and puts focus back on the plan drawing (the card is about to go). */
  const close = () => {
    const plan = cardRef.current
      ?.closest('[data-testid="simple-workspace"]')
      ?.querySelector<SVGElement>('main svg[tabindex]');
    seq.current += 1;
    onClose();
    plan?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  const apply = () => {
    if (view.s !== 'preview' || view.proposal?.apply_blocked) return;
    if (!view.commands.length && !view.lockChanges.length) return;
    // D-BF-0732: a confirmed measured length is recorded in the conversation.
    if (view.confirmed) onTurn('person', CARD_COPY['preview.confirm_length']);
    if (!onApply({ commands: view.commands, lock_changes: view.lockChanges }, view.summary)) {
      go({ s: 'error', detail: null });
      return;
    }
    onTurn('tatva', K['selected.applied']);
    go({ s: 'idle' });
  };

  const body = (() => {
    switch (view.s) {
      case 'idle':
        if (!actions.length)
          return item.kind === 'opening' || item.kind === 'room' ? (
            <p className={styles.muted}>{K['selected.error']}</p>
          ) : null;
        return (
          <ul className={styles.selActions}>
            {actions.map((a) => (
              <li key={a.id}>
                <button type="button" className={styles.selAction} onClick={() => pick(a)}>
                  {a.label}
                </button>
              </li>
            ))}
          </ul>
        );
      case 'choose': {
        const step = view.path[view.path.length - 1]!;
        const groupId = `${id}-choose`;
        return (
          <>
            {step.note ? <p className={styles.muted}>{step.note}</p> : null}
            <div className={styles.selChips} role="group" aria-labelledby={groupId}>
              <p id={groupId} className={styles.selGroupLabel}>
                {view.path.map((p) => p.label).join(': ')}
              </p>
              {step.choices?.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={styles.selChip}
                  aria-pressed={c.current ? true : undefined}
                  onClick={() => pick(c)}
                >
                  {c.swatch ? (
                    <svg className={styles.selSwatch} viewBox="0 0 16 16" aria-hidden="true">
                      <rect width="16" height="16" rx="3" fill={c.swatch} />
                    </svg>
                  ) : null}
                  {c.label}
                </button>
              ))}
              {step.typed && !view.typing ? (
                <button
                  type="button"
                  className={styles.selChip}
                  onClick={() => go({ ...view, typing: true })}
                >
                  {SELECTED_COPY['selected.size_type']}
                </button>
              ) : null}
            </div>
            {step.typed && view.typing ? (
              <form
                className={styles.selTyped}
                onSubmit={(e) => {
                  e.preventDefault();
                  const stated = readTypedSize(view.text);
                  if (!stated) {
                    setView({ ...view, error: K['selected.size_error'] });
                    return;
                  }
                  run(step.typed!(stated));
                }}
              >
                <label htmlFor={`${id}-size`} className={styles.selGroupLabel}>
                  {SELECTED_COPY['selected.size_type']}
                </label>
                <input
                  id={`${id}-size`}
                  className={styles.input}
                  value={view.text}
                  maxLength={SIZE_TEXT_MAX}
                  autoComplete="off"
                  aria-invalid={view.error ? true : undefined}
                  aria-describedby={view.error ? `${id}-size-error` : undefined}
                  onChange={(e) =>
                    setView({ ...view, text: e.target.value.slice(0, SIZE_TEXT_MAX), error: null })
                  }
                />
                {view.error ? (
                  <p id={`${id}-size-error`} className={styles.error} role="alert">
                    {view.error}
                  </p>
                ) : null}
                <button type="submit" className={styles.selAction}>
                  {K['selected.size_go']}
                </button>
              </form>
            ) : null}
            <button type="button" className={styles.selAction} onClick={cancel}>
              {K['common.cancel']}
            </button>
          </>
        );
      }
      case 'furniture':
        // BF-090: the picker asks the engine for a free place first; a placed piece goes through
        // `onApply`, the card's one-undo-step path, with the piece's name for the undo toast.
        return item.kind === 'room' ? (
          <FurniturePicker
            plan={doc}
            roomId={item.id}
            units={units}
            run={(c) => {
              const commands = Array.isArray(c) ? c : [c];
              const first = commands[0];
              const label =
                first?.type === 'add_furniture'
                  ? first.key
                    ? genericFurniture(first.key)?.label
                    : first.catalogue
                      ? catalogueLabel(first.catalogue)
                      : first.own?.label
                  : undefined;
              onApply(
                { commands, lock_changes: [] },
                label
                  ? `${SELECTED_COPY['action.room.furniture']}: ${label}`
                  : SELECTED_COPY['action.room.furniture'],
              );
            }}
            placement={placement === 'sheet' ? 'sheet' : 'beside'}
            onClose={cancel}
          />
        ) : null;
      case 'checking':
        return (
          <p className={styles.muted} role="status">
            {fill(K['selected.working'], { change: K['selected.working_this'] })}
          </p>
        );
      case 'preview':
        return (
          <ChangePreview
            proposal={view.proposal}
            summary={view.summary}
            units={units}
            canApply={
              !view.proposal?.apply_blocked &&
              (view.commands.length > 0 || view.lockChanges.length > 0)
            }
            onApply={apply}
            onCancel={() => {
              onTurn('tatva', K['selected.cancelled']);
              cancel();
            }}
            stopKeeping={
              view.lock
                ? {
                    thing: keptThing(describeLock(view.lock, doc)),
                    onSelect: () => stopKeeping(view.lock!),
                  }
                : null
            }
            onAskDifferent={cancel}
            measured={
              view.proposal?.blocked_reason === 'measured_length' || view.confirmed
                ? { confirmed: view.confirmed, onChange: confirmMeasured }
                : null
            }
            testId="selected-preview"
          />
        );
      case 'error':
        return (
          <>
            <p className={styles.error} role="alert">
              {K['selected.error']}
            </p>
            {view.detail ? <p className={styles.muted}>{view.detail}</p> : null}
            <button type="button" className={styles.selAction} onClick={cancel}>
              {K['common.retry']}
            </button>
          </>
        );
      case 'explain':
        return (
          <>
            {view.lines.map((l, i) => (
              <p key={i} className={styles.selExplain}>
                {l}
              </p>
            ))}
            <p className={styles.caption}>{HONESTY_LABELS.ruleTable}</p>
            <button type="button" className={styles.selAction} onClick={cancel}>
              {K['common.close']}
            </button>
          </>
        );
    }
  })();

  return (
    <section
      ref={cardRef}
      role="region"
      aria-label={fill(K['selected.aria'], { room: name })}
      className={`${styles.selCard} ${placement === 'float' ? styles.selCardFloat : styles.selCardSheet}`}
      data-testid="selected-thing-card"
      data-placement={placement}
      data-state={view.s}
      onKeyDown={onKeyDown}
    >
      <div className={styles.selHead}>
        <div>
          <h2 className={styles.selTitle}>{name}</h2>
          {heading.detail ? <p className={styles.muted}>{heading.detail}</p> : null}
        </div>
        <button type="button" className={styles.selAction} onClick={close}>
          {K['common.close']}
        </button>
      </div>
      <div ref={bodyRef} className={styles.selBody}>
        {body}
      </div>
      {unitsKnown ? null : <p className={styles.caption}>{K['selected.units_note']}</p>}
    </section>
  );
}

/**
 * Float placement (section 7 item 11): beside the selected thing on the side with more room, never
 * over it; the plan's top-right corner when neither side has room. The position is set as CSS
 * variables on the card (no inline style attribute), measured again when the plan is panned or
 * zoomed (the drawing's `viewBox` changes) or resized.
 */
function usePlacement(
  cardRef: RefObject<HTMLElement | null>,
  placement: CardPlacement,
  item: SelectedThing,
) {
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (placement !== 'float' || !card) return;
    const region = card.parentElement;
    if (!region) return;
    const GAP = 12;
    const find = () =>
      region.querySelector(
        `[data-kind="${item.kind}"][data-id="${item.id.replace(/["\\]/g, '\\$&')}"]`,
      );
    const place = () => {
      const target = find();
      const p = region.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      const t = target?.getBoundingClientRect();
      card.dataset.side = 'corner';
      card.style.removeProperty('--sel-x');
      card.style.removeProperty('--sel-y');
      if (!t || !c.width || !p.width || (!t.width && !t.height)) return;
      const right = p.right - t.right;
      const left = t.left - p.left;
      const side = right >= left ? 'right' : 'left';
      const room = Math.max(right, left);
      if (room < c.width + 2 * GAP) return;
      const x = side === 'right' ? t.right - p.left + GAP : t.left - p.left - GAP - c.width;
      const top = t.top - p.top + t.height / 2 - c.height / 2;
      // Below the checks pill at the plan's top-left, so the card never covers it.
      const pill = region.querySelector('[data-testid="checks-pill"]')?.getBoundingClientRect();
      const minY = pill && x < pill.right - p.left ? pill.bottom - p.top + GAP : GAP;
      const y = Math.min(Math.max(minY, top), Math.max(minY, p.height - c.height - GAP));
      card.dataset.side = side;
      card.style.setProperty('--sel-x', `${Math.round(x)}px`);
      card.style.setProperty('--sel-y', `${Math.round(y)}px`);
    };
    place();
    const svg = find()?.closest('svg');
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(place) : null;
    if (svg && mo) mo.observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    ro?.observe(region);
    ro?.observe(card);
    return () => {
      mo?.disconnect();
      ro?.disconnect();
    };
  }, [cardRef, placement, item.kind, item.id]);
}
