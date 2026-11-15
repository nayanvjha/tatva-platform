// @vitest-environment jsdom
import { compareOptions } from '@tatva/design';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { OPTIONS_COPY as C } from './copy';
import { CompareView } from './CompareView';
import { OptionCards } from './OptionCards';
import { click, plotted, stateFor, textOf } from './test-helpers';

/** BF-050: the compare view: drawings side by side, then the plain differences. */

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

const req = plotted(30, 40, 3);
const three = stateFor(req).list!;

describe('CompareView', () => {
  it('opens from the cards, lists the differences from compareOptions, and goes back', async () => {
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
    await click(host, C['options.compare']);
    const section = host.querySelector('section[aria-labelledby="compare-title"]')!;
    expect(document.activeElement).toBe(section.querySelector('h2'));
    expect(section.querySelectorAll('svg[role="img"]').length).toBeGreaterThanOrEqual(3);
    const diffs = compareOptions(three, 'imperial');
    const shown = [...section.querySelectorAll('li')].map(textOf);
    if (diffs.length) for (const d of diffs) expect(shown).toContain(d.plain);
    else expect(textOf(section)).toContain(C['compare.same']);
    expect(textOf(section)).not.toMatch(/score|variant|PL-|setback|FAR/);
    await click(host, C['compare.back']);
    expect(host.querySelectorAll('article')).toHaveLength(3);
    expect(document.activeElement?.textContent).toContain(C['options.compare']);
  });

  it('nothing material to compare: says the sizes are similar', () => {
    const a = three[0]!;
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(CompareView, {
          options: [a, { ...a, key: 'B' }],
          units: 'imperial',
          onBack: vi.fn(),
          onChoose: vi.fn(),
        }),
      ),
    );
    expect(textOf(host)).toContain(C['compare.same']);
  });

  it('choosing from compare names the design', async () => {
    const onChoose = vi.fn();
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(CompareView, { options: three, units: 'metric', onBack: vi.fn(), onChoose }),
      ),
    );
    await click(host, `Choose design ${three[2]!.key}`);
    expect(onChoose).toHaveBeenCalledWith(three[2]);
    expect(textOf(host)).toMatch(/about \d+ m²/);
  });
});
