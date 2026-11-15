// @vitest-environment jsdom
import { PlanBrief, type RequirementField } from '@tatva/contracts';
import { generateHome } from '@tatva/design';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { CONV_COPY as C } from './copy';
import { ConversationScreen } from './ConversationScreen';
import { newDraft, readDraft } from './draft-store';
import { designBrief, noLayoutsText, startDesigns } from './generate-from-requirements';
import { startRequirements } from './interpret';

/**
 * BF-032 (D-BF-0320): the requirements of BF-021's ten scripted conversations, after their answers,
 * map to a valid `PlanBrief` with the expected `assumed` list (the fields Tatva filled from the
 * defaults), and the layouts come from `generateHome`.
 */

let root: Root | null = null;
let host: HTMLElement;
const flush = () => act(async () => {});
const nameOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const click = async (name: string) => {
  const b = [...host.querySelectorAll('button')].find((x) => nameOf(x) === name);
  if (!b) throw new Error(`No button "${name}"`);
  act(() => b.click());
  await flush();
};
const openCard = () => host.querySelector('[data-open="true"]')!;
async function typeAnswer(words: string) {
  if (!openCard().querySelector('input')) await click(C['question.type']);
  const el = openCard().querySelector('input')!;
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', words, el);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => openCard().querySelector('form')!.requestSubmit());
  await flush();
}

beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});

type Answer = { pick: string } | { notSure: true } | { type: string };
const SCRIPTS: {
  sentence: string;
  answers: Answer[];
  assumed: RequirementField[];
  floors: number;
}[] = [
  {
    sentence: 'I want a beautiful 3BHK house for my family',
    answers: [{ pick: '30 x 40 ft' }, { pick: 'Two floors (ground and first)' }],
    assumed: ['floors'],
    floors: 2,
  },
  {
    sentence: 'A 2BHK flat with an open kitchen',
    answers: [{ pick: '20 x 30 ft' }],
    assumed: [],
    floors: 1,
  },
  {
    sentence: 'A two-floor house on a 30 by 40 feet plot, east facing',
    answers: [{ pick: 'Two floors (ground and first)' }, { pick: '3 bedrooms' }],
    assumed: ['floors'],
    floors: 2,
  },
  {
    sentence:
      'A 4BHK house with a bedroom for my parents on the ground floor and parking for one car',
    answers: [{ pick: '40 x 60 ft' }, { pick: 'Two floors (ground and first)' }],
    assumed: ['floors'],
    floors: 2,
  },
  {
    sentence: 'Teen kamre ka ghar chahiye, ek pooja room bhi',
    answers: [{ pick: '30 x 50 ft' }, { pick: 'One floor' }],
    assumed: [],
    floors: 1,
  },
  {
    sentence: '3BHK on 1200 sq ft plot as per vastu',
    answers: [{ pick: '30 x 40 ft' }, { pick: 'Two floors (ground and first)' }, { pick: 'East' }],
    assumed: ['floors'],
    floors: 2,
  },
  {
    sentence: 'Duplex villa 40 x 60 ft with home office',
    answers: [{ pick: '4 bedrooms' }],
    assumed: ['floors'],
    floors: 2,
  },
  {
    sentence: '200 gaj plot, G+1, 4 bedrooms',
    answers: [{ type: '30 by 60 feet' }],
    assumed: ['floors'],
    floors: 2,
  },
  {
    sentence: 'Small house 20 by 30 feet, no vastu',
    answers: [{ notSure: true }, { pick: '2 bedrooms' }],
    assumed: [],
    floors: 1,
  },
  {
    sentence: 'मुझे 2 बेडरूम का घर चाहिए, पूर्व मुखी',
    answers: [{ pick: '30 x 40 ft' }, { pick: 'One floor' }, { pick: '2 bedrooms' }],
    assumed: [],
    floors: 1,
  },
];

describe('requirements to a brief for the ten BF-021 scripts (D-BF-0320)', () => {
  SCRIPTS.forEach((s, n) => {
    it(`script ${n + 1}: "${s.sentence}"`, async () => {
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      act(() =>
        root!.render(
          createElement(ConversationScreen, {
            draft: newDraft(`map${n + 1}`),
            initialText: s.sentence,
            mode: 'simple',
            onBack: () => {},
            onConfirm: () => Promise.resolve('cancelled' as const),
          }),
        ),
      );
      await flush();
      for (const a of s.answers) {
        if ('pick' in a) await click(a.pick);
        else if ('notSure' in a) await click(C['question.not_sure']);
        else await typeAnswer(a.type);
      }
      const req = readDraft()!.requirements!;
      const b = designBrief(req);
      expect(b.ok).toBe(true);
      if (!b.ok) return;
      expect(PlanBrief.safeParse(b.brief).success).toBe(true);
      expect([...b.assumed].sort()).toEqual([...s.assumed].sort());
      expect(b.brief.plot_width_mm).toBe(req.plot!.width_mm);
      expect(b.brief.floors?.length ?? 1).toBe(s.floors);
      if (req.bedrooms !== null && s.floors === 1) expect(b.brief.bedrooms).toBe(req.bedrooms);
      expect(b.brief.vastu).toBe(req.vastu_mode === 'follow' || req.vastu_mode === 'practical');
    });
  });
});

describe('startDesigns', () => {
  const plotted = {
    ...startRequirements(),
    plot: { width_mm: 9_144, depth_mm: 12_192 },
    bedrooms: 2,
    sources: {
      plot: { kind: 'said' as const, quote: '30 by 40 feet' },
      bedrooms: { kind: 'said' as const, quote: '2 bedrooms' },
    },
  };

  it('asks for the plot when it is missing and makes nothing', () => {
    expect(startDesigns(startRequirements(), 'v2')).toEqual({ ok: false, needs: ['plot'] });
  });

  it('gives the same layouts as generateHome for the same brief, with the stages', () => {
    const stages: string[] = [];
    const made = startDesigns(plotted, 'v2', (s) => stages.push(s));
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.home.ok).toBe(true);
    const direct = generateHome(made.brief, null, { engine: 'v2' });
    if (!made.home.ok || !direct.ok) throw new Error('no layouts');
    expect(made.home.options.map((o) => o.key)).toEqual(direct.options.map((o) => o.key));
    expect(stages.length).toBeGreaterThan(0);
  });

  it('no layouts: the explanation in the wizard words', () => {
    const tiny = { ...plotted, plot: { width_mm: 3_000, depth_mm: 3_000 }, bedrooms: 4 };
    const made = startDesigns(tiny, 'v2');
    expect(made.ok).toBe(true);
    if (!made.ok || made.home.ok) throw new Error('expected a refusal');
    const text = noLayoutsText(made.home);
    expect(text.length).toBeGreaterThan(10);
    expect(text).toContain(made.home.reason ?? '');
  });
});
