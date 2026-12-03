// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { analysePlan, applyPlanCommand, createBlankPlan, type PlanCommand } from '@tatva/design';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WARDROBE_COPY, WardrobeConfigurator } from './WardrobeConfigurator';

/** Scenario 2 W3.04: add a wardrobe on a bedroom wall, split it, change a section's inside. */
const bedroom = applyPlanCommand(createBlankPlan('Home'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 3_600,
  h_mm: 3_000,
  name: 'Bedroom',
  room_type: 'bedroom',
});

let host: HTMLDivElement;
let root: Root;
let latest: PlanScene = bedroom;

function Harness({ readOnly = false, start = bedroom }: { readOnly?: boolean; start?: PlanScene }) {
  const [plan, setPlan] = useState(start);
  const run = (c: PlanCommand | PlanCommand[]) => {
    const next = (Array.isArray(c) ? c : [c]).reduce((q, x) => applyPlanCommand(q, x), plan);
    latest = next;
    setPlan(next);
  };
  return (
    <WardrobeConfigurator
      plan={plan}
      analysis={analysePlan(plan)}
      roomId={plan.rooms[0]!.id}
      units="metric"
      run={run}
      readOnly={readOnly}
    />
  );
}
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text);

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('WardrobeConfigurator', () => {
  it('adds a wardrobe split into sections that add up, with inside sizes read as text', () => {
    act(() => root.render(<Harness />));
    act(() => button(WARDROBE_COPY.add)!.click());
    const run = latest.cabinet_runs![0]!;
    expect(run.family).toBe('wardrobe');
    expect(run.modules.reduce((s, m) => s + m.width_mm, 0)).toBe(run.length_mm);
    expect(host.textContent).toMatch(/Wardrobe section, \d+ mm wide: .* mm deep inside/);
    expect(host.querySelector('svg[aria-label]')).not.toBeNull();
  });

  it('changes a section to drawers and switches to sliding shutters', () => {
    act(() => root.render(<Harness />));
    act(() => button(WARDROBE_COPY.add)!.click());
    const selects = [...host.querySelectorAll('select')];
    const shutter = selects.find((s) => [...s.options].some((o) => o.value === 'sliding'))!;
    act(() => {
      shutter.value = 'sliding';
      shutter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(latest.cabinet_runs![0]!.shutter).toBe('sliding');
    const inside = [...host.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === 'drawers'),
    )!;
    act(() => {
      inside.value = 'drawers';
      inside.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(latest.cabinet_runs![0]!.modules.some((m) => m.inside === 'drawers')).toBe(true);
  });

  it('a viewer reads the sections with no edit controls', () => {
    act(() => root.render(<Harness />));
    act(() => button(WARDROBE_COPY.add)!.click());
    const made = latest;
    act(() => root.render(<Harness readOnly start={made} key="ro" />));
    expect(button(WARDROBE_COPY.add)).toBeUndefined();
    expect(button(WARDROBE_COPY.split)).toBeUndefined();
    expect(host.textContent).toMatch(/Wardrobe section/);
  });
});
