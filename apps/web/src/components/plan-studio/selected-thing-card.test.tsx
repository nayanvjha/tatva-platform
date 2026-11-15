// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { analysePlan, type PlanHistory, runPlan, startPlanHistory } from '@tatva/design';
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type EditorDriver, flushFrames, installDom, mountEditor } from './canvas/test-harness';
import { assertNoAiWord } from './honesty';
import { FurnitureFlag } from './furniture-flag';
import { CARD_COPY, SelectedThingCard } from './SelectedThingCard';
import type { SelectedThing } from './selected-actions';
import { cardPlan } from './selected-test-fixtures';
import { openFreshStore } from './store-test-utils';

/**
 * BF-061: the selected-thing card. The card alone, with a host that holds the plan history the
 * way the editor does (Apply is one `runPlan` step), and the real `Editor` in Simple mode for
 * when the card shows and how Escape closes it.
 */

const tick = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

const nameOf = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;
const press = (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`No button "${name}" in: ${document.body.textContent}`);
  act(() => b.click());
};
const card = () => document.querySelector<HTMLElement>('[data-testid="selected-thing-card"]');

let root: Root | null = null;
let host: HTMLElement;
const state: { history: PlanHistory | null } = { history: null };
const turns: { from: string; text: string }[] = [];
let closed = 0;
const summaries: string[] = [];

function Host({ start, item }: { start: PlanScene; item: (p: PlanScene) => SelectedThing }) {
  const [h, setH] = useState(() => startPlanHistory(start));
  useEffect(() => {
    state.history = h;
  }, [h]);
  return (
    <SelectedThingCard
      doc={h.present}
      plan={h.present}
      item={item(h.present)}
      units="imperial"
      unitsKnown
      levelId={null}
      locks={() => []}
      placement="float"
      onApply={(step, summary) => {
        summaries.push(summary);
        setH((x) => runPlan(x, step.commands));
        return true;
      }}
      onTurn={(from, text) => turns.push({ from, text })}
      onClose={() => (closed += 1)}
    />
  );
}

const bedroom = (p: PlanScene): SelectedThing => ({
  kind: 'room',
  id: p.rooms.find((r) => r.name === 'Bedroom 2')!.id,
});
const door = (p: PlanScene): SelectedThing => ({
  kind: 'opening',
  id: p.openings.find((o) => o.kind === 'door')!.id,
});

function mount(
  start: PlanScene,
  item: (p: PlanScene) => SelectedThing = bedroom,
  furniture = false,
) {
  host = document.createElement('div');
  const main = document.createElement('main');
  host.appendChild(main);
  document.body.appendChild(host);
  root = createRoot(main);
  act(() =>
    root!.render(
      <FurnitureFlag.Provider value={furniture}>
        <Host start={start} item={item} />
      </FurnitureFlag.Provider>,
    ),
  );
}

beforeEach(() => {
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  turns.length = 0;
  summaries.length = 0;
  closed = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('SelectedThingCard (BF-061)', () => {
  it('is a region named after the thing, with its name and size and every action as a button', () => {
    mount(cardPlan());
    const c = card()!;
    expect(c.getAttribute('role')).toBe('region');
    expect(c.getAttribute('aria-label')).toBe('Bedroom 2 actions');
    expect(c.querySelector('h2')!.textContent).toBe('Bedroom 2');
    expect(c.textContent).toContain('11 ft 10 in x 11 ft 10 in');
    for (const label of [
      'Make bigger',
      'Make smaller',
      'Change shape',
      "Change this room's finish",
      'Explain this room',
    ])
      expect(button(label, c)).not.toBeNull();
    expect(button('Add furniture', c)).toBeNull();
  });

  it('Make bigger, 1 ft, preview, Apply: one history step, and the conversation hears it', async () => {
    mount(cardPlan());
    const before = state.history!.past.length;
    const w0 = analysePlan(state.history!.present).rooms.find((r) => r.room.name === 'Bedroom 2')!;
    press('Make bigger');
    expect(card()!.querySelector('[role="group"]')!.textContent).toContain('Make bigger');
    expect(button('Cancel')).not.toBeNull();
    press('1 ft');
    expect(card()!.dataset.state).toBe('checking');
    expect(card()!.textContent).toContain('Working out this change');
    await tick();
    expect(card()!.dataset.state).toBe('preview');
    expect(card()!.textContent).toContain('Here is the change');
    // Nothing changes before Apply.
    expect(state.history!.past.length).toBe(before);
    expect(turns[0]).toEqual({ from: 'person', text: 'You chose: make Bedroom 2 bigger by 1 ft' });
    expect(turns[1]!.from).toBe('tatva');
    const apply = button('Apply')!;
    expect(apply.disabled).toBe(false);
    act(() => apply.click());
    expect(state.history!.past.length).toBe(before + 1);
    const w1 = analysePlan(state.history!.present).rooms.find((r) => r.room.name === 'Bedroom 2')!;
    expect(w1.area_mm2).toBeGreaterThan(w0.area_mm2);
    expect(turns.at(-1)).toEqual({ from: 'tatva', text: CARD_COPY['selected.applied'] });
    expect(card()!.dataset.state).toBe('idle');
  });

  it('Cancel on the preview leaves the history unchanged', async () => {
    mount(cardPlan());
    const before = state.history!.past.length;
    const plan = state.history!.present;
    press('Make smaller');
    press('1 ft');
    await tick();
    expect(card()!.dataset.state).toBe('preview');
    press('Cancel');
    expect(state.history!.past.length).toBe(before);
    expect(state.history!.present).toBe(plan);
    expect(turns.at(-1)).toEqual({ from: 'tatva', text: CARD_COPY['selected.cancelled'] });
    // Cancel on a choice step goes back too.
    press('Change shape');
    expect(card()!.textContent).toContain('Rooms stay rectangular for now.');
    press('Cancel');
    expect(card()!.dataset.state).toBe('idle');
    expect(state.history!.past.length).toBe(before);
  });

  it('a blocked proposal shows the reason and keeps Apply disabled', async () => {
    // Every wall is a length the person gave: BF-071 holds the change for confirmation.
    mount(cardPlan('user'));
    const before = state.history!.past.length;
    press('Make bigger');
    press('2 ft');
    await tick();
    const blocked = card()!.querySelector('[data-testid="preview-blocked"]')!;
    expect(blocked.textContent).toContain('Cannot apply this change');
    expect(blocked.textContent).toMatch(/wall length you gave/);
    const apply = button('Apply')!;
    expect(apply.disabled).toBe(true);
    expect(apply.getAttribute('aria-describedby')).toBe(blocked.id);
    act(() => apply.click());
    expect(state.history!.past.length).toBe(before);
  });

  it('BF-073: "Yes, change the length I gave" checks again, enables Apply and is recorded', async () => {
    mount(cardPlan('user'));
    const before = state.history!.past.length;
    press('Make bigger');
    press('2 ft');
    await tick();
    expect(button('Apply')!.disabled).toBe(true);
    const box = card()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(box.closest('label')!.textContent).toBe('Yes, change the length I gave');
    act(() => box.click());
    expect(card()!.querySelector('[data-testid="preview-blocked"]')).toBeNull();
    const apply = button('Apply')!;
    expect(apply.disabled).toBe(false);
    act(() => apply.click());
    expect(state.history!.past.length).toBe(before + 1);
    expect(turns).toContainEqual({ from: 'person', text: 'Yes, change the length I gave' });
  });

  it('"Type a size" takes a size with a unit and explains the error otherwise', async () => {
    mount(cardPlan());
    press('Make bigger');
    press('Type a size');
    const input = card()!.querySelector<HTMLInputElement>('input')!;
    expect(input.maxLength).toBe(40);
    const type = (v: string) =>
      act(() => {
        Reflect.set(HTMLInputElement.prototype, 'value', v, input);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    type('2');
    press('Show the change');
    expect(card()!.textContent).toContain(
      'Please type a size with a unit, such as 2 ft or 600 mm.',
    );
    type('1 ft 6 in');
    press('Show the change');
    await tick();
    expect(card()!.dataset.state).toBe('preview');
    expect(turns[0]!.text).toBe('You chose: make Bedroom 2 bigger by 1 ft 6 in');
  });

  it('a door flips its direction through the same preview, as one step', async () => {
    mount(cardPlan(), door);
    expect(card()!.querySelector('h2')!.textContent).toBe('Door');
    const before = state.history!.past.length;
    const side0 = state.history!.present.openings.find((o) => o.kind === 'door')!.side;
    press('Change direction');
    await tick();
    expect(card()!.dataset.state).toBe('preview');
    press('Apply');
    expect(state.history!.past.length).toBe(before + 1);
    expect(state.history!.present.openings.find((o) => o.kind === 'door')!.side).toBe(-side0);
  });

  it('"Explain this room" answers from the rule table and changes nothing', () => {
    mount(cardPlan());
    const before = state.history!.past.length;
    press('Explain this room');
    const text = card()!.textContent;
    expect(text).toContain('Bedroom 2 measures 11 ft 10 in x 11 ft 10 in.');
    expect(text).toContain("From Tatva's rule table");
    expect(state.history!.past.length).toBe(before);
    expect(turns).toEqual([]);
  });

  it('Escape inside the card closes it', () => {
    mount(cardPlan());
    press('Make bigger');
    act(() => {
      button('1 ft')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(closed).toBe(1);
  });

  it('the word "AI" appears nowhere in the card, in any state', async () => {
    mount(cardPlan());
    const texts: string[] = [card()!.textContent];
    for (const [action, choice] of [
      ['Make bigger', '1 ft'],
      ['Change shape', 'Wider'],
      ["Change this room's finish", null],
    ] as const) {
      press(action);
      texts.push(card()!.textContent);
      if (choice) {
        press(choice);
        await tick();
        texts.push(card()!.textContent);
      }
      press('Cancel');
    }
    press('Explain this room');
    texts.push(card()!.textContent);
    for (const t of [...texts, ...turns.map((x) => x.text)]) {
      expect(t).not.toMatch(/\bAI\b/);
      assertNoAiWord(t);
    }
  });
});

describe('"Add furniture" on the card (BF-090 with BF-061, D-BF-0906)', () => {
  it('is absent while PLAN_STUDIO_FURNITURE is off', () => {
    mount(cardPlan(), bedroom, false);
    expect(button('Add furniture', card()!)).toBeNull();
  });

  it('opens the picker for the room and places a piece as one history step', () => {
    mount(cardPlan(), bedroom, true);
    const before = state.history!.past.length;
    press('Add furniture');
    expect(card()!.textContent).toContain('Add furniture to Bedroom 2');
    const piece = card()!.querySelector<HTMLButtonElement>('[data-testid^="furniture-item-"]')!;
    act(() => piece.click());
    expect(state.history!.past.length).toBe(before + 1);
    expect(state.history!.present.furniture.length).toBe(1);
    expect(summaries[0]).toMatch(/^Add furniture: /);
  });
});

describe('the card in the simple workspace (BF-061)', () => {
  let d: EditorDriver | null = null;
  beforeEach(async () => {
    installDom();
    await openFreshStore();
    const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
    proto.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    proto.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    // A laptop: every min-width query matches, so the card floats beside the plan.
    window.matchMedia = (q: string) => ({
      matches: q.includes('min-width'),
      media: q,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    });
  });
  afterEach(() => {
    d?.unmount();
    d = null;
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it(
    'shows for exactly one selected thing, says so, and Escape clears it',
    { timeout: 30_000 },
    async () => {
      d = mountEditor('card1', cardPlan(), undefined, { simple: true });
      flushFrames();
      expect(card()).toBeNull();
      const rooms = [...d.host.querySelectorAll('polygon[data-kind="room"]')];
      expect(rooms.length).toBe(2);
      d.click(5_800, 1_800, rooms[1]);
      const c = card();
      expect(c).not.toBeNull();
      expect(c!.dataset.placement).toBe('float');
      // Focus stays on the plan; the card is the next stop after it.
      expect(c!.contains(document.activeElement)).toBe(false);
      // The polite live region says it once the announcer's quiet moment has passed.
      await act(async () => {
        await new Promise((r) => setTimeout(r, 300));
      });
      expect(document.body.textContent).toContain('Bedroom 2 selected. 5 actions.');
      // Units were never given: the card says it uses feet and inches.
      expect(c!.textContent).toContain('Sizes in feet and inches');
      // Two things selected: no card.
      d.pointer('pointerdown', 2_000, 1_800, rooms[0], { shiftKey: true });
      d.pointer('pointerup', 2_000, 1_800, rooms[0], { shiftKey: true });
      expect(card()).toBeNull();
      // One again, then Escape closes the card and clears the selection.
      d.click(5_800, 1_800, d.host.querySelectorAll('polygon[data-kind="room"]')[1]);
      expect(card()).not.toBeNull();
      d.key('Escape');
      expect(card()).toBeNull();
    },
  );
});
