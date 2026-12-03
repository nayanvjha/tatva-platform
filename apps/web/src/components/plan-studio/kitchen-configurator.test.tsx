// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { analysePlan, applyPlanCommand, createBlankPlan, type PlanCommand } from '@tatva/design';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CABINET_COPY, KitchenConfigurator } from './KitchenConfigurator';

/** Scenario 2 W3.03: design cabinets from a layout, swap a module, see findings; viewers read. */
const kitchen = applyPlanCommand(createBlankPlan('Home'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 3_600,
  h_mm: 2_400,
  name: 'Kitchen',
  room_type: 'kitchen',
});

let host: HTMLDivElement;
let root: Root;
let latest: PlanScene = kitchen;

function Harness({ readOnly = false, start = kitchen }: { readOnly?: boolean; start?: PlanScene }) {
  const [plan, setPlan] = useState(start);
  const run = (c: PlanCommand | PlanCommand[]) => {
    const next = (Array.isArray(c) ? c : [c]).reduce((q, x) => applyPlanCommand(q, x), plan);
    latest = next;
    setPlan(next);
  };
  return (
    <KitchenConfigurator
      plan={plan}
      analysis={analysePlan(plan)}
      roomId={plan.rooms[0]!.id}
      pick="l_shape"
      units="metric"
      run={run}
      readOnly={readOnly}
    />
  );
}

const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('KitchenConfigurator', () => {
  it('fills an L-shaped layout into checked runs that add up, and lists every module in mm', () => {
    act(() => root.render(<Harness />));
    expect(host.textContent).toContain(CABINET_COPY.empty);
    act(() => button(CABINET_COPY.design).click());
    const runs = latest.cabinet_runs ?? [];
    expect(runs.length).toBe(4);
    for (const r of runs) expect(r.modules.reduce((s, m) => s + m.width_mm, 0)).toBe(r.length_mm);
    expect(host.textContent).toContain('(checked)');
    expect(host.textContent).toMatch(/Base unit, \d+ mm wide/);
    expect(host.querySelector('table')?.textContent).toContain('Side');
  });

  it('swaps a module type from the list and shows a finding when a run stops adding up', () => {
    act(() => root.render(<Harness />));
    act(() => button(CABINET_COPY.design).click());
    const first = [...host.querySelectorAll('ol button')][0] as HTMLButtonElement;
    act(() => first.click());
    const kind = host.querySelector('select') as HTMLSelectElement;
    act(() => {
      kind.value = 'drawer_base';
      kind.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const changed = latest
      .cabinet_runs!.flatMap((r) => r.modules)
      .find((m) => m.kind === 'drawer_base');
    expect(changed).toBeDefined();
    // Widen the module so its run no longer adds up: a blocking finding appears.
    const width = host.querySelectorAll('select')[1] as HTMLSelectElement;
    act(() => {
      width.value = '900';
      width.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.textContent).toContain('has findings to fix');
    expect(host.textContent).toMatch(/longer than the run|of the run open/);
  });

  it('a viewer reads the modules with no edit controls', () => {
    const designed = (() => {
      let p = kitchen;
      act(() => root.render(<Harness />));
      act(() => button(CABINET_COPY.design).click());
      p = latest;
      return p;
    })();
    act(() => root.render(<Harness readOnly start={designed} key="ro" />));
    expect(button(CABINET_COPY.fill)).toBeUndefined();
    expect(button(CABINET_COPY.design)).toBeUndefined();
    expect(host.textContent).toMatch(/Sink unit, \d+ mm wide/);
  });
});
