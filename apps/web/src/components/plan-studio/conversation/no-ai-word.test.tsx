// @vitest-environment jsdom
import type { InterpretResult } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { assertNoAiWord, HONESTY_LABELS } from '../honesty';
import PlanStudioApp from '../PlanStudioApp';
import { CONV_COPY } from './copy';
import { Harness, RESULTS, turnsFor } from './test-fixtures';
import { TURN_STATUSES } from './turn-machine';

/**
 * BF-020 requirement 11 (D-BF-0204): on the rule path the word "AI" appears only inside the exact
 * honesty labels. Every message type and every machine state is rendered, and its visible text
 * and accessible names are checked with `assertNoAiWord`, which removes exactly the labels first.
 */

let root: Root | null = null;
let host: HTMLElement;
/** BF-080: the studio opens the browser store before its first screen shows. */
async function settleStudio() {
  for (let i = 0; i < 6; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
}

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}

/** Visible text plus every accessible name and placeholder, as a screen reader would meet them. */
function renderedText(el: HTMLElement): string {
  const names = [...el.querySelectorAll('[aria-label],[placeholder],[title]')].flatMap((n) => [
    n.getAttribute('aria-label') ?? '',
    n.getAttribute('placeholder') ?? '',
    n.getAttribute('title') ?? '',
  ]);
  return [el.textContent ?? '', ...names].join('\n');
}

const KINDS = Object.keys(RESULTS) as InterpretResult['kind'][];
const allTurns = () => KINDS.flatMap((k) => turnsFor(k));

beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});

describe('no "Tatva AI" word on the rule path', () => {
  for (const kind of KINDS) {
    it(`message type ${kind}`, () => {
      mount(<Harness initial={turnsFor(kind)} />);
      const text = renderedText(host);
      expect(text).toContain(HONESTY_LABELS.ruleReader);
      assertNoAiWord(text);
    });
  }

  for (const status of TURN_STATUSES) {
    for (const layout of ['panel', 'drawer', 'sheet'] as const) {
      it(`machine state ${status} (${layout})`, () => {
        const errorFrom: 'reading' | 'generating' | null = status === 'error' ? 'reading' : null;
        mount(
          <Harness
            initial={allTurns()}
            layout={layout}
            initialState={{ status, errorFrom, seq: 0 }}
            onConfirm={() => Promise.resolve('generated')}
          />,
        );
        assertNoAiWord(renderedText(host));
      });
    }
  }

  it('machine state error after generating', () => {
    mount(
      <Harness
        initial={allTurns()}
        initialState={{ status: 'error', errorFrom: 'generating', seq: 0 }}
      />,
    );
    assertNoAiWord(renderedText(host));
  });

  it('the conversation screen and the home screen', async () => {
    mount(<PlanStudioApp simpleAvailable />);
    await settleStudio();
    assertNoAiWord(renderedText(host));
    act(() => {
      const area = host.querySelector('textarea')!;
      Reflect.set(HTMLTextAreaElement.prototype, 'value', 'A 3BHK house', area);
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => host.querySelector('form')!.requestSubmit());
    await act(async () => {});
    const text = renderedText(host);
    expect(text).toContain(CONV_COPY['conv.plan_empty']);
    expect(text).toContain(HONESTY_LABELS.ruleReader);
    assertNoAiWord(text);
  });

  it('every conversation string', () => {
    assertNoAiWord(Object.values(CONV_COPY).join('\n'));
  });

  it('the check would catch an "Tatva AI" word added to a rule-path message', () => {
    mount(<Harness initial={turnsFor('refusal')} />);
    expect(() => assertNoAiWord(`${renderedText(host)}\nAsk Tatva AI helper`)).toThrow(
      /Tatva AI helper/,
    );
  });
});
