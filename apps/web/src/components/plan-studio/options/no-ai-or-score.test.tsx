// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { assertNoAiWord, HONESTY_LABELS } from '../honesty';
import { CannotFitCard } from './CannotFitCard';
import { CompareView } from './CompareView';
import { OPTIONS_COPY } from './copy';
import { OptionCards } from './OptionCards';
import { plotted, stateFor } from './test-helpers';

/**
 * BF-050 copy test (BF-020's `no-ai-word.test.tsx` pattern): on the Simple path no option text
 * says "AI" once the exact "(not Tatva AI)" labels are removed, and none says "score".
 */

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  installDom();
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const text = () =>
  [
    host.innerText || host.textContent || '',
    ...[...host.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label') ?? ''),
  ].join(' ');

describe('no "Tatva AI" and no "score" on the option screens', () => {
  const req = { ...plotted(30, 40, 3), vastu_mode: 'practical' as const, facing: 'east' as const };
  const three = stateFor(req).list!;

  it('cards, the larger view and compare', () => {
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(OptionCards, {
          options: three,
          units: 'imperial',
          requirements: req,
          onChoose: vi.fn(),
        }),
      ),
    );
    expect(text()).toContain(HONESTY_LABELS.layout);
    expect(() => assertNoAiWord(text())).not.toThrow();
    expect(text()).not.toMatch(/score/i);
    act(() => root!.unmount());
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(CompareView, {
          options: three,
          units: 'imperial',
          onBack: vi.fn(),
          onChoose: vi.fn(),
        }),
      ),
    );
    expect(() => assertNoAiWord(text())).not.toThrow();
    expect(text()).not.toMatch(/score/i);
  });

  it('the cannot-fit card', () => {
    const cf = stateFor(plotted(20, 30, 4)).cannotFit!;
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(CannotFitCard, {
          cannotFit: cf,
          units: 'imperial',
          onRelax: vi.fn(),
          onChangeAnswers: vi.fn(),
        }),
      ),
    );
    expect(() => assertNoAiWord(text())).not.toThrow();
    expect(text()).not.toMatch(/score/i);
  });

  it('the copy itself', () => {
    const all = Object.values(OPTIONS_COPY).join(' ');
    expect(() => assertNoAiWord(all)).not.toThrow();
    expect(all).not.toMatch(/score|variant|warning|error|setback|\bFAR\b/i);
  });
});
