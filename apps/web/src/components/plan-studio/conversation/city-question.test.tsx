// @vitest-environment jsdom
import { CITY_QUESTION_COPY, emptyRequirements } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { assertNoAiWord } from '../honesty';
import { typedCityAnswer } from './city-answer';
import { CONV_COPY as C } from './copy';
import { ConversationScreen } from './ConversationScreen';
import { type ConversationDraft, newDraft, readDraft } from './draft-store';

/**
 * BF-121: the optional city question in the real conversation screen. Asked once after the
 * essential questions; "Make my designs" stays offered while it is open; an unknown city keeps
 * the national guidance and Tatva says so; "Skip" and "I'm not sure" ask nothing more.
 */

let root: Root | null = null;
let host: HTMLElement;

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
        onUpload={() => {}}
      />,
    ),
  );
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  window.localStorage.clear();
});

const flush = () => act(async () => {});
const nameOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;
const click = async (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`No button "${name}"`);
  act(() => b.click());
  await flush();
};
const openCard = () => host.querySelector('[data-open="true"]');
const openQuestion = () => openCard()?.querySelector('p')?.textContent ?? null;
const log = () => host.querySelector('[role="log"]')!;
const draft = () => readDraft()!;
const typeInto = (el: HTMLInputElement, text: string) =>
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', text, el);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

// BF-193: "no vastu" so the Vastu question does not come before the city question.
const SENTENCE = 'A 3BHK house on a 30 by 40 feet plot, one floor, no vastu';

describe('the city question (BF-121)', () => {
  it('comes after the essentials, optional: Make my designs is offered while it is open', async () => {
    mount(newDraft('city-open'), SENTENCE);
    await flush();
    expect(openQuestion()).toBe(CITY_QUESTION_COPY.text);
    expect(log().textContent).toContain(C['flow.ready']);
    expect(button(C['question.not_sure'])).not.toBeNull();
    expect(button(CITY_QUESTION_COPY.skip)).not.toBeNull();
    expect(button(CITY_QUESTION_COPY.type)).not.toBeNull();
    expect(button(C['question.type'])).toBeNull();
    expect(button(C['flow.make'])).not.toBeNull();
    // The optional question does not use one of the four essential questions.
    expect(draft().flow!.questionsAsked).toBe(0);
    await click(C['flow.make']);
    expect(openCard()).toBeNull();
    expect(log().textContent).toContain(C['flow.confirm_interim']);
    assertNoAiWord(host.textContent ?? '');
  });

  it('an unknown city is kept as typed; the national guidance stays and Tatva says so', async () => {
    mount(newDraft('city-typed'), SENTENCE);
    await flush();
    await click(CITY_QUESTION_COPY.type);
    typeInto(openCard()!.querySelector('input')!, 'Testpur');
    act(() => openCard()!.querySelector('form')!.requestSubmit());
    await flush();
    expect(openCard()).toBeNull();
    expect(draft().requirements!.city).toBe('Testpur');
    expect(draft().requirements!.city_rule_set_id).toBeNull();
    expect(draft().requirements!.sources.city).toEqual({ kind: 'answered', quote: 'Testpur' });
    expect(log().textContent).toContain(
      'We do not have checked rules for Testpur yet, so we use the national guidance. Your local authority has the final word.',
    );
    expect(log().textContent).toContain('Your answer: Testpur');
    expect(button(C['flow.make'])).not.toBeNull();
    // The ready line is said once only.
    expect(log().textContent.split(C['flow.ready']).length).toBe(2);
  });

  it('Skip asks nothing more and never blocks', async () => {
    mount(newDraft('city-skip'), SENTENCE);
    await flush();
    await click(CITY_QUESTION_COPY.skip);
    expect(openCard()).toBeNull();
    expect(draft().flow!.notSure).toContain('city');
    expect(draft().requirements!.city ?? null).toBeNull();
    expect(button(C['flow.make'])).not.toBeNull();
  });

  it('a city in the first sentence: the question is not asked', async () => {
    mount(newDraft('city-said'), `${SENTENCE}, in Gurgaon`);
    await flush();
    expect(openCard()).toBeNull();
    expect(draft().requirements!.city).toBe('Gurgaon');
    expect(draft().flow!.asked).not.toContain('city');
    expect(log().textContent).toContain('City: Gurgaon');
  });
});

describe('typedCityAnswer', () => {
  it('returns the reply and whether a city set matched', () => {
    const out = typedCityAnswer(emptyRequirements(), ' Pune ')!;
    expect(out.requirements.city).toBe('Pune');
    expect(out.matched).toBe(false);
    expect(out.reply).toBe(
      'We do not have checked rules for Pune yet, so we use the national guidance. Your local authority has the final word.',
    );
    expect(typedCityAnswer(emptyRequirements(), '<>')).toBeNull();
  });
});
