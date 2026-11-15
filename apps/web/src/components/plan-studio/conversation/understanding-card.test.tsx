// @vitest-environment jsdom
import type { RequirementField } from '@tatva/contracts';
import { PLANNED_QUESTION_TEXT } from '@tatva/design';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { assertNoAiWord } from '../honesty';
import { CONV_COPY as C, fill } from './copy';
import { ConversationScreen } from './ConversationScreen';
import { type ConversationDraft, newDraft, readDraft } from './draft-store';
import { startRequirements } from './interpret';
import { plotBounds, plotError, setRequirementCall } from './LineEditor';
import { applyEdit, emptyFlow, flowState, nextStep } from './requirement-flow';
import { Harness, turnsFor } from './test-fixtures';
import { lineName } from './understanding';

/**
 * BF-032: the editable understanding card ("Here is what I understood") at the confirm step,
 * through the real screen: every line's editor saves as "You said", Cancel keeps the value, one
 * badge per line, an edited field is never asked again, a Vastu edit adds the facing question once
 * within the cap, the button waits for the plot, and the plot limits are worked out in code.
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
        confirmGenerates
      />,
    ),
  );
}
function mountNode(node: ReactNode) {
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

const flush = () => act(async () => {});
const nameOf = (el: Element) =>
  el.getAttribute('aria-label') ?? (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const buttons = () => [...host.querySelectorAll('button')];
const button = (name: string) => buttons().find((b) => nameOf(b) === name) ?? null;
const click = async (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`No button "${name}" in: ${buttons().map(nameOf).join(' | ')}`);
  act(() => b.click());
  await flush();
};
const draft = () => readDraft()!;
const typeInto = (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(() => {
    const proto = el instanceof HTMLInputElement ? HTMLInputElement : HTMLTextAreaElement;
    Reflect.set(proto.prototype, 'value', text, el);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const editor = () => host.querySelector<HTMLFormElement>('li form')!;
const radio = async (label: string) => {
  const l = [...editor().querySelectorAll('label')].find((x) => x.textContent === label);
  if (!l) throw new Error(`No option "${label}"`);
  act(() => l.querySelector('input')!.click());
  await flush();
};
const save = async () => {
  act(() => editor().requestSubmit());
  await flush();
};
/** The live card: the last card list in the log. */
const card = () =>
  [...host.querySelectorAll('[role="log"] ul')]
    .filter((u) => u.querySelector('[data-badge]'))
    .at(-1)!;
const lineOf = (text: string) =>
  [...card().querySelectorAll(':scope > li')].find((l) =>
    (l.firstElementChild?.textContent ?? '').startsWith(text),
  ) ?? null;
const badgeOf = (text: string) => lineOf(text)?.children[1]?.textContent ?? null;
const BADGES: string[] = [C['badge.said'], C['badge.assumed'], C['badge.unknown']];
const changeName = (f: RequirementField) =>
  fill(C['understanding.edit_aria'], { field: lineName(f) });
const addName = (f: RequirementField) => fill(C['understanding.add_aria'], { field: lineName(f) });
/** "Change" or "Add" for a field, whichever the line has. */
const openEditor = async (f: RequirementField) => {
  await click(button(changeName(f)) ? changeName(f) : addName(f));
};

/** Script 1 of BF-021 to the confirm card. */
async function toConfirmCard() {
  mount(newDraft('confirm'), 'I want a beautiful 3BHK house for my family');
  await flush();
  await click('30 x 40 ft');
  await click('Two floors (ground and first)');
  // BF-193: the Vastu question, skipped ("I'm not sure"), so Vastu stays not known.
  await click(C['question.not_sure']);
  await click(C['flow.make']);
  expect(button(C['understanding.go'])).not.toBeNull();
}

beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => unmount());

describe('editing each line (BF-032 requirement 2)', () => {
  const EDITS: {
    field: RequirementField;
    act: () => Promise<void>;
    line: string;
    check: (r: NonNullable<ConversationDraft['requirements']>) => void;
  }[] = [
    {
      field: 'plot',
      act: () => {
        const [w, d] = editor().querySelectorAll('input');
        typeInto(w!, '30');
        typeInto(d!, '50');
        return Promise.resolve();
      },
      line: 'Plot: 30 ft x 50 ft',
      check: (r) => expect(r.plot).toEqual({ width_mm: 9_144, depth_mm: 15_240 }),
    },
    {
      field: 'floors',
      act: () => radio(C['edit.floors_3']),
      line: 'Floors: three (ground and two more)',
      check: (r) => expect(r.floors).toEqual({ count: 3, layout: 'g_plus' }),
    },
    {
      field: 'bedrooms',
      act: () => click(fill(C['edit.more'], { what: 'bedrooms' })),
      line: 'Bedrooms: 4',
      check: (r) => expect(r.bedrooms).toBe(4),
    },
    {
      field: 'bathrooms',
      act: async () => {
        await click(fill(C['edit.fewer'], { what: 'bathrooms' }));
        await click(fill(C['edit.more'], { what: 'attached bathrooms' }));
      },
      line: 'Bathrooms: 2 (1 attached)',
      check: (r) => {
        expect(r.bathrooms).toBe(2);
        expect(r.attached_baths).toBe(1);
        expect(r.sources.attached_baths?.kind).toBe('said');
      },
    },
    {
      field: 'kitchen',
      act: () => radio(C['edit.kitchen_open']),
      line: 'Kitchen: open',
      check: (r) => expect(r.kitchen).toBe('open'),
    },
    {
      field: 'extras',
      act: () => radio(C['edit.extra_study']),
      line: 'Extra rooms: study',
      check: (r) => expect(r.extras).toEqual(['study']),
    },
    {
      field: 'parking_cars',
      act: () => radio(C['edit.parking_2']),
      line: 'Parking: two cars',
      check: (r) => expect(r.parking_cars).toBe(2),
    },
    {
      field: 'elder_bedroom_ground',
      act: () => radio(C['edit.yes']),
      line: 'Bedroom for elders on the ground floor: yes',
      check: (r) => expect(r.elder_bedroom_ground).toBe(true),
    },
    {
      field: 'facing',
      act: () => radio(C['edit.south']),
      line: 'Front faces: south',
      check: (r) => expect(r.facing).toBe('south'),
    },
    {
      field: 'vastu_mode',
      act: () => radio(C['vastu.answer_no']),
      line: 'Vastu: no Vastu',
      check: (r) => expect(r.vastu_mode).toBe('off'),
    },
    {
      field: 'budget',
      act: () => radio(C['edit.budget_comfort']),
      line: 'Budget: comfort',
      check: (r) => expect(r.budget).toBe('comfort'),
    },
    {
      field: 'units',
      act: () => radio(C['edit.units_metric']),
      line: 'Sizes in: metres',
      check: (r) => expect(r.units).toBe('metric'),
    },
    {
      field: 'wishes',
      act: () => {
        typeInto(editor().querySelector('input')!, 'Lots of morning light');
        return Promise.resolve();
      },
      line: 'Your wishes: Lots of morning light',
      check: (r) => expect(r.wishes).toEqual(['Lots of morning light']),
    },
  ];

  for (const e of EDITS) {
    it(`${e.field}: saves, shows "You said", is added to the asked list`, async () => {
      await toConfirmCard();
      await openEditor(e.field);
      expect(editor()).not.toBeNull();
      // Focus moves into the editor.
      expect(editor().contains(document.activeElement)).toBe(true);
      await e.act();
      await save();
      expect(host.querySelector('li form')).toBeNull();
      expect(badgeOf(e.line), e.line).toBe(C['badge.said']);
      e.check(draft().requirements!);
      expect(draft().requirements!.sources[e.field]?.kind).toBe('said');
      expect(draft().flow!.asked).toContain(e.field);
      // Focus is back on the line's button, now "Change".
      expect(nameOf(document.activeElement!)).toBe(changeName(e.field));
      assertNoAiWord(host.textContent ?? '');
    });
  }

  it('Cancel leaves the value and returns focus to the button', async () => {
    await toConfirmCard();
    await click(changeName('plot'));
    const [w] = editor().querySelectorAll('input');
    typeInto(w!, '45');
    await click(C['common.cancel']);
    expect(host.querySelector('li form')).toBeNull();
    expect(draft().requirements!.plot).toEqual({ width_mm: 9_144, depth_mm: 12_192 });
    expect(badgeOf('Plot: 30 ft x 40 ft')).toBe(C['badge.said']);
    expect(nameOf(document.activeElement!)).toBe(changeName('plot'));
  });

  it('one editor at a time; the other lines stay read-only', async () => {
    await toConfirmCard();
    await click(changeName('kitchen'));
    expect(button(changeName('plot'))!.disabled).toBe(true);
    expect(button(changeName('kitchen'))!.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelectorAll('li form')).toHaveLength(1);
  });

  it('each line shows exactly one badge, as text; unknown lines offer "Add"', async () => {
    await toConfirmCard();
    for (const li of card().querySelectorAll(':scope > li')) {
      const badges = [...li.querySelectorAll('span')].filter((s) =>
        BADGES.includes(s.textContent ?? ''),
      );
      expect(badges, li.textContent ?? '').toHaveLength(1);
      if (li.getAttribute('data-badge') === 'unknown')
        expect(li.querySelector('button')?.textContent).toBe(C['understanding.add_value']);
    }
    expect(badgeOf('Budget')).toBe(C['badge.unknown']);
    expect(button(addName('budget'))).not.toBeNull();
  });

  it('a change the engine cannot keep is not saved and says so by the line', async () => {
    await toConfirmCard();
    await openEditor('bathrooms');
    await click(fill(C['edit.more'], { what: 'attached bathrooms' }));
    await click(fill(C['edit.more'], { what: 'attached bathrooms' }));
    await click(fill(C['edit.more'], { what: 'attached bathrooms' }));
    await save();
    expect(draft().requirements!.attached_baths).toBe(3);
    await click(changeName('bedrooms'));
    await click(fill(C['edit.fewer'], { what: 'bedrooms' }));
    await save();
    // Two bedrooms cannot have three attached bathrooms: unchanged, inline error.
    expect(draft().requirements!.bedrooms).toBe(3);
    const alert = editor().querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(C['understanding.edit_invalid']);
  });
});

describe('the plot editor (BF-032 requirement 2, D-BF-0323)', () => {
  it('the limits are worked out from the millimetre limits, never typed', () => {
    const ft = { min: Math.ceil(3_000 / 304.8), max: Math.floor(60_000 / 304.8) };
    expect(plotBounds('imperial')).toEqual(ft);
    expect(plotError('imperial')).toBe(
      fill(C['understanding.plot_error_ft'], { min: String(ft.min), max: String(ft.max) }),
    );
    expect(plotBounds('metric')).toEqual({ min: 3, max: 60 });
  });

  it('a size out of bounds is an inline error linked to the inputs, and is not saved', async () => {
    await toConfirmCard();
    await click(changeName('plot'));
    const [w, d] = editor().querySelectorAll('input');
    expect(w!.getAttribute('inputmode')).toBe('decimal');
    typeInto(w!, '5');
    typeInto(d!, '40');
    await save();
    const alert = editor().querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe(plotError('imperial'));
    expect(w!.getAttribute('aria-invalid')).toBe('true');
    expect(w!.getAttribute('aria-describedby')).toContain(alert.id);
    expect(draft().requirements!.plot).toEqual({ width_mm: 9_144, depth_mm: 12_192 });
    typeInto(w!, 'not a size');
    await save();
    expect(editor().querySelector('[role="alert"]')!.textContent).toBe(plotError('imperial'));
  });
});

describe('questions after an edit (BF-032 requirement 5)', () => {
  it('an edited field is never asked again', () => {
    const req = startRequirements();
    const call = setRequirementCall(
      { bedrooms: 3 },
      { bedrooms: fill(C['value.bedrooms'], { n: '3' }) },
    );
    const out = applyEdit(req, emptyFlow(), call);
    expect(out.flow.asked).toContain('bedrooms');
    // Even "Not known yet" again (facing "Not sure") is never asked after an edit.
    const facing = applyEdit(
      out.requirements,
      out.flow,
      setRequirementCall({ facing: null }, { facing: C['edit.not_sure'] }),
    );
    expect(facing.flow.asked).toContain('facing');
    const plotted = applyEdit(
      facing.requirements,
      facing.flow,
      setRequirementCall(
        { plot: { width_mm: 9_144, depth_mm: 12_192 }, vastu_mode: 'follow' },
        { plot: '30 ft x 40 ft', vastu_mode: C['vastu.answer_follow'] },
      ),
    );
    expect(plotted.askFacing).toBe(false);
    const step = nextStep(flowState(plotted.requirements, plotted.flow));
    expect(
      step.kind === 'question' && ['bedrooms', 'facing', 'plot'].includes(step.question.field),
    ).toBe(false);
  });

  it('Vastu to follow asks the facing question once, then not again', async () => {
    await toConfirmCard();
    await click(addName('vastu_mode'));
    await radio(C['vastu.answer_follow']);
    await save();
    const open = host.querySelector('[data-open="true"] p');
    expect(open?.textContent).toBe(PLANNED_QUESTION_TEXT.facing);
    expect(draft().flow!.questionsAsked).toBe(4);
    await click('East');
    expect(draft().requirements!.facing).toBe('east');
    await click(C['flow.make']);
    await click(changeName('vastu_mode'));
    await radio(C['vastu.answer_practical']);
    await save();
    expect(host.querySelector('[data-open="true"]')).toBeNull();
    expect(draft().flow!.asked.filter((f) => f === 'facing')).toHaveLength(1);
  });

  it('with the four questions used, a Vastu edit asks nothing and the facing stays unknown', async () => {
    mount(newDraft('cap'), 'A house with parking. I want lots of morning sunlight');
    await flush();
    for (const pick of ['30 x 40 ft', 'One floor', '2 bedrooms', 'One car']) await click(pick);
    await click(C['flow.make']);
    await click(addName('vastu_mode'));
    await radio(C['vastu.answer_practical']);
    await save();
    expect(host.querySelector('[data-open="true"]')).toBeNull();
    expect(badgeOf('Front faces')).toBe(C['badge.unknown']);
    expect(badgeOf('Vastu: consider Vastu where practical')).toBe(C['badge.said']);
  });
});

describe('"Looks right, make my designs" (BF-032 requirement 6)', () => {
  it('without a plot it is disabled, says why, and moves focus to the plot line', async () => {
    mountNode(
      <Harness
        initial={turnsFor('requirements')}
        initialState={{ status: 'confirming', errorFrom: null, seq: 1 }}
        onConfirm={() => Promise.resolve('generated')}
        confirmGenerates
        flow={{ ...emptyFlow(), confirmed: true, readySaid: true }}
      />,
    );
    const go = button(C['understanding.go'])!;
    expect(go.getAttribute('aria-disabled')).toBe('true');
    expect(host.textContent).toContain(C['understanding.needs_plot']);
    expect(document.getElementById(go.getAttribute('aria-describedby')!)!.textContent).toBe(
      C['understanding.needs_plot'],
    );
    act(() => go.click());
    await flush();
    expect(nameOf(document.activeElement!)).toBe(addName('plot'));
    expect(host.querySelector('section')!.getAttribute('data-status')).toBe('confirming');
  });

  it('with the plot it starts generating and says so in words', async () => {
    let settle!: (o: 'generated') => void;
    mountNode(
      <Harness
        initial={turnsFor('requirements')}
        initialState={{ status: 'confirming', errorFrom: null, seq: 1 }}
        onConfirm={() => new Promise((r) => (settle = r))}
        confirmGenerates
        flow={{ ...emptyFlow(), confirmed: true, readySaid: true }}
        requirements={{ ...startRequirements(), plot: { width_mm: 9_144, depth_mm: 12_192 } }}
      />,
    );
    await click(C['understanding.go']);
    expect(host.querySelector('section')!.getAttribute('data-status')).toBe('generating');
    expect(host.querySelector('[role="status"]')!.textContent).toContain(
      C['understanding.generating'],
    );
    assertNoAiWord(host.textContent ?? '');
    await act(async () => {
      settle('generated');
      await Promise.resolve();
    });
    expect(host.querySelector('section')!.getAttribute('data-status')).toBe('ready');
  });

  it('no layouts: the explanation is a Tatva message and the card stays editable', async () => {
    mountNode(
      <Harness
        initial={turnsFor('requirements')}
        initialState={{ status: 'confirming', errorFrom: null, seq: 1 }}
        onConfirm={() => Promise.resolve({ no_layouts: 'The plot is too small for these rooms.' })}
        confirmGenerates
        flow={{ ...emptyFlow(), confirmed: true, readySaid: true }}
        requirements={{ ...startRequirements(), plot: { width_mm: 3_000, depth_mm: 3_000 } }}
      />,
    );
    await click(C['understanding.go']);
    expect(host.querySelector('[role="log"]')!.textContent).toContain(
      'The plot is too small for these rooms.',
    );
    expect(host.querySelector('section')!.getAttribute('data-status')).toBe('confirming');
    expect(button(changeName('plot'))).not.toBeNull();
    expect(button(C['understanding.go'])!.getAttribute('aria-disabled')).toBeNull();
  });
});
