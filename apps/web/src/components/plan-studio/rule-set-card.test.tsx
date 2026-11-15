// @vitest-environment jsdom
import type { PlanScene, PlanSite } from '@tatva/contracts';
import {
  applyPlanCommand,
  checksView,
  createBlankPlan,
  nationalRuleSet,
  planElementNames,
  rectSite,
  RULE_SET_COPY,
  type RuleSetInUse,
  ruleSetsInUse,
  SITE_RULES_VERSION,
  validatePlan,
} from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { ChecksList } from './ChecksList';
import { assertNoAiWord } from './honesty';
import { RuleSetCard } from './RuleSetCard';

/** BF-121: "Rules used for these checks", every line of copy (D-BF-1213). */

const SCREENING = 'This is a screening check, not a building approval.';
const prov = { source: 'user' as const, confidence: null, uncertainty_mm: 10, note: null };

function plan(site: PlanSite | null): PlanScene {
  let p = createBlankPlan('Our home');
  if (site) p = applyPlanCommand(p, { type: 'set_site', site });
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 1_000,
    y_mm: 1_000,
    w_mm: 4_000,
    h_mm: 3_500,
    name: 'Living',
    room_type: 'living',
    source: 'user',
  });
}
const siteOf = (rule_set: PlanSite['rule_set']): PlanSite => ({
  ...rectSite(9_000, 15_000, 'user'),
  road_edges: [{ edge_index: 0, road_width_mm: { value_mm: 9_000, provenance: prov } }],
  rule_set,
});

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
const lines = () =>
  [...host.querySelectorAll('[data-testid="rule-set-line"]')].map((li) => li.textContent ?? '');

describe('RuleSetCard', () => {
  it('national guidance and your numbers: the exact lines, region with a heading', () => {
    mount(
      <RuleSetCard
        sets={ruleSetsInUse(
          plan(siteOf(nationalRuleSet({ front: 1_000, rear: 0, side: 0 }))),
          null,
        )}
      />,
    );
    const card = host.querySelector('[data-testid="rule-set-card"]')!;
    expect(card.tagName).toBe('SECTION');
    const heading = document.getElementById(card.getAttribute('aria-labelledby')!)!;
    expect(heading.tagName).toBe('H3');
    expect(heading.textContent).toBe('Rules used for these checks');
    const [national = '', yours = '', rooms = ''] = lines();
    expect(national).toContain(
      "Plot limits: National guidance: Model Building Bye-Laws 2016. This is a national model, not your city's own rules.",
    );
    expect(national).toContain('Source checked');
    expect(yours).toBe('Open space at the plot edges: your numbers, typed in plot setup.');
    expect(rooms).toContain(
      'Room sizes: Haryana Building Code 2017. Used for every city until Tatva has checked rules for yours.',
    );
    expect(rooms).toContain('Source checked');
    // The room note is not repeated under its own line.
    expect(rooms.split('Used for every city').length).toBe(2);
    assertNoAiWord(host.textContent ?? '');
  });

  it('due, not checked, city and no-match lines', () => {
    const sets: RuleSetInUse[] = [
      {
        key: 'plot:test-city',
        scope: 'plot',
        kind: 'city',
        title: 'Testpur Building Rules',
        edition: '2020',
        version: SITE_RULES_VERSION,
        read_on: '2026-11-01',
        review_due: '2026-12-01',
        verified: false,
        due: true,
        checked: true,
        line: 'Plot limits: Testpur Building Rules, 2020, read 1 Nov 2026.',
        note: 'We use Testpur Building Rules for your plot.',
      },
    ];
    mount(<RuleSetCard sets={sets} />);
    const [city] = lines();
    expect(city).toContain('Plot limits: Testpur Building Rules, 2020, read 1 Nov 2026.');
    expect(city).toContain('Source not yet checked');
    expect(city).toContain('These rules are due to be checked again.');
    expect(city).toContain('We use Testpur Building Rules for your plot.');
    expect(host.textContent).toContain('Rules: Testpur Building Rules');
  });

  it('an unknown city keeps the national guidance and says so', () => {
    mount(
      <RuleSetCard sets={ruleSetsInUse(plan(null), { city: 'Pune', city_rule_set_id: null })} />,
    );
    expect(lines()[0]).toContain(
      'We do not have checked rules for Pune yet, so we use the national guidance. Your local authority has the final word.',
    );
    expect(lines()[0]).toContain(RULE_SET_COPY.not_set_up);
  });

  it('a city typed with markup is shown as plain text', () => {
    mount(
      <RuleSetCard
        sets={ruleSetsInUse(plan(null), { city: 'Pune <b>x</b>', city_rule_set_id: null })}
      />,
    );
    expect(host.querySelector('b')).toBeNull();
    expect(host.textContent).toContain('Pune <b>x</b>');
  });

  it('phone: one line "Rules: national guidance" with "Show details" that expands', () => {
    mount(<RuleSetCard sets={ruleSetsInUse(plan(null), null)} />);
    expect(host.textContent).toContain('Rules: national guidance');
    const show = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Show details',
    )!;
    const list = document.getElementById(show.getAttribute('aria-controls')!)!;
    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(list.getAttribute('data-open')).toBe('false');
    act(() => show.click());
    expect(show.textContent).toBe('Hide details');
    expect(show.getAttribute('aria-expanded')).toBe('true');
    expect(list.getAttribute('data-open')).toBe('true');
  });

  it('no plan: "Make or open a design to see its checks."', () => {
    mount(<RuleSetCard sets={[]} />);
    expect(host.textContent).toContain('Make or open a design to see its checks.');
  });

  it('in the checks list: above the cards, with the screening line still first', () => {
    const p = { ...plan(null) };
    const view = checksView(p, validatePlan(p), { requirements: null });
    mount(<ChecksList view={view} names={planElementNames(p)} onShowOnPlan={() => undefined} />);
    const list = host.querySelector('[data-testid="checks-list"]')!;
    expect(list.firstElementChild!.textContent).toBe(SCREENING);
    expect(list.children[1]!.getAttribute('data-testid')).toBe('rule-set-card');
    // BF-120's site item carries the rule set, once.
    const site = [...list.querySelectorAll('[data-testid="finding-card"]')].filter((c) =>
      c.textContent?.includes('Open space at the edges of the plot'),
    );
    expect(site).toHaveLength(1);
    expect(site[0]!.textContent).toContain(
      'Rules that will be used: National guidance: Model Building Bye-Laws 2016.',
    );
  });
});
