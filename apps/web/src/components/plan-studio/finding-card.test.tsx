// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import {
  applyPlanCommand,
  checksView,
  createBlankPlan,
  planElementNames,
  planRuleEntry,
  validatePlan,
} from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChecksList } from './ChecksList';
import { CARD_COPY, FindingCard } from './FindingCard';
import { assertNoAiWord, HONESTY_LABELS } from './honesty';

/** BF-120: a finding card in homeowner words, and the list around it. */

const SCREENING = 'This is a screening check, not a building approval.';

/** A kitchen 4,000 by 3,000 mm and a study 3,000 by 3,000 mm, no windows. */
function twoRooms(): PlanScene {
  let p = createBlankPlan('Our home');
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Kitchen',
    room_type: 'kitchen',
    source: 'user',
  });
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 4_000,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Study',
    room_type: 'study',
    source: 'user',
  });
}

let root: Root | null = null;
let host: HTMLElement;
function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const RULE_ID = /\b(?:PL|RM|VR)-[A-Z0-9]+(?:-\d+)?\b/;

describe('finding card (BF-120)', () => {
  it('shows status, title, where, why, rule and source, verified, next step and the screening line', () => {
    const plan = twoRooms();
    const view = checksView(plan, validatePlan(plan));
    const card = view.cards.find((c) => c.finding.rule_id === 'PL-WIN-01')!;
    expect(card).toBeDefined();
    const show = vi.fn();
    mount(<FindingCard card={card} names={planElementNames(plan)} onShowOnPlan={show} />);
    const region = host.querySelector('section')!;
    // A region named by its heading.
    const heading = region.querySelector('h4')!;
    expect(region.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(heading.textContent).toBe('A room has too little window for daylight');
    const text = region.textContent;
    expect(text).toContain('Needs attention');
    for (const label of Object.values(CARD_COPY)) expect(text).toContain(label);
    expect(text).toContain('Kitchen');
    expect(text).toContain(planRuleEntry('PL-WIN-01')!.why_it_matters);
    expect(text).toContain('Window area for daylight. Source: ');
    expect(text).toContain('Source checked');
    expect(text).toContain(card.next_step);
    expect(text).toContain(SCREENING);
    expect(text).toContain(HONESTY_LABELS.ruleTable);
    expect(text).not.toMatch(RULE_ID);
    expect(() => assertNoAiWord(text)).not.toThrow();
    // "Show on plan" passes the finding's elements and floor.
    const btn = [...region.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Show on plan',
    )!;
    act(() => btn.click());
    expect(show).toHaveBeenCalledWith(card.element_ids, null);
  });

  it('"Why?" opens the rule-table explanation without the rule id', () => {
    const plan = twoRooms();
    const view = checksView(plan, validatePlan(plan));
    const card = view.cards.find((c) => c.finding.rule_id === 'PL-WIN-01')!;
    mount(<FindingCard card={card} names={planElementNames(plan)} />);
    const why = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Why?')!;
    act(() => why.click());
    const panel = host.querySelector('[role="region"]')!;
    expect(panel.textContent).toContain("From Tatva's rule table");
    expect(panel.textContent).toContain('Window area for daylight');
    expect(panel.textContent).not.toMatch(RULE_ID);
    expect(why.getAttribute('aria-label')).not.toMatch(RULE_ID);
  });

  it('the list: title line, screening line first, sections worst first, notes folded', () => {
    const plan: PlanScene = { ...twoRooms(), site: null };
    const view = checksView(plan, [
      ...validatePlan(plan),
      {
        rule_id: 'PL-WET-02',
        severity: 'info',
        basis: 'geometric',
        message: 'note',
        element_ids: [],
        source: null,
      },
    ]);
    mount(<ChecksList view={view} names={planElementNames(plan)} onShowOnPlan={() => undefined} />);
    const list = host.querySelector('[data-testid="checks-list"]')!;
    expect(list.firstElementChild!.textContent).toBe(SCREENING);
    const heads = [...list.querySelectorAll('h3')].map((h) => h.textContent);
    // BF-121: the rule set card heads the list, after the screening line.
    expect(heads).toEqual([
      'Rules used for these checks',
      'Needs attention',
      'Not checked',
      'Looks good',
    ]);
    // Every card's detail ends with the screening line.
    for (const c of list.querySelectorAll('[data-testid="finding-card"]'))
      expect(c.lastElementChild!.textContent).toBe(SCREENING);
    expect(list.textContent).toContain('Open space at the edges of the plot');
    const notes = [...list.querySelectorAll('button')].find(
      (b) => b.textContent === 'Show 1 note',
    )!;
    act(() => notes.click());
    expect(list.textContent).toContain('Two wet rooms share a wall, likely for pipes');
    expect(list.textContent).not.toMatch(RULE_ID);
    expect(() => assertNoAiWord(list.textContent)).not.toThrow();
  });

  it('an empty plan says so, under the screening line', () => {
    const plan = createBlankPlan('Empty');
    mount(
      <ChecksList
        view={checksView(plan, [])}
        names={planElementNames(plan)}
        onShowOnPlan={() => undefined}
      />,
    );
    expect(host.textContent).toContain(SCREENING);
    expect(host.textContent).toContain('No checks yet. Checks run as soon as you have a design.');
  });
});
