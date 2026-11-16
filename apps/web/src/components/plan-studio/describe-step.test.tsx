// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { BriefWizard } from './BriefWizard';
import { DEFAULT_BRIEF } from '@tatva/design';
import { MODEL_PATH_COPY, localInterpreter, type Interpreter } from '@/lib/plan-interpreter';
import {
  DESCRIBE_HINT,
  DescribeStep,
  READER_NOTE_GRAMMAR,
  READER_NOTE_MODEL,
} from './DescribeStep';
import { HONESTY_LABELS } from './honesty';
import { localReadBrief, readBriefFrom } from './model-path';

/** DS-044 (D-DS-233): the wizard's "Describe your home" step on the fixed reader (no session). */

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

const button = (text: string) =>
  [...host!.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent === text);
const click = (text: string) => {
  const b = button(text);
  if (!b) throw new Error(`No button ${text}`);
  act(() => b.click());
};
const type = (text: string) => {
  const area = host!.querySelector('textarea')!;
  act(() => {
    // React tracks the value through the prototype setter, so set it there.
    Reflect.set(HTMLTextAreaElement.prototype, 'value', text, area);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const render = () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<BriefWizard onCancel={() => {}} onDone={() => {}} />));
};
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('Describe your home (DS-044)', () => {
  it('renders first, with the hint, and "Read my words" disabled with a reason when empty', () => {
    render();
    expect(host!.textContent).toContain('1. Describe');
    expect(host!.textContent).toContain('In your own words');
    expect(host!.textContent).toContain(DESCRIBE_HINT);
    const read = button('Read my words')!;
    expect(read.disabled).toBe(true);
    expect(host!.querySelector(`#${read.getAttribute('aria-describedby')}`)!.textContent).toContain(
      'Write a few words first',
    );
  });

  it('shows each filled field with "from your words" and its quote, on the fixed reader', async () => {
    render();
    type('3BHK flat, 30 by 40 feet, pooja room, open kitchen');
    click('Read my words');
    await flush();
    const chips = [...host!.querySelectorAll('[aria-label^="From your words"]')];
    expect(chips.map((c) => c.getAttribute('aria-label'))).toEqual([
      'From your words: "flat"',
      'From your words: "30 by 40 feet"',
      'From your words: "3bhk"',
      'From your words: "open kitchen"',
      'From your words: "pooja"',
    ]);
    expect(chips[1]!.textContent).toBe('from your words: "30 by 40 feet"');
    expect(host!.textContent).toContain(`${READER_NOTE_GRAMMAR}.`);
    expect(host!.textContent).not.toContain(READER_NOTE_MODEL);
    expect(host!.textContent).toContain('not said, please check');
  });

  it('missing facing and budget show "not said" with inline controls; answering sets them', async () => {
    render();
    type('2BHK flat');
    click('Read my words');
    await flush();
    expect(host!.textContent).toContain('Which way does the entrance side face');
    expect(host!.querySelector('[aria-label="Entrance faces"]')).not.toBeNull();
    expect(host!.querySelector('[aria-label="Budget band"]')).not.toBeNull();
    expect(button('East')!.getAttribute('aria-pressed')).toBe('false');
    click('East');
    expect(host!.textContent).toContain('you answered');
    // The plot is asked too, never pre-filled: width and depth start empty.
    expect(host!.textContent).toContain('How wide and how deep');
    const skips = [...host!.querySelectorAll('button')].filter((b) => b.textContent === 'Skip');
    act(() => skips[0]!.click());
    expect(host!.textContent).not.toContain('How wide and how deep');
    click('Next');
    const inputs = [...host!.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')];
    expect(inputs.map((i) => i.value)).toEqual(['', '']);
    const selects = [...host!.querySelectorAll('select')];
    expect(selects[selects.length - 1]!.value).toBe('east');
  });

  it('reads Hindi and Hinglish without failing, asking for what it could not read', async () => {
    render();
    type('हमें दो बेडरूम का फ्लैट चाहिए, पूर्व मुखी।');
    click('Read my words');
    await flush();
    expect(host!.textContent).toContain(`${READER_NOTE_GRAMMAR}.`);
    expect(host!.textContent).toContain('How wide and how deep');
    expect(host!.querySelectorAll('[aria-label^="From your words"]')).toHaveLength(0);
  });
});

describe('BF-110 model path wiring on the describe step', () => {
  const renderStep = (readBrief: Parameters<typeof DescribeStep>[0]['readBrief']) => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() =>
      root!.render(<DescribeStep brief={DEFAULT_BRIEF} onBrief={() => {}} readBrief={readBrief} />),
    );
  };

  it('the wizard passes the fixed reader itself while the switch is off', async () => {
    expect(readBriefFrom(localInterpreter)).toBe(localReadBrief);
    expect(READER_NOTE_MODEL).toBe(HONESTY_LABELS.model);
    const r = await localReadBrief('3BHK flat', DEFAULT_BRIEF);
    expect(r.reader).toBe('grammar');
    expect(r.fallback_reason).toBeUndefined();
  });

  it('a model answer shows the model label and only quoted fields as from your words', async () => {
    const remote: Interpreter = {
      kind: 'remote',
      interpret: () =>
        Promise.resolve({
          result: {
            kind: 'requirements',
            reader: 'model',
            patch: { bedrooms: 3, quotes: [{ field: 'bedrooms', quote: '3BHK' }] },
            quotes: ['3BHK'],
          },
          reader: 'model',
        }),
    };
    renderStep(readBriefFrom(remote));
    type('3BHK please');
    click('Read my words');
    await flush();
    expect(host!.textContent).toContain(HONESTY_LABELS.model);
    const chips = [...host!.querySelectorAll('[aria-label^="From your words"]')];
    expect(chips.map((c) => c.getAttribute('aria-label'))).toEqual(['From your words: "3BHK"']);
  });

  it('a remote failure falls back to the fixed reader with the plain line, words kept', async () => {
    const failing: Interpreter = {
      kind: 'remote',
      interpret: async (input) => ({
        result: await input.rules(),
        reader: 'rule',
        fallback: 'error',
      }),
    };
    renderStep(readBriefFrom(failing));
    type('3BHK flat');
    click('Read my words');
    await flush();
    expect(host!.textContent).toContain(READER_NOTE_GRAMMAR);
    expect(host!.textContent).toContain(MODEL_PATH_COPY.fallback);
    expect(host!.textContent).not.toContain(HONESTY_LABELS.model);
    expect(host!.querySelector('textarea')!.value).toBe('3BHK flat');
  });
});
