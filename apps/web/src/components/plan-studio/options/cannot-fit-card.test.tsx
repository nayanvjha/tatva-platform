// @vitest-environment jsdom
import { assertNoAiWord } from '../honesty';
import { type CannotFit, cannotFitView, CANNOT_FIT_HEADINGS } from '@tatva/design';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { ConversationScreen } from '../conversation/ConversationScreen';
import { newDraft, readDraft, writeDraft } from '../conversation/draft-store';
import { CannotFitCard } from './CannotFitCard';
import { OPTIONS_COPY as C } from './copy';
import { click, flush, plotted, settle, stateFor, textOf } from './test-helpers';

/**
 * BF-050: the cannot-fit card. Each cause's heading; the numbers are `generateHome`'s; a relax
 * button applies its change, says it in the conversation and makes the layouts again.
 */

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  installDom();
  window.localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

function card(cf: CannotFit, onRelax = vi.fn(), onChangeAnswers = vi.fn()) {
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(CannotFitCard, { cannotFit: cf, units: 'imperial', onRelax, onChangeAnswers }),
    ),
  );
  return { onRelax, onChangeAnswers };
}

describe('CannotFitCard', () => {
  it('a plain heading per cause, focused when it shows', () => {
    for (const cause of Object.keys(CANNOT_FIT_HEADINGS) as CannotFit['cause'][]) {
      act(() => root?.unmount());
      card({ cause, numbers: {}, relax_suggestions: [] });
      const h = host.querySelector('h2')!;
      expect(textOf(h)).toBe(CANNOT_FIT_HEADINGS[cause]);
      expect(document.activeElement).toBe(h);
      expect(() => assertNoAiWord(textOf(host))).not.toThrow();
    }
    expect(CANNOT_FIT_HEADINGS.too_small).toBe(
      'Your plot is too small for everything you asked for',
    );
    expect(CANNOT_FIT_HEADINGS.too_narrow).toBe('Your plot is too narrow at the front for this');
    expect(CANNOT_FIT_HEADINGS.rule_cap).toBe('The plot rules allow less building than this needs');
    expect(CANNOT_FIT_HEADINGS.shape_unsupported).toBe('Tatva cannot lay out this plot shape yet');
    expect(CANNOT_FIT_HEADINGS.stair_no_space).toBe(
      'There is no room for a stair with these rooms',
    );
  });

  it('a 4 bedroom home on a 20 by 30 ft plot: the numbers equal generateHome numbers', () => {
    const cf = stateFor(plotted(20, 30, 4)).cannotFit!;
    expect(cf.cause).toBe('too_small');
    card(cf);
    expect(textOf(host)).toContain(cannotFitView(cf, 'imperial').sentence);
    const sqft = (mm2: number) => Math.round(mm2 / 92_903.04).toLocaleString('en-IN');
    expect(textOf(host)).toContain(`about ${sqft(cf.numbers.need_mm2!)} sq ft`);
    expect(textOf(host)).toContain(`about ${sqft(cf.numbers.available_mm2!)} sq ft`);
    expect(textOf(host)).toContain(C['cannot_fit.change_answers']);
  });

  it('shows the rule source and at most three relax buttons', async () => {
    const s = (n: number) => ({
      kind: 'remove_extra' as const,
      label: `Leave out room ${n}.`,
      brief_patch: { extras: [] },
    });
    const { onRelax, onChangeAnswers } = card({
      cause: 'rule_cap',
      numbers: { floors: 3, max_floors: 2 },
      limit: { kind: 'floors', value: 2, basis: 'regulation', source: 'Test rule book, clause 1' },
      relax_suggestions: [s(1), s(2), s(3), s(4)],
    });
    expect(textOf(host)).toContain('You asked for 3 floors. The plot rules allow 2 floors.');
    expect(textOf(host)).toContain('Source: Test rule book, clause 1');
    expect(host.querySelectorAll('button')).toHaveLength(4);
    await click(host, 'Leave out room 2');
    expect(onRelax).toHaveBeenCalledWith(s(2));
    await click(host, C['cannot_fit.change_answers']);
    expect(onChangeAnswers).toHaveBeenCalled();
  });
});

describe('relax through the conversation screen', () => {
  it('applies the change, adds "You chose", runs generateHome again, and can be undone', async () => {
    const req = { ...plotted(30, 30, 4), bathrooms: 2 };
    const state = stateFor(req);
    const cf = state.cannotFit!;
    const relax = cf.relax_suggestions.find((r) => r.kind === 'fewer_bedrooms');
    expect(relax?.label).toBe('Ask for 3 bedrooms instead of 4.');
    const draft = { ...newDraft('p-relax-1'), requirements: req, options: state };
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
    await click(host, 'Ask for 3 bedrooms instead of 4');
    await settle();
    const saved = readDraft()!;
    expect(saved.requirements!.bedrooms).toBe(3);
    expect(saved.requirements!.sources.bedrooms?.kind).toBe('answered');
    const texts = saved.conversation.turns.map((t) => t.text);
    expect(texts).toContain('You chose: 3 bedrooms instead of 4');
    // The new answer: options (or a new cannot-fit card, never a silent loop).
    expect(saved.options).toBeDefined();
    expect(saved.options!.list?.length || saved.options!.cannotFit).toBeTruthy();
    // The earlier answer can be undone.
    await click(host, C['options.undo']);
    await settle();
    const back = readDraft()!;
    expect(back.requirements!.bedrooms).toBe(4);
    expect(back.conversation.turns.map((t) => t.text)).toContain(
      'You undid: 3 bedrooms instead of 4',
    );
  });
});
