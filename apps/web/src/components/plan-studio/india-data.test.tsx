// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  DEFAULT_BRIEF,
  generatePlans,
  selectionFromIds,
  validatePlan,
  VASTU_FACING_NOTE,
} from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { BriefWizard } from './BriefWizard';
import { Inspector } from './Inspector';
import { Checks } from './LeftPanel';

/** DS-051: home types, the Vastu checklist, the Preferences heading and the size guide. */

function plan(vastu: boolean, facing: 'east' | null): PlanScene {
  const r = generatePlans({
    ...DEFAULT_BRIEF,
    bedrooms: 3,
    bathrooms: 2,
    extras: ['pooja'],
    facing: 'east',
    vastu,
  });
  if (!r.ok) throw new Error(r.reason);
  const p = r.variants[0]!.scene;
  return { ...p, facing, brief: { ...p.brief!, facing } };
}

const checks = (p: PlanScene) =>
  renderToStaticMarkup(
    <Checks
      findings={validatePlan(p)}
      plan={p}
      analysis={analysePlan(p)}
      onSelect={() => {}}
      doc={p}
    />,
  );

describe('DS-051 checks list: preferences apart from rule findings', () => {
  it('puts Vastu items under a Preferences heading with a preference badge', () => {
    const p = plan(true, 'east');
    const prefs = validatePlan(p).filter((f) => f.basis === 'preference');
    const html = checks(p);
    if (prefs.length) {
      expect(html).toContain('<h3');
      expect(html).toContain('Preferences</h3>');
      expect(html).toContain('>Preference</span>');
      // Preferences are never inside the rule list: the heading comes before every Vastu id.
      const at = html.indexOf('Preferences</h3>');
      for (const f of prefs) expect(html.indexOf(f.rule_id)).toBeGreaterThan(at);
    }
    expect(html).not.toMatch(/violation|non-compliant/i);
  });

  it('says to set the facing, with no Vastu finding, when the facing is unknown', () => {
    const html = checks(plan(true, null));
    expect(html).toContain(VASTU_FACING_NOTE);
    expect(html).not.toContain('PL-VASTU');
  });

  it('shows no Preferences heading when Vastu is off', () => {
    expect(checks(plan(false, 'east'))).not.toContain('Preferences</h3>');
  });
});

describe('DS-051 room inspector size guide', () => {
  it('shows the minimum with its source and basis, and the target as a Tatva guide', () => {
    const p = plan(false, 'east');
    const kitchen = p.rooms.find((r) => r.type === 'kitchen')!;
    const html = renderToStaticMarkup(
      <Inspector
        plan={p}
        analysis={analysePlan(p)}
        selection={selectionFromIds(p, [kitchen.id])}
        findings={[]}
        units="metric"
        run={() => {}}
        onSelect={() => {}}
      />,
    );
    expect(html).toContain('Size guide');
    expect(html).toContain('>Regulation</span>');
    expect(html).toContain('Haryana Building Code 2017');
    expect(html).toContain('>Tatva guide</span>');
  });
});

describe('DS-051 brief wizard: home types and Vastu choices', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null;
  });
  const button = (text: string) =>
    [...host!.querySelectorAll('button')].find((x) => x.textContent === text);
  const click = (text: string) => {
    const b = button(text);
    if (!b) throw new Error(`No button ${text}`);
    act(() => b.click());
  };
  const open = () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(<BriefWizard onCancel={() => {}} onDone={() => {}} />));
  };

  it('offers row house and villa with one-line descriptions; a villa gets the Floors step', () => {
    open();
    click('Next'); // DS-044: Describe comes first
    for (const t of ['Apartment or flat', 'Independent house', 'Row house', 'Villa'])
      expect(button(t), t).toBeDefined();
    expect(host!.textContent).toContain('Row house: One of a row of houses');
    expect(host!.textContent).toContain('Villa: A larger independent house');
    click('Villa');
    expect(button('Villa')!.getAttribute('aria-pressed')).toBe('true');
    click('Next');
    expect(host!.textContent).toContain('3. Floors');
  });

  it('shows the Vastu checklist disabled until the facing is set', () => {
    open();
    for (let i = 0; i < 4; i++) click('Next');
    expect(host!.textContent).toContain('Show Vastu preferences');
    expect(host!.textContent).toContain('Vastu is a preference, not a building rule.');
    // BF-193 requirement 13: "Not evaluated until you set a direction"; the switch stays usable.
    expect(host!.textContent).toContain('Not evaluated until you set a direction.');
    const boxes = [...host!.querySelectorAll('fieldset[disabled] input[type=checkbox]')];
    expect(boxes.length).toBe(3);
    const main = [...host!.querySelectorAll('label')]
      .find((l) => (l.textContent ?? '').includes('Show Vastu preferences'))!
      .querySelector('input')!;
    expect(main.disabled).toBe(false);
    expect(host!.textContent).toContain('Kitchen in the south-east part of the home');
  });
});
