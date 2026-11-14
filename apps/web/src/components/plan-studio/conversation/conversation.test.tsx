// @vitest-environment jsdom
import type { InterpretResult } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { HONESTY_LABELS } from '../honesty';
import { HOME_COPY } from '../HomeAsk';
import PlanStudioApp from '../PlanStudioApp';
import { CONV_COPY as C } from './copy';
import {
  conversationKey,
  DRAFT_KEY,
  moveDraftToPlan,
  newDraft,
  parseDraft,
  readDraft,
  readPlanConversation,
  writeDraft,
} from './draft-store';
import { ruleInterpretNow } from './interpret';
import { startRequirements } from './interpret';
import { Harness, RESULTS, TEXTS, turnsFor } from './test-fixtures';
import { emptyFlow } from './requirement-flow';
import { initialTurnState } from './turn-machine';

/** BF-020: the conversation shell, read by accessible names and visible text. */

function polyfillDialog() {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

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
function unmount() {
  act(() => root?.unmount());
  root = null;
  host?.remove();
}

const nameOf = (el: Element) =>
  (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;
const click = (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`No button ${name}`);
  act(() => b.click());
};
const field = () => host.querySelector<HTMLTextAreaElement>('form textarea')!;
const type = (text: string) =>
  act(() => {
    const area = field();
    Reflect.set(HTMLTextAreaElement.prototype, 'value', text, area);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
const flush = () => act(async () => {});
const log = () => host.querySelector('[role="log"]')!;
const tatvaMessages = () =>
  [...log().querySelectorAll('li')].filter((li) => li.firstElementChild?.textContent === 'Tatva');

beforeEach(() => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
});

describe('messages (BF-020 requirement 4)', () => {
  for (const kind of Object.keys(RESULTS) as InterpretResult['kind'][]) {
    it(`renders a ${kind} reply with who said it and the honesty label`, () => {
      mount(<Harness initial={turnsFor(kind)} />);
      const text = log().textContent;
      expect(text).toContain('You');
      expect(text).toContain('Tatva');
      expect(text).toContain(TEXTS[kind]);
      const replies = tatvaMessages();
      expect(replies).toHaveLength(1);
      expect(replies[0]!.textContent).toContain(HONESTY_LABELS.ruleReader);
    });
  }

  it('question options are buttons, and not understood shows up to three chips', () => {
    mount(<Harness initial={[...turnsFor('question'), ...turnsFor('not_understood')]} />);
    expect(button('One car')).not.toBeNull();
    expect(button('Two cars')).not.toBeNull();
    expect(button('A 2BHK flat with an open kitchen')).not.toBeNull();
  });

  it('never renders the model label on the rule path', () => {
    mount(<Harness initial={Object.keys(RESULTS).flatMap((k) => turnsFor(k as never))} />);
    expect(host.textContent).not.toContain(HONESTY_LABELS.model);
    expect(tatvaMessages()).toHaveLength(6);
    for (const m of tatvaMessages()) expect(m.textContent).toContain(HONESTY_LABELS.ruleReader);
  });
});

describe('sending (BF-020 requirements 6, 10)', () => {
  it('reads a sentence with the rule reader and labels the reply', async () => {
    mount(<Harness />);
    type('A 3BHK house on a 30 by 40 feet plot, east facing');
    click(C['conv.send']);
    await flush();
    // BF-021: the understanding card, then the first missing essential (floors) as a question.
    const replies = tatvaMessages();
    expect(replies).toHaveLength(2);
    expect(replies[0]!.textContent).toContain(C['understanding.title']);
    expect(replies[0]!.textContent).toContain('Bedrooms: 3');
    expect(replies[0]!.textContent).toContain(HONESTY_LABELS.ruleReader);
    expect(replies[1]!.textContent).toContain('How many floors would you like?');
    expect(replies[1]!.textContent).toContain(HONESTY_LABELS.ruleReader);
  });

  it('says it could not understand, with the home examples as chips', async () => {
    mount(<Harness />);
    type('hello there');
    click(C['conv.send']);
    await flush();
    expect(log().textContent).toContain(C['not_understood.title']);
    expect(button(HOME_COPY['home.example.1'])).not.toBeNull();
    expect(button(HOME_COPY['home.example.3'])).not.toBeNull();
  });

  it('shows "Reading your message" while reading, and focus returns to the composer', async () => {
    let resolve!: (r: InterpretResult) => void;
    const interpret = () => new Promise<InterpretResult>((r) => (resolve = r));
    mount(<Harness interpret={interpret} />);
    type('A 3BHK house');
    click(C['conv.send']);
    expect(host.textContent).toContain(C['conv.reading']);
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe('');
    await act(async () => {
      resolve(RESULTS.requirements);
      await Promise.resolve();
    });
    expect(host.textContent).not.toContain(C['conv.reading']);
  });

  it('moves focus to the first option when a question arrives', async () => {
    mount(<Harness interpret={() => Promise.resolve(RESULTS.question)} />);
    type('Parking please');
    click(C['conv.send']);
    await flush();
    expect(document.activeElement).toBe(button('One car'));
  });

  it('announces the reply text without the label in the polite region', async () => {
    vi.useFakeTimers();
    mount(<Harness interpret={() => Promise.resolve(RESULTS.refusal)} />);
    type('Size my beams');
    click(C['conv.send']);
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(300);
    });
    const polite = host.querySelector('[data-live="polite"]')!.textContent.trim();
    expect(polite).toBe(TEXTS.refusal);
    expect(polite).not.toContain(HONESTY_LABELS.ruleReader);
    expect(host.querySelector('[data-live="assertive"]')!.textContent).toBe('');
  });

  it('shows markup as text, never as HTML', async () => {
    mount(<Harness />);
    const markup = '<b>bold</b><img src=x onerror=alert(1)> 3BHK';
    type(markup);
    click(C['conv.send']);
    await flush();
    expect(log().textContent).toContain(markup);
    expect(host.querySelector('b, img')).toBeNull();
  });
});

describe('errors and cancel (BF-020 section 14)', () => {
  it('keeps the words after a failed read, and Try again re-sends them', async () => {
    const interpret = vi
      .fn()
      .mockRejectedValueOnce(new Error('broken'))
      .mockResolvedValueOnce(RESULTS.requirements);
    mount(<Harness interpret={interpret} />);
    type('A 3BHK house');
    click(C['conv.send']);
    await flush();
    expect(host.textContent).toContain(C['conv.read_error']);
    expect(field().value).toBe('A 3BHK house');
    expect(tatvaMessages()).toHaveLength(0);
    expect(log().querySelectorAll('li')).toHaveLength(0);
    expect(host.querySelector('[data-live="assertive"]')!.textContent).toContain(
      C['conv.read_error'],
    );
    click(C['common.retry']);
    await flush();
    expect(interpret).toHaveBeenLastCalledWith('A 3BHK house', expect.anything());
    // BF-021: the card, then the plot question (the machine's `ask`).
    expect(tatvaMessages()).toHaveLength(2);
    expect(host.querySelector('section')!.getAttribute('data-status')).toBe('asking');
    expect(button(C['common.retry'])).toBeNull();
  });

  it('ignores a result that arrives after cancel', async () => {
    let resolve!: (r: InterpretResult) => void;
    mount(<Harness interpret={() => new Promise<InterpretResult>((r) => (resolve = r))} />);
    type('A 3BHK house');
    click(C['conv.send']);
    click(C['common.cancel']);
    expect(field().value).toBe('A 3BHK house');
    await act(async () => {
      resolve(RESULTS.requirements);
      await Promise.resolve();
    });
    expect(tatvaMessages()).toHaveLength(0);
    expect(host.querySelector('section')!.getAttribute('data-status')).toBe('idle');
  });

  it('a failed generation keeps the turns, and Try again generates again', async () => {
    const onConfirm = vi
      .fn<() => Promise<'generated' | 'cancelled' | 'failed'>>()
      .mockResolvedValueOnce('failed')
      .mockResolvedValueOnce('generated');
    mount(
      <Harness
        initial={turnsFor('requirements')}
        initialState={{ ...initialTurnState(), status: 'confirming' }}
        onConfirm={onConfirm}
        confirmGenerates
        flow={{ ...emptyFlow(), confirmed: true, readySaid: true }}
        // BF-032: "Looks right, make my designs" needs a plot.
        requirements={{ ...startRequirements(), plot: { width_mm: 9_144, depth_mm: 12_192 } }}
      />,
    );
    click(C['understanding.go']);
    await flush();
    // BF-032: the failure is said as a Tatva message too, and Try again stays.
    expect(host.textContent).toContain(C['generate.failed']);
    expect(tatvaMessages()).toHaveLength(2);
    click(C['common.retry']);
    await flush();
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(host.querySelector('section')!.getAttribute('data-status')).toBe('ready');
  });
});

describe('layout (BF-020 requirement 9)', () => {
  it('the sheet moves between peek, half and full by button, and Escape lowers it', () => {
    mount(<Harness layout="sheet" />);
    const section = () => host.querySelector('section')!;
    expect(section().getAttribute('data-sheet')).toBe('half');
    click(C['sheet.show_more']);
    expect(section().getAttribute('data-sheet')).toBe('full');
    expect(button(C['sheet.show_more'])).toBeNull();
    click(C['sheet.show_less']);
    click(C['sheet.show_less']);
    expect(section().getAttribute('data-sheet')).toBe('peek');
    click(C['sheet.show_more']);
    act(() => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(section().getAttribute('data-sheet')).toBe('peek');
    expect(button(C['sheet.handle_aria'])).not.toBeNull();
  });

  it('the drawer closes and opens again', () => {
    mount(<Harness layout="drawer" />);
    click(C['common.close']);
    expect(host.querySelector('section')).toBeNull();
    click(C['conv.open']);
    expect(host.querySelector('section')).not.toBeNull();
  });
});

describe('keeping turns on this device (BF-020 requirement 7)', () => {
  it('restores the draft after a remount, from "Continue where I left off"', async () => {
    mount(<PlanStudioApp simpleAvailable />);
    await settleStudio();
    type('A 3BHK house on a 30 by 40 feet plot');
    act(() => {
      host.querySelector('form')!.requestSubmit();
    });
    await flush();
    // BF-021: the card, then the floors question.
    expect(tatvaMessages()).toHaveLength(2);
    expect(host.textContent).toContain(C['conv.plan_empty']);
    unmount();

    mount(<PlanStudioApp simpleAvailable />);
    await settleStudio();
    click(HOME_COPY['home.continue']);
    click(C['home.continue_draft']);
    await flush();
    expect(log().textContent).toContain('A 3BHK house on a 30 by 40 feet plot');
    expect(tatvaMessages()).toHaveLength(2);
    // The draft holds the requirements read so far, and never the mode.
    const raw = window.localStorage.getItem(DRAFT_KEY)!;
    expect(raw).not.toContain('"mode"');
    expect(readDraft()!.requirements!.bedrooms).toBe(3);
  });

  it('moves the draft to the plan key when a plan is made from it', () => {
    const draft = { ...newDraft('abc123'), conversation: { turns: turnsFor('requirements') } };
    expect(writeDraft(draft)).toBe(true);
    expect(moveDraftToPlan('abc123')).toBe(true);
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(readPlanConversation('abc123')!.turns).toHaveLength(2);
    expect(window.localStorage.getItem(conversationKey('abc123'))).not.toBeNull();
    expect(moveDraftToPlan('abc123')).toBe(false);
  });

  it('drops a damaged draft, or one from a newer version, without a crash', async () => {
    window.localStorage.setItem(DRAFT_KEY, '{not json');
    expect(readDraft()).toBeNull();
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ id: 'abc', conversation: { turns: [] }, requirements: null, v: 2 }),
    );
    expect(readDraft()).toBeNull();
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(
      parseDraft({ id: 'abc', conversation: { turns: [{ from: 'ai' }] }, requirements: null }),
    ).toBeNull();
    mount(<PlanStudioApp simpleAvailable />);
    await settleStudio();
    expect(button(HOME_COPY['home.continue'])).toBeNull();
  });

  it('says once when the conversation cannot be saved on this device', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    mount(<PlanStudioApp simpleAvailable />);
    await settleStudio();
    type('A 3BHK house');
    act(() => {
      host.querySelector('form')!.requestSubmit();
    });
    await flush();
    expect(host.textContent).toContain(C['conv.not_saved']);
    expect(host.textContent.split(C['conv.not_saved'])).toHaveLength(2);
    expect(tatvaMessages()).toHaveLength(2);
    setItem.mockRestore();
  });

  it('the interim reader keeps the requirements typed by the contracts', () => {
    const r = ruleInterpretNow('A 2BHK flat with an open kitchen', {
      requirements: startRequirements(),
    });
    expect(r.kind).toBe('requirements');
    expect(r.reader).toBe('rule');
  });
});
