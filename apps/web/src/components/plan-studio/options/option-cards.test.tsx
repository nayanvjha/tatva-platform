// @vitest-environment jsdom
import { MF_RECTANGLE_NOTE_START, optionStrengths } from '@tatva/design';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { ConversationScreen } from '../conversation/ConversationScreen';
import {
  type ConversationDraft,
  newDraft,
  readDraft,
  writeDraft,
} from '../conversation/draft-store';
import { HONESTY_LABELS } from '../honesty';
import { OPTIONS_COPY as C } from './copy';
import { OptionCards } from './OptionCards';
import { requirementsHash, type StoredOption } from './options-state';
import { button, click, flush, plotted, polyfillDialog, stateFor, textOf } from './test-helpers';

/**
 * BF-050: the option cards. Three, two and one option; each card's words; "Choose" saves the
 * chosen option once (one step) and keeps the others with the draft.
 */

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const req = plotted(30, 40, 3);
const state = stateFor(req);
const three = state.list!;

function cards(options: StoredOption[], onChoose = vi.fn()) {
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(OptionCards, { options, units: 'imperial', requirements: req, onChoose }),
    ),
  );
  return onChoose;
}

describe('OptionCards', () => {
  it('BF-051: the current design comes first, marked, with what changed on each new card', () => {
    const onKeep = vi.fn();
    const onChoose = vi.fn();
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(OptionCards, {
          options: three.slice(1),
          units: 'imperial',
          requirements: req,
          onChoose,
          current: three[0]!,
          changes: { B: ['Living room about 40 sq ft bigger than your current design'], C: [] },
          onKeepCurrent: onKeep,
        }),
      ),
    );
    const items = [...host.querySelectorAll(`ul[aria-label="${C['options.list_aria']}"] > li`)];
    expect(items).toHaveLength(3);
    const first = items[0]!.querySelector('article')!;
    expect(first.hasAttribute('data-current')).toBe(true);
    expect(textOf(first.querySelector('h3')!)).toBe('Your current design');
    expect(textOf(host.querySelector('h2')!)).toBe(
      'Here are 2 new designs. Your current design is first, so you can compare.',
    );
    expect(textOf(host)).toContain('2 new designs and your current design');
    expect(textOf(items[1]!)).toContain('What changed');
    expect(textOf(items[1]!)).toContain(
      'Living room about 40 sq ft bigger than your current design',
    );
    // Focus moves to the first new card, not the current one.
    expect(document.activeElement).toBe(items[1]!.querySelector('article'));
    act(() => button(first, 'Keep my current design').click());
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(onChoose).not.toHaveBeenCalled();
    act(() => button(items[1]!, 'Choose new design B').click());
    expect(onChoose).toHaveBeenCalledWith(three[1]);
  });

  it('three options: a list of three cards with headings, strengths and facts', () => {
    expect(three).toHaveLength(3);
    cards(three);
    const list = host.querySelector(`ul[aria-label="${C['options.list_aria']}"]`)!;
    const items = list.querySelectorAll(':scope > li');
    expect(items).toHaveLength(3);
    expect(textOf(host.querySelector('h2')!)).toBe('Here are 3 designs for your home');
    const strengths = optionStrengths(three, 'imperial');
    items.forEach((li, i) => {
      const card = li.querySelector('article')!;
      expect(textOf(card.querySelector('h3')!)).toBe(`Design ${three[i]!.key}`);
      // The strength line is part of the accessible name.
      const ids = card.getAttribute('aria-labelledby')!.split(' ');
      expect(ids.map((id) => textOf(document.getElementById(id)!))).toEqual([
        `Design ${three[i]!.key}`,
        strengths[i]!.text,
      ]);
      expect(textOf(card)).toContain('3 bedrooms');
      expect(textOf(card)).toMatch(/Built-up area about [\d,]+ sq ft \(\d+ m²\)/);
      expect(textOf(card)).toMatch(/Looks good|needs? attention/);
      expect(textOf(card)).not.toMatch(/score|variant|PL-|v2|engine/i);
      expect(button(card, `Choose design ${three[i]!.key}`)).toBeTruthy();
    });
    expect(button(host, C['options.compare'])).toBeTruthy();
    expect(textOf(host)).toContain(`${HONESTY_LABELS.layout}. ${C['options.honest']}`);
    expect(textOf(host)).toContain('1 of 3');
  });

  it('focus moves to the first card when the options arrive', () => {
    cards(three);
    expect(document.activeElement).toBe(host.querySelector('article'));
  });

  it('two options: said plainly, compare still offered', () => {
    cards(three.slice(0, 2));
    expect(textOf(host.querySelector('h2')!)).toBe('Tatva found 2 designs that fit your plot');
    expect(textOf(host)).toContain(C['options.fewer_why']);
    expect(host.querySelectorAll('article')).toHaveLength(2);
    expect(button(host, C['options.compare'])).toBeTruthy();
  });

  it('one option: no compare, its title as the strength', () => {
    cards(three.slice(0, 1));
    expect(textOf(host.querySelector('h2')!)).toBe('Tatva found 1 design that fits your plot');
    expect(() => button(host, C['options.compare'])).toThrow();
    expect(textOf(host.querySelector('article p')!)).toBe(three[0]!.title);
  });

  it('"See it larger" opens the drawing with its facts', async () => {
    cards(three);
    await click(host, `See design ${three[1]!.key} larger`);
    const dialog = host.querySelector('dialog')!;
    expect(textOf(dialog)).toContain(three[1]!.description);
    expect(textOf(dialog)).toContain('Living room: ');
  });

  it('Previous and Next move through the cards on a phone', async () => {
    cards(three);
    expect(button(host, C['options.prev']).disabled).toBe(true);
    await click(host, C['options.next']);
    expect(textOf(host)).toContain('2 of 3');
    await click(host, C['options.next']);
    expect(button(host, C['options.next']).disabled).toBe(true);
  });
});

describe('Choose (through the conversation screen)', () => {
  it('saves the chosen option once and keeps every option with the draft', async () => {
    const draft = { ...newDraft('p-choose-1'), requirements: req, options: state };
    writeDraft(draft);
    const onChoose = vi.fn<(d: ConversationDraft, o: StoredOption) => void>();
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(ConversationScreen, {
          draft,
          initialText: null,
          mode: 'simple',
          onBack: () => {},
          onConfirm: () => Promise.resolve('cancelled' as const),
          confirmGenerates: true,
          optionCards: { engine: 'v2', onChoose },
        }),
      ),
    );
    await flush();
    expect(host.querySelectorAll('article')).toHaveLength(3);
    await click(host, `Choose design ${three[1]!.key}`);
    expect(onChoose).toHaveBeenCalledTimes(1);
    const [d, o] = onChoose.mock.calls[0]!;
    expect(d.id).toBe('p-choose-1');
    expect(o.key).toBe(three[1]!.key);
    expect(o.scene).toEqual(three[1]!.scene);
    // The others are kept (with the chosen key) so the person can come back to them.
    const kept = readDraft()!.options!;
    expect(kept.chosenKey).toBe(three[1]!.key);
    expect(kept.list!.map((x) => x.key)).toEqual(three.map((x) => x.key));
    expect(kept.requirementsHash).toBe(requirementsHash(req));
  });

  it('options from other requirements are cleared and the person is asked', async () => {
    const draft = {
      ...newDraft('p-stale-1'),
      requirements: req,
      options: { ...state, requirementsHash: 'other' },
    };
    writeDraft(draft);
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(ConversationScreen, {
          draft,
          initialText: null,
          mode: 'simple',
          onBack: () => {},
          onConfirm: () => Promise.resolve('cancelled' as const),
          confirmGenerates: true,
          optionCards: { engine: 'v2', onChoose: vi.fn() },
        }),
      ),
    );
    await flush();
    expect(host.querySelectorAll('article')).toHaveLength(0);
    expect(textOf(host)).toContain(C['options.stale']);
    expect(readDraft()!.options).toBeUndefined();
  });
});

describe('EC-014: the inner rectangle note (D-EC-1402)', () => {
  const note = `${MF_RECTANGLE_NOTE_START} (about 13.98 m by 10.98 m outside); the rest of the plot stays open.`;

  it('a home built on the largest rectangle inside the plot says so on its card', () => {
    const withNote: StoredOption[] = three.map((o, i) =>
      i === 0 ? { ...o, reasons: [...o.reasons, { tone: 'info', text: note }] } : o,
    );
    cards(withNote);
    const notes = [...host.querySelectorAll('[data-testid="plot-rectangle-note"]')];
    expect(notes.map((n) => n.textContent)).toEqual([note]);
  });

  it('no card carries the note when no option was built on an inner rectangle', () => {
    cards(three);
    expect(host.querySelector('[data-testid="plot-rectangle-note"]')).toBeNull();
  });
});
