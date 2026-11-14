// @vitest-environment jsdom
import type { PlanScene, RoomType } from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommand,
  createBlankPlan,
  DEFAULT_BRIEF,
  EMPTY_SELECTION,
  EXPLAIN_ADVICE_NOTE,
  generatePlans,
  planRuleEntry,
  validatePlan,
} from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantPanel } from './AssistantPanel';
import { BriefWizard } from './BriefWizard';
import { Checks } from './LeftPanel';
import { READER_LINE } from './WhyPanel';

/**
 * DS-046 section 7: "Why?" beside every finding and every generated layout card opens a panel with
 * the explanation, the rule line, the source line with a basis badge, the reader line and the
 * advice note. Worked out in the browser: no member session and every AI switch off.
 */

/** A small kitchen (RM-02) with no windows (PL-WIN-01), beside a living room. */
function smallKitchen(): PlanScene {
  let p = createBlankPlan('Why test');
  const rooms: [string, RoomType, number, number, number, number][] = [
    ['Living', 'living', 0, 0, 5_000, 4_500],
    ['Kitchen', 'kitchen', 5_000, 0, 2_000, 2_000],
  ];
  for (const [name, room_type, x_mm, y_mm, w_mm, h_mm] of rooms)
    p = applyPlanCommand(p, { type: 'add_rect_room', x_mm, y_mm, w_mm, h_mm, name, room_type });
  return p;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});
const mount = (node: React.ReactNode) => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
};
const whyButtons = () =>
  [...host!.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent === 'Why?');

describe('"Why?" on the checks list (DS-046)', () => {
  it('every finding has a Why? button that opens the rule, source, badge, reader line and advice note', () => {
    const p = smallKitchen();
    const findings = validatePlan(p);
    expect(findings.some((f) => f.rule_id === 'RM-02')).toBe(true);
    mount(
      <Checks findings={findings} plan={p} analysis={analysePlan(p)} onSelect={() => {}} doc={p} />,
    );
    const buttons = whyButtons();
    expect(buttons).toHaveLength(findings.length);
    const kitchen = buttons.find(
      (b) => b.getAttribute('aria-label') === 'Why is Kitchen flagged? Rule RM-02',
    )!;
    expect(kitchen).toBeTruthy();
    expect(kitchen.getAttribute('aria-expanded')).toBe('false');
    act(() => kitchen.click());
    expect(kitchen.getAttribute('aria-expanded')).toBe('true');
    const panel = host!.querySelector(
      '[role="region"][aria-label="Why is Kitchen flagged? Rule RM-02"]',
    )!;
    const text = panel.textContent;
    const entry = planRuleEntry('RM-02')!;
    expect(text).toContain(`RM-02: ${entry.title}`);
    expect(text).toContain(entry.source!);
    expect(text).toContain('Building code, verified');
    expect(text).toContain(READER_LINE.rules);
    expect(text).not.toContain(READER_LINE.model);
    expect(text).toContain(EXPLAIN_ADVICE_NOTE);
    act(() => kitchen.click());
    expect(host!.querySelector('[role="region"]')).toBeNull();
  });

  it('every opened panel shows the advice note; geometry shows no source; Vastu shows "Preference, not a rule"', () => {
    const r = generatePlans({
      ...DEFAULT_BRIEF,
      bedrooms: 3,
      extras: ['pooja'],
      facing: 'east',
      vastu: true,
    });
    if (!r.ok) throw new Error(r.reason);
    const p = r.variants[0]!.scene;
    const findings = [
      ...validatePlan(p),
      {
        rule_id: 'PL-GEO-02',
        severity: 'error' as const,
        basis: 'geometric' as const,
        message: 'Two walls lie on top of each other.',
        element_ids: [],
        source: null,
      },
    ];
    mount(
      <Checks findings={findings} plan={p} analysis={analysePlan(p)} onSelect={() => {}} doc={p} />,
    );
    for (const b of whyButtons()) act(() => b.click());
    const panels = [...host!.querySelectorAll('[role="region"]')];
    expect(panels).toHaveLength(findings.length);
    for (const panel of panels) expect(panel.textContent).toContain(EXPLAIN_ADVICE_NOTE);
    const geo = panels.find((x) => x.textContent.includes('PL-GEO-02'))!;
    expect(geo.textContent).toContain('Geometry');
    expect(geo.textContent).toContain('No source: this is a geometry check on your drawing.');
    for (const panel of panels.filter((x) => x.textContent.includes('PL-VASTU')))
      expect(panel.textContent).toContain('Preference, not a rule');
  });
});

describe('"Why?" on generated layout cards (DS-046)', () => {
  it('each layout card has a Why? that explains the layout from its own reasons', () => {
    // BF-043: v1 shows no layout with a room under its minimum; the default brief gets v2 layouts.
    mount(<BriefWizard onCancel={() => {}} onDone={() => {}} defaultEngine="v2" />);
    const click = (label: string) => {
      const b = [...host!.querySelectorAll<HTMLButtonElement>('button')].find(
        (x) => x.textContent === label,
      );
      if (!b)
        throw new Error(
          `No button ${label}: ${[...host!.querySelectorAll('button')].map((x) => x.textContent).join(' | ')}`,
        );
      act(() => b.click());
    };
    for (let i = 0; i < 5; i++) click('Next');
    click('Generate layouts');
    const buttons = whyButtons();
    expect(buttons.length).toBeGreaterThanOrEqual(1);
    expect(buttons[0]!.getAttribute('aria-label')).toMatch(/^Why layout A, /);
    act(() => buttons[0]!.click());
    const panel = host!.querySelector('[role="region"]')!;
    expect(panel.textContent).toContain('PL-GEN-ROOMS: Generated room sizes');
    expect(panel.textContent).toContain('Tatva assumption');
    expect(panel.textContent).toContain(EXPLAIN_ADVICE_NOTE);
    expect(panel.textContent).toContain(READER_LINE.rules);
  });
});

describe('"why" questions in the assistant panel (DS-046)', () => {
  const send = async (text: string) => {
    const area = host!.querySelector('textarea')!;
    act(() => {
      Reflect.set(HTMLTextAreaElement.prototype, 'value', text, area);
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      [...host!.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.textContent === 'Send')!
        .click();
      await Promise.resolve();
    });
  };
  const panel = (p: PlanScene) => (
    <AssistantPanel
      plan={p}
      selection={EMPTY_SELECTION}
      present={p}
      onApply={() => null}
      onUndo={() => {}}
      ask={() => Promise.reject(new Error('no model or turn route is asked for a why question'))}
    />
  );

  it('explains the check on a named room from the rule table', async () => {
    mount(panel(smallKitchen()));
    await send('why is the kitchen flagged?');
    const region = host!.querySelector('[role="region"]')!;
    expect(region.textContent).toMatch(/RM-02|PL-WIN-01/);
    expect(region.textContent).toContain(EXPLAIN_ADVICE_NOTE);
  });

  it('answers the fixed line when the room has no check', async () => {
    mount(panel(smallKitchen()));
    await send('why is the study so dark?');
    expect(host!.textContent).toContain('I can explain the checks listed on this plan.');
    expect(host!.querySelector('[role="region"]')).toBeNull();
  });
});
