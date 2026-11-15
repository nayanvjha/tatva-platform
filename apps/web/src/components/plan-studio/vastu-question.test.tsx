// @vitest-environment jsdom
import { CITY_QUESTION_COPY, PLANNED_QUESTION_TEXT, vastuWordingOk } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDom } from './canvas/test-harness';
import { CONV_COPY as C } from './conversation/copy';
import { ConversationScreen } from './conversation/ConversationScreen';
import { type ConversationDraft, newDraft, readDraft } from './conversation/draft-store';
import { QUESTION_CAP } from './conversation/requirement-flow';
import { assertNoAiWord, HONESTY_LABELS } from './honesty';

/** BF-193: the Vastu question, the front direction and north, in the conversation. */

let root: Root | null = null;
let host: HTMLElement;
const onUpload = vi.fn();

function mount(draft: ConversationDraft, initialText: string | null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <ConversationScreen
        draft={draft}
        initialText={initialText}
        mode="simple"
        onBack={() => {}}
        onConfirm={() => Promise.resolve('cancelled')}
        onUpload={onUpload}
      />,
    ),
  );
}
const flush = () => act(async () => {});
const nameOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;
const click = async (name: string) => {
  const b = button(name);
  if (!b)
    throw new Error(
      `No button "${name}" in: ${[...host.querySelectorAll('button')].map(nameOf).join(' | ')}`,
    );
  act(() => b.click());
  await flush();
};
const openQuestion = () => host.querySelector('[data-open="true"] p')?.textContent ?? null;
const draft = () => readDraft()!;
const typeInto = (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(() => {
    const proto = el instanceof HTMLInputElement ? HTMLInputElement : HTMLTextAreaElement;
    Reflect.set(proto.prototype, 'value', text, el);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
async function say(words: string) {
  typeInto(host.querySelector<HTMLTextAreaElement>('form textarea')!, words);
  act(() => host.querySelector<HTMLFormElement>('section > form')!.requestSubmit());
  await flush();
}

beforeEach(() => {
  installDom();
  window.localStorage.clear();
  onUpload.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});

describe('the Vastu question', () => {
  it('is asked once, then the front direction, then north, separately', async () => {
    mount(newDraft('vq1'), 'A 3BHK house on a 30 by 40 feet plot, two floors');
    await flush();
    expect(openQuestion()).toBe(
      'Would you like us to consider traditional Indian Vastu principles while designing your home?',
    );
    for (const o of [
      'Yes, follow my Vastu preferences',
      'Consider Vastu where practical',
      'No, design based on my other preferences',
      C['question.not_sure'],
    ])
      expect(button(o), o).not.toBeNull();
    await click('Yes, follow my Vastu preferences');
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.facing);
    await click('East');
    expect(openQuestion()).toBe('Do you know where north is?');
    expect(button('Show me on a compass')).not.toBeNull();
    expect(button('I have a site plan')).not.toBeNull();
    await click('Use my front direction');
    expect(host.textContent).toContain(
      'We have taken north from your front direction. Set north on the compass for a more exact check.',
    );
    expect(draft().requirements!.north).toEqual({
      bearing_deg: 270,
      source: 'same_as_facing_assumed',
    });
    // BF-121: the optional city question follows (it does not count against the cap).
    expect(openQuestion()).toBe(CITY_QUESTION_COPY.text);
    expect(draft().flow!.asked).toEqual(['vastu_mode', 'facing', 'north', 'city']);
    expect(button(C['flow.make'])).not.toBeNull();
    // Asked once: a later sentence does not bring it back.
    await say('with a pooja room');
    expect(draft().flow!.asked.filter((f) => f === 'vastu_mode')).toHaveLength(1);
    for (const t of [...host.querySelectorAll('[role="log"] li')].map((li) => li.textContent ?? ''))
      expect(vastuWordingOk(t), t).toBe(true);
    assertNoAiWord((host.textContent ?? '').split(HONESTY_LABELS.ruleReader).join(' '));
  });

  it('is not asked when the first sentence names Vastu', async () => {
    mount(newDraft('vq2'), 'A 3BHK house on a 30 by 40 feet plot, two floors, vastu ke hisaab se');
    await flush();
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.facing);
    expect(draft().requirements!.vastu_mode).toBe('follow');
    expect(draft().requirements!.sources.vastu_mode).toEqual({
      kind: 'said',
      quote: 'vastu ke hisaab se',
    });
    expect(draft().flow!.asked).not.toContain('vastu_mode');
  });

  it('"I\'m not sure" says Vastu is off for now (SD-26 fallback A)', async () => {
    mount(newDraft('vq3'), 'A 3BHK house on a 30 by 40 feet plot, two floors');
    await flush();
    await click(C['question.not_sure']);
    expect(host.textContent).toContain('Vastu is off for now. You can turn it on at any time.');
    expect(draft().requirements!.vastu_mode).toBe('unknown');
    // No facing or north is asked; only BF-121's optional city question follows.
    expect(openQuestion()).toBe(CITY_QUESTION_COPY.text);
  });

  it('"Show me on a compass" opens the compass; its bearing is a user north', async () => {
    mount(
      newDraft('vq4'),
      'A 3BHK house on a 30 by 40 feet plot, two floors, as per vastu, east facing',
    );
    await flush();
    expect(openQuestion()).toBe('Do you know where north is?');
    await click('Show me on a compass');
    expect(host.querySelector('[data-testid="compass-picker"]')).not.toBeNull();
    const dial = host.querySelector<SVGSVGElement>('[role="slider"]')!;
    for (let k = 0; k < 2; k++)
      act(() => {
        dial.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }),
        );
      });
    await click('Use this direction');
    expect(draft().requirements!.north).toEqual({ bearing_deg: 30, source: 'user' });
    expect(host.textContent).toContain('Your answer: North at 30 degrees');
    await click(C['flow.make']);
  });

  it('"I have a site plan" opens the upload journey', async () => {
    mount(
      newDraft('vq5'),
      'A 3BHK house on a 30 by 40 feet plot, two floors, as per vastu, east facing',
    );
    await flush();
    await click('I have a site plan');
    expect(onUpload).toHaveBeenCalledTimes(1);
  });
});

describe('the question budget (D-BF-1930)', () => {
  it('no more than four question cards; the rest are chips on the understanding card', async () => {
    mount(newDraft('vq6'), 'A house with parking');
    await flush();
    for (const pick of ['30 x 40 ft', 'One floor', '2 bedrooms', 'One car']) await click(pick);
    expect(draft().flow!.questionsAsked).toBe(QUESTION_CAP);
    expect(host.querySelectorAll('[data-open]').length).toBeLessThanOrEqual(QUESTION_CAP);
    expect(openQuestion()).toBeNull();
    const line = () => host.querySelector('[data-testid="vastu-chip-line"]');
    expect(line()!.textContent).toContain('Vastu: not chosen yet');
    await click('Yes, follow my Vastu preferences');
    expect(draft().requirements!.vastu_mode).toBe('follow');
    expect(draft().requirements!.sources.vastu_mode).toEqual({
      kind: 'answered',
      quote: 'Yes, follow my Vastu preferences',
    });
    // No new question card: the direction is a chip too.
    expect(openQuestion()).toBeNull();
    await click('Set the front direction');
    await click('South');
    expect(draft().requirements!.facing).toBe('south');
    expect(line()).toBeNull();
    expect(draft().flow!.questionsAsked).toBe(QUESTION_CAP);
    expect(button(C['flow.make'])).not.toBeNull();
  });
});

describe('refusals (requirement 12)', () => {
  it('a question about what Vastu will bring gets the guarantee refusal', async () => {
    mount(newDraft('vq7'), 'A 3BHK house on a 30 by 40 feet plot, two floors, no vastu');
    await flush();
    await say('Will Vastu bring us wealth and good health?');
    expect(host.textContent).toContain(
      'Tatva cannot promise any result from Vastu. It can show how your design matches the Vastu preferences you chose.',
    );
  });
});
