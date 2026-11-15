// @vitest-environment jsdom
import type { RequirementField } from '@tatva/contracts';
import { CITY_QUESTION_COPY, PLANNED_QUESTION_TEXT } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { assertNoAiWord, HONESTY_LABELS } from '../honesty';
import { CONV_COPY as C } from './copy';
import { ConversationScreen } from './ConversationScreen';
import { type ConversationDraft, newDraft, readDraft, writeDraft } from './draft-store';
import { QUESTION_CAP } from './requirement-flow';

/**
 * BF-021: ten scripted conversations, each a first sentence and the answers a person picks,
 * through the real screen (rule reader, flow, cards and the draft on this device). Each script
 * checks the questions asked in order, that none is asked twice, the final requirements, the
 * badges, and that "Make my designs" appears after at most four questions (or the flow is
 * blocked on the plot).
 */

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
function unmount() {
  act(() => root?.unmount());
  root = null;
  host?.remove();
}

const flush = () => act(async () => {});
const nameOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const buttons = () => [...host.querySelectorAll('button')];
const button = (name: string) => buttons().find((b) => nameOf(b) === name) ?? null;
const click = async (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`No button "${name}" in: ${buttons().map(nameOf).join(' | ')}`);
  act(() => b.click());
  await flush();
};
const log = () => host.querySelector('[role="log"]')!;
const tatvaMessages = () =>
  [...log().querySelectorAll(':scope > ol > li')].filter(
    (li) => li.firstElementChild?.textContent === 'Tatva',
  );
const openCard = () => host.querySelector('[data-open="true"]');
const openQuestion = () => openCard()?.querySelector('p')?.textContent ?? null;
const draft = () => readDraft()!;
const typeInto = (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(() => {
    const proto = el instanceof HTMLInputElement ? HTMLInputElement : HTMLTextAreaElement;
    Reflect.set(proto.prototype, 'value', text, el);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
/** "Type my answer", then the words, then "Use this answer". */
async function typeAnswer(words: string) {
  if (!openCard()!.querySelector('input')) await click(C['question.type']);
  typeInto(openCard()!.querySelector('input')!, words);
  act(() => openCard()!.querySelector('form')!.requestSubmit());
  await flush();
}
/** A new sentence in the message box. */
async function say(words: string) {
  typeInto(host.querySelector<HTMLTextAreaElement>('form textarea')!, words);
  act(() => host.querySelector<HTMLFormElement>('section > form')!.requestSubmit());
  await flush();
}
/** The badge of the latest understanding card line that starts with `text`. */
function badgeOf(text: string): string | null {
  const cards = [...log().querySelectorAll('ul')].filter((u) => u.querySelector('[data-badge]'));
  const card = cards.at(-1);
  const li = [...(card?.querySelectorAll('li') ?? [])].find((l) =>
    (l.firstElementChild?.textContent ?? '').startsWith(text),
  );
  return li?.children[1]?.textContent ?? null;
}

beforeEach(() => {
  installDom();
  window.localStorage.clear();
  onUpload.mockClear();
});
afterEach(() => unmount());

interface Script {
  sentence: string;
  /** Per question: an option label, "not sure", or typed words. */
  answers: ({ pick: string } | { notSure: true } | { type: string })[];
  asked: RequirementField[];
  check: (r: NonNullable<ConversationDraft['requirements']>) => void;
  badges: [string, string][];
}

const SCRIPTS: Script[] = [
  {
    sentence: 'I want a beautiful 3BHK house for my family',
    answers: [
      { pick: '30 x 40 ft' },
      { pick: 'Two floors (ground and first)' },
      { pick: 'No, design based on my other preferences' },
    ],
    asked: ['plot', 'floors', 'vastu_mode'],
    check: (r) => {
      expect(r.vastu_mode).toBe('off');
      expect(r.plot).toEqual({ width_mm: 9_144, depth_mm: 12_192 });
      expect(r.floors).toEqual({ count: 2, layout: 'g_plus' });
      expect(r.bedrooms).toBe(3);
      expect(r.sources.plot).toEqual({ kind: 'answered', quote: '30 x 40 ft' });
    },
    badges: [
      ['Bedrooms: 3', C['badge.said']],
      ['Plot: 30 ft x 40 ft', C['badge.said']],
      ['Kitchen: closed', C['badge.assumed']],
      ['Budget', C['badge.unknown']],
    ],
  },
  {
    sentence: 'A 2BHK flat with an open kitchen',
    answers: [{ pick: '20 x 30 ft' }, { notSure: true }],
    asked: ['plot', 'vastu_mode'],
    check: (r) => {
      // BF-193: "I'm not sure" leaves Vastu unknown (SD-26 fallback A: off for now).
      expect(r.vastu_mode).toBe('unknown');
      expect(r.home).toBe('apartment');
      expect(r.kitchen).toBe('open');
      expect(r.plot).toEqual({ width_mm: 6_096, depth_mm: 9_144 });
      expect(r.floors).toEqual({ count: 1, layout: 'single' });
      expect(r.sources.floors?.kind).toBe('assumed');
    },
    badges: [
      ['Kitchen: open', C['badge.said']],
      ['Floors: one', C['badge.assumed']],
      ['Bathrooms: 2', C['badge.assumed']],
    ],
  },
  {
    sentence: 'A two-floor house on a 30 by 40 feet plot, east facing',
    answers: [
      { pick: 'Two floors (ground and first)' },
      { pick: '3 bedrooms' },
      { pick: 'Yes, follow my Vastu preferences' },
      { pick: 'Use my front direction' },
    ],
    asked: ['floors', 'bedrooms', 'vastu_mode', 'north'],
    check: (r) => {
      expect(r.north).toEqual({ bearing_deg: 270, source: 'same_as_facing_assumed' });
      expect(r.facing).toBe('east');
      expect(r.floors?.count).toBe(2);
      expect(r.bedrooms).toBe(3);
      expect(r.sources.facing?.kind).toBe('said');
    },
    badges: [
      ['Front faces: east', C['badge.said']],
      ['Bedrooms: 3', C['badge.said']],
      ['Vastu: follow Vastu', C['badge.said']],
    ],
  },
  {
    sentence:
      'A 4BHK house with a bedroom for my parents on the ground floor and parking for one car',
    answers: [
      { pick: '40 x 60 ft' },
      { pick: 'Two floors (ground and first)' },
      { pick: 'No, design based on my other preferences' },
    ],
    asked: ['plot', 'floors', 'vastu_mode'],
    check: (r) => {
      expect(r.bedrooms).toBe(4);
      expect(r.parking_cars).toBe(1);
      expect(r.elder_bedroom_ground).toBe(true);
      expect(r.plot).toEqual({ width_mm: 12_192, depth_mm: 18_288 });
    },
    badges: [
      ['Parking: one car', C['badge.said']],
      ['Bedroom for elders on the ground floor: yes', C['badge.said']],
      ['Bathrooms: 4', C['badge.assumed']],
    ],
  },
  {
    sentence: 'Teen kamre ka ghar chahiye, ek pooja room bhi',
    answers: [{ pick: '30 x 50 ft' }, { pick: 'One floor' }, { notSure: true }],
    asked: ['plot', 'floors', 'vastu_mode'],
    check: (r) => {
      expect(r.bedrooms).toBe(3);
      expect(r.extras).toEqual(['pooja']);
      expect(r.floors).toEqual({ count: 1, layout: 'single' });
    },
    badges: [
      ['Bedrooms: 3', C['badge.said']],
      ['Extra rooms: pooja room', C['badge.said']],
      ['Type of home: independent house', C['badge.assumed']],
    ],
  },
  {
    sentence: '3BHK on 1200 sq ft plot as per vastu',
    answers: [
      { pick: '30 x 40 ft' },
      { pick: 'Two floors (ground and first)' },
      { pick: 'East' },
      { pick: 'Use my front direction' },
    ],
    asked: ['plot', 'floors', 'facing', 'north'],
    check: (r) => {
      expect(r.plot_area).toEqual({ value: 1_200, unit: 'sq_ft' });
      expect(r.plot).toEqual({ width_mm: 9_144, depth_mm: 12_192 });
      expect(r.vastu_mode).toBe('follow');
      expect(r.facing).toBe('east');
      expect(r.sources.facing).toEqual({ kind: 'answered', quote: 'East' });
    },
    badges: [
      ['Vastu: follow Vastu', C['badge.said']],
      ['Plot area: 1,200 sq ft', C['badge.said']],
      ['Front faces: east', C['badge.said']],
    ],
  },
  {
    sentence: 'Duplex villa 40 x 60 ft with home office',
    answers: [{ pick: '4 bedrooms' }, { pick: 'No, design based on my other preferences' }],
    asked: ['bedrooms', 'vastu_mode'],
    check: (r) => {
      expect(r.home).toBe('villa');
      expect(r.floors).toEqual({ count: 2, layout: 'duplex' });
      expect(r.extras).toContain('study');
      expect(r.bedrooms).toBe(4);
    },
    badges: [
      ['Floors: two (duplex)', C['badge.said']],
      ['Plot: 40 ft x 60 ft', C['badge.said']],
      ['Bedrooms: 4', C['badge.said']],
    ],
  },
  {
    sentence: '200 gaj plot, G+1, 4 bedrooms',
    answers: [{ type: '30 by 60 feet' }, { pick: 'No, design based on my other preferences' }],
    asked: ['plot', 'vastu_mode'],
    check: (r) => {
      expect(r.plot_area).toEqual({ value: 200, unit: 'gaj' });
      expect(r.plot).toEqual({ width_mm: 9_144, depth_mm: 18_288 });
      expect(r.sources.plot).toEqual({ kind: 'answered', quote: '30 by 60 feet' });
      expect(r.floors).toEqual({ count: 2, layout: 'g_plus' });
    },
    badges: [
      ['Plot: 30 ft x 60 ft', C['badge.said']],
      ['Plot area: 200 gaj', C['badge.said']],
      ['Floors: two (ground and first)', C['badge.said']],
    ],
  },
  {
    sentence: 'Small house 20 by 30 feet, no vastu',
    answers: [{ notSure: true }, { pick: '2 bedrooms' }],
    asked: ['floors', 'bedrooms'],
    check: (r) => {
      expect(r.vastu_mode).toBe('off');
      expect(r.floors).toEqual({ count: 1, layout: 'single' });
      expect(r.sources.floors).toEqual({ kind: 'assumed', quote: null });
      expect(r.bedrooms).toBe(2);
    },
    badges: [
      ['Vastu: no Vastu', C['badge.said']],
      ['Plot: 20 ft x 30 ft', C['badge.said']],
    ],
  },
  {
    sentence: 'मुझे 2 बेडरूम का घर चाहिए, पूर्व मुखी',
    answers: [
      { pick: '30 x 40 ft' },
      { pick: 'One floor' },
      { pick: '2 bedrooms' },
      { pick: 'No, design based on my other preferences' },
    ],
    asked: ['plot', 'floors', 'bedrooms', 'vastu_mode'],
    check: (r) => {
      expect(r.facing).toBe('east');
      expect(r.sources.facing).toEqual({ kind: 'said', quote: 'पूर्व मुखी' });
      expect(r.bedrooms).toBe(2);
    },
    badges: [
      ['Front faces: east', C['badge.said']],
      ['Bedrooms: 2', C['badge.said']],
    ],
  },
];

describe('ten scripted conversations (BF-021 section 15)', () => {
  SCRIPTS.forEach((s, n) => {
    it(`script ${n + 1}: "${s.sentence}"`, async () => {
      mount(newDraft(`script${n + 1}`), s.sentence);
      await flush();
      expect(log().textContent).toContain(s.sentence);
      expect(tatvaMessages()[0]!.textContent).toContain(C['understanding.title']);

      const asked: string[] = [];
      for (const a of s.answers) {
        const q = openQuestion();
        expect(q, 'a question is open').not.toBeNull();
        asked.push(q!);
        expect(button(C['flow.make'])).toBeNull();
        if ('pick' in a) await click(a.pick);
        else if ('notSure' in a) await click(C['question.not_sure']);
        else await typeAnswer(a.type);
      }
      // BF-121: the optional city question may follow; "Make my designs" is offered anyway.
      const cityOpen = openQuestion() === CITY_QUESTION_COPY.text;
      if (!cityOpen) expect(openCard()).toBeNull();
      else expect(asked.length).toBeLessThan(QUESTION_CAP);
      expect(draft().flow!.asked.filter((f) => f !== 'city')).toEqual(s.asked);
      expect(draft().flow!.asked.filter((f) => f === 'city')).toHaveLength(cityOpen ? 1 : 0);
      expect(new Set(asked).size).toBe(asked.length);
      expect(asked.length).toBeLessThanOrEqual(QUESTION_CAP);
      expect(log().textContent).toContain(C['flow.ready']);
      expect(button(C['flow.make'])).not.toBeNull();

      // The confirm step: the full card and the interim line (D-BF-0211).
      await click(C['flow.make']);
      expect(log().textContent).toContain(C['flow.confirm_interim']);
      expect(button(C['flow.make'])).toBeNull();
      s.check(draft().requirements!);
      for (const [line, badge] of s.badges) expect(badgeOf(line), line).toBe(badge);

      // Every Tatva message carries the rule label, and no "AI" word appears outside it.
      for (const m of tatvaMessages()) expect(m.textContent).toContain(HONESTY_LABELS.ruleReader);
      assertNoAiWord(host.textContent ?? '');
      expect(host.querySelector('section')!.getAttribute('data-status')).toBe('confirming');
    });
  });

  it('script 8 first says it could not read an area as an answer, and stays open', async () => {
    mount(newDraft('gaj'), '200 gaj plot, G+1, 4 bedrooms');
    await flush();
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.plotGaj);
    await typeAnswer('about 200 gaj');
    expect(openCard()!.textContent).toContain(C['question.type_error']);
    expect(draft().requirements!.plot).toBeNull();
    await typeAnswer('30 by 60 feet');
    // BF-193: the plot card closed; the Vastu question is the next card.
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.vastu);
    expect(draft().requirements!.plot).toEqual({ width_mm: 9_144, depth_mm: 18_288 });
  });
});

describe('the flow in the conversation', () => {
  it('asks no more than four questions, then offers "Make my designs"', async () => {
    mount(newDraft('cap'), 'A house with parking. I want lots of morning sunlight');
    await flush();
    for (const pick of ['30 x 40 ft', 'One floor', '2 bedrooms', 'One car']) await click(pick);
    expect(draft().flow!.questionsAsked).toBe(4);
    expect(draft().flow!.asked).toEqual(['plot', 'floors', 'bedrooms', 'parking_cars']);
    expect(openCard()).toBeNull();
    expect(button(C['flow.make'])).not.toBeNull();
    expect(draft().requirements!.facing).toBeNull();
    // Facing is never assumed: it stays "Not known yet" on the card.
    expect(badgeOf('Front faces')).toBe(C['badge.unknown']);
    // BF-193: the Vastu question did not fit the budget, so it is a chip line instead.
    expect(host.querySelector('[data-testid="vastu-chip-line"]')!.textContent).toContain(
      'Vastu: not chosen yet',
    );
  });

  it('"I\'m not sure" to the plot blocks, offers upload, and the size typed later unblocks it', async () => {
    mount(newDraft('blocked'), 'A 3BHK house');
    await flush();
    await click(C['question.not_sure']);
    expect(log().textContent).toContain(PLANNED_QUESTION_TEXT.plotNotSure);
    expect(button(C['flow.make'])).toBeNull();
    await click(C['flow.upload']);
    expect(onUpload).toHaveBeenCalledTimes(1);
    await click(C['flow.type_later']);
    expect(button(C['flow.upload'])).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('form textarea'));
    expect(draft().requirements!.plot).toBeNull();
    await say('30 by 40 feet');
    expect(draft().requirements!.plot).toEqual({ width_mm: 9_144, depth_mm: 12_192 });
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.floors);
    await click('One floor');
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.vastu);
    await click('No, design based on my other preferences');
    expect(button(C['flow.make'])).not.toBeNull();
  });

  it('a new sentence fills the open question, which closes and is not asked again', async () => {
    mount(newDraft('sentence'), 'A 3BHK house');
    await flush();
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.plot);
    await say('The plot is 30 by 40 feet and I want two floors, no vastu');
    // BF-121: the optional city question follows the essentials.
    expect(openQuestion()).toBe(CITY_QUESTION_COPY.text);
    expect(draft().flow!.asked).toEqual(['plot', 'city']);
    expect(draft().requirements!.sources.plot?.kind).toBe('said');
    expect(button(C['flow.make'])).not.toBeNull();
    // The earlier card is read-only and shows what was said.
    expect(log().textContent).toContain(fillAnswer('30 by 40 feet'));
  });

  it('a sentence that does not fill the open question leaves it open', async () => {
    mount(newDraft('stays'), 'A 3BHK house');
    await flush();
    await say('with a pooja room');
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.plot);
    expect(draft().flow!.questionsAsked).toBe(1);
  });

  it('an earlier card is read-only and shows the chosen answer; focus moves to the question', async () => {
    mount(newDraft('readonly'), 'I want a beautiful 3BHK house for my family');
    await flush();
    expect(document.activeElement?.textContent).toBe(PLANNED_QUESTION_TEXT.plot);
    const group = openCard()!.querySelector('[role="group"]')!;
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)!.textContent).toBe(
      PLANNED_QUESTION_TEXT.plot,
    );
    await click('30 x 40 ft');
    expect(log().textContent).toContain(fillAnswer('30 x 40 ft'));
    expect(document.activeElement?.textContent).toBe(PLANNED_QUESTION_TEXT.floors);
    await click(C['question.not_sure']);
    expect(log().textContent).toContain('Tatva assumed: one floor, you can change this');
  });

  it('a reload resumes at the same question', async () => {
    mount(newDraft('reload'), 'I want a beautiful 3BHK house for my family');
    await flush();
    await click('30 x 40 ft');
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.floors);
    unmount();
    mount(readDraft()!, null);
    await flush();
    expect(openQuestion()).toBe(PLANNED_QUESTION_TEXT.floors);
    expect(tatvaMessages()).toHaveLength(3);
    await click('Two floors (ground and first)');
    await click('No, design based on my other preferences');
    expect(draft().flow!.asked).toEqual(['plot', 'floors', 'vastu_mode', 'city']);
    expect(button(C['flow.make'])).not.toBeNull();
    await click(C['flow.make']);
    expect(log().textContent).toContain(C['flow.confirm_interim']);
  });

  it('an option that cannot be used leaves the requirements unchanged', async () => {
    const at = '2026-11-14T10:00:00.000Z';
    const d: ConversationDraft = {
      ...newDraft('badoption'),
      requirements: null,
      conversation: {
        turns: [
          { id: 'p1', at, from: 'person', text: 'A house' },
          {
            id: 't1',
            at,
            from: 'tatva',
            text: PLANNED_QUESTION_TEXT.bedrooms,
            result: {
              kind: 'question',
              reader: 'rule',
              question: PLANNED_QUESTION_TEXT.bedrooms,
              slot: 'bedrooms',
              // No quote: `applyRequirementPatch` drops it.
              options: [
                { id: 'bedrooms-3', label: '3 bedrooms', patch: { bedrooms: 3, quotes: [] } },
              ],
            },
          },
        ],
      },
      flow: {
        asked: ['bedrooms'],
        notSure: [],
        pending: [],
        questionsAsked: 1,
        open: 'bedrooms',
        readySaid: false,
        confirmed: false,
      },
    };
    expect(writeDraft(d)).toBe(true);
    mount(readDraft()!, null);
    await click('3 bedrooms');
    expect(openCard()!.textContent).toContain(C['question.option_error']);
    expect(readDraft()!.requirements).toBeNull();
  });

  it('the cards are lists with text badges, and the pictures are decorative', async () => {
    mount(newDraft('a11y'), '3BHK on 1200 sq ft plot as per vastu');
    await flush();
    const card = log().querySelector('ul li[data-badge]')!.parentElement!;
    expect(card.tagName).toBe('UL');
    for (const li of card.querySelectorAll('li'))
      expect([C['badge.said'], C['badge.assumed'], C['badge.unknown']]).toContain(
        li.children[1]!.textContent,
      );
    const options = openCard()!.querySelectorAll('[role="group"] button');
    expect(options.length).toBeGreaterThan(0);
    expect(options.length).toBeLessThanOrEqual(4);
    for (const o of options) {
      expect(o.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
      expect(nameOf(o)).toMatch(/^\d+ x \d+ ft$/);
    }
    expect(log().textContent).toContain('You said your plot is 1,200 sq ft.');
    // A "You said" line shows the quote in smaller text.
    expect(log().textContent).toContain('From your words: "1200 sq ft"');
  });
});

const fillAnswer = (a: string) => C['question.your_answer'].replace('{answer}', a);
