// @vitest-environment jsdom
import {
  VASTU_NO_DIRECTION_TEXT,
  type VastuCardData,
  vastuSectionView,
  vastuWordingOk,
} from '@tatva/design';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertNoAiWord } from './honesty';
import { VASTU_ALTERNATIVE_BUTTON, VastuCard } from './VastuCard';
import { VastuSection } from './VastuSection';
import { vastuTestPlan } from './vastu-test-utils';

/** BF-193: Vastu cards and the Vastu section (requirements 7, 8, 9; D-BF-1932, D-BF-1933). */

let root: Root | null = null;
let host: HTMLElement;
function mount(node: ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});
const text = () => (host.textContent ?? '').replace(/\s+/g, ' ');
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === name) ?? null;

describe('VastuCard', () => {
  it('each status shows its word with an icon; tradition, source and edition are shown', () => {
    const view = vastuSectionView(
      vastuTestPlan([
        // BF-195: the north (the north-west now matches the kitchen rule).
        ['Kitchen', 'kitchen', 'n'],
        ['Master bedroom', 'master_bedroom', 'sw'],
        ['Pooja', 'pooja', 'ne'],
      ]),
    );
    mount(
      <>
        {view.cards.map((c) => (
          <VastuCard key={c.key} card={c} />
        ))}
      </>,
    );
    const cards = host.querySelectorAll('[data-testid="vastu-card"]');
    // The three defaults and VR-ROOM-06 (kitchen away from the north-east and south-west).
    expect(cards).toHaveLength(4);
    expect(text()).toContain('Does not match');
    expect(text()).toContain('Matches');
    for (const c of cards) {
      expect(c.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(c.textContent).toContain('Tradition used: Popular practice from dated guides');
      expect(c.textContent).toMatch(/Source: .+, .+/);
    }
    expect(text()).toContain('Your kitchen is mostly in the north.');
    // BF-195 (D-BF-1952): older texts that differ are notes on the card.
    expect(host.querySelector('[data-testid="vastu-note"]')!.textContent).toMatch(
      /^Some older texts place the kitchen in the north or north-east/,
    );
  });

  it('"Show on plan" hands back the card (room and zone)', () => {
    const view = vastuSectionView(vastuTestPlan());
    const onShow = vi.fn<(card: VastuCardData) => void>();
    mount(<VastuCard card={view.cards[0]!} onShowOnPlan={onShow} />);
    act(() => button('Show on plan')!.click());
    expect(onShow).toHaveBeenCalledWith(
      expect.objectContaining({ zone: 'se', rule_id: 'VR-ROOM-05' }),
    );
    expect(onShow.mock.calls[0]![0].element_ids).toHaveLength(1);
  });

  it('BF-194: "Show me this alternative" sends the alternative\'s words', () => {
    expect(VASTU_ALTERNATIVE_BUTTON).toBe(true);
    const view = vastuSectionView(vastuTestPlan([['Kitchen', 'kitchen', 'nw']]), {
      conflicts: [
        {
          rule_id: 'VR-ROOM-05',
          wanted: 'kitchen in the south-east',
          kept: 'kitchen in the north-west',
          reason_code: 'size_loss',
          reason_text: 'x',
          text: 'x',
          alternatives: [
            { label: 'Move the kitchen to the south-east', cost: 'the hall gets smaller' },
          ],
        },
      ],
    });
    const onAlternative = vi.fn<(sentence: string) => void>();
    mount(<VastuCard card={view.cards[0]!} onAlternative={onAlternative} />);
    expect(text()).toContain('Move the kitchen to the south-east: the hall gets smaller.');
    act(() => button('Show me this alternative')!.click());
    expect(onAlternative).toHaveBeenCalledWith(
      'Move the kitchen to the south-east: the hall gets smaller.',
    );
  });
});

describe('VastuSection', () => {
  it('heading, plan label pill and the tradition line', () => {
    mount(<VastuSection view={vastuSectionView(vastuTestPlan())} />);
    expect(text()).toContain('Vastu preferences');
    expect(host.querySelector('[data-testid="vastu-label"]')!.textContent).toBe(
      'Strongly aligned with your preferences',
    );
    expect(text()).toContain(
      'Vastu is a tradition, not a building rule. This is not a certificate.',
    );
    // North taken from the facing: the assumed line and the compass offer.
    expect(text()).toContain('We have taken north from your front direction.');
  });

  it('with no direction every card is Not evaluated with the reason', () => {
    const view = vastuSectionView(vastuTestPlan(undefined, { facing: null }));
    mount(<VastuSection view={view} />);
    const cards = host.querySelectorAll('[data-testid="vastu-card"]');
    // BF-195: every active rule; the advice-only ones keep their own reason.
    expect(cards).toHaveLength(view.not_evaluated.length);
    expect(cards.length).toBe(30);
    let noDirection = 0;
    for (const c of cards) {
      expect(c.textContent).toContain('Not evaluated');
      if (c.textContent.includes(VASTU_NO_DIRECTION_TEXT)) noDirection++;
    }
    expect(noDirection).toBeGreaterThanOrEqual(11);
    expect(host.querySelector('[aria-label="Not evaluated"]')).not.toBeNull();
  });

  it('empty, off, loading and error states', () => {
    const onTurnOn = vi.fn();
    mount(
      <VastuSection
        view={vastuSectionView(vastuTestPlan(undefined, { brief: null }))}
        onTurnOn={onTurnOn}
      />,
    );
    expect(text()).toContain('Vastu is off for now. You can turn it on at any time.');
    act(() => button('Turn on Vastu')!.click());
    expect(onTurnOn).toHaveBeenCalledTimes(1);
    act(() =>
      root!.render(
        <VastuSection
          view={vastuSectionView(vastuTestPlan(undefined, { brief: { vastu: false } }))}
        />,
      ),
    );
    expect(text()).toContain('Not evaluated: you chose not to use Vastu.');
    act(() => root!.render(<VastuSection view={vastuSectionView(vastuTestPlan())} loading />));
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Checking Vastu preferences');
    const broken = vastuSectionView(vastuTestPlan(), {
      evaluate: () => {
        throw new Error('x');
      },
    });
    act(() => root!.render(<VastuSection view={broken} />));
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      'Vastu check could not run. Your design is unchanged. Try again.',
    );
  });

  it('"Set north on the compass" opens the compass and sets north', () => {
    const onSetNorth = vi.fn();
    mount(<VastuSection view={vastuSectionView(vastuTestPlan())} onSetNorth={onSetNorth} />);
    act(() => button('Set north on the compass')!.click());
    expect(host.querySelector('[data-testid="compass-picker"]')).not.toBeNull();
    act(() => button('Use this direction')!.click());
    expect(onSetNorth).toHaveBeenCalledWith(0);
  });

  it('no banned word and no "Tatva AI" in any state', () => {
    for (const v of [
      vastuSectionView(vastuTestPlan()),
      vastuSectionView(vastuTestPlan(undefined, { facing: null })),
      vastuSectionView(vastuTestPlan([['Kitchen', 'kitchen', 'nw']])),
    ]) {
      mount(<VastuSection view={v} onSetNorth={() => {}} onTurnOn={() => {}} />);
      expect(vastuWordingOk(host.textContent ?? '')).toBe(true);
      assertNoAiWord(host.textContent ?? '');
      act(() => root?.unmount());
      root = null;
      host.remove();
    }
  });
});

describe('EC-015 Vastu panel gaps (spec 04 sections 2.5 and 12.8)', () => {
  const GUIDANCE =
    'Vastu is traditional guidance. It is not a building rule or an engineering check.';

  it('the fixed guidance line ends the panel in every state', () => {
    const views = [
      vastuSectionView(vastuTestPlan()),
      vastuSectionView(vastuTestPlan(undefined, { facing: null })),
      vastuSectionView(vastuTestPlan(undefined, { brief: { vastu: false } })),
    ];
    for (const view of views) {
      mount(<VastuSection view={view} />);
      const section = host.querySelector('[data-testid="vastu-section"]')!;
      expect(section.lastElementChild!.textContent).toBe(GUIDANCE);
      act(() => root?.unmount());
      root = null;
      host.remove();
    }
    mount(<VastuSection view={vastuSectionView(vastuTestPlan())} loading />);
    expect(text()).toContain(GUIDANCE);
  });

  it('no north and no facing: Not evaluated with Set north offered', () => {
    const view = vastuSectionView(vastuTestPlan(undefined, { facing: null }));
    mount(<VastuSection view={view} onSetNorth={() => {}} />);
    expect(host.querySelector('[data-testid="vastu-label"]')!.textContent).toBe('Not evaluated');
    expect(button('Set north on the compass')).not.toBeNull();
  });

  it('a building check on the same room is shown on the card', () => {
    const plan = vastuTestPlan();
    const kitchen = plan.rooms.find((r) => r.type === 'kitchen')!.id;
    const view = vastuSectionView(plan, {
      findings: [
        {
          rule_id: 'PL-VENT-01',
          severity: 'warning',
          basis: 'regulation',
          message: 'No outside opening',
          element_ids: [kitchen],
          source: null,
        },
      ],
    });
    const card = view.cards.find((c) => c.building_notes.length)!;
    mount(<VastuCard card={card} />);
    const notes = host.querySelectorAll('[data-testid="vastu-building-note"]');
    expect(notes.length).toBe(1);
    expect(notes[0]!.textContent).toContain('Building checks come first; Vastu is guidance.');
    expect(text()).toContain('Building checks');
    expect(vastuWordingOk(text())).toBe(true);
  });
});
