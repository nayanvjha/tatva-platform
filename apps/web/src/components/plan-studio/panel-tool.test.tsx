// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import {
  applyPlanCommand,
  createBlankPlan,
  elevationWallIds,
  type PlanCommand,
} from '@tatva/design';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PANEL_COPY, PanelTool } from './PanelTool';

/** Scenario 2 W3.05: add panels on an elevation wall, refuse an overflow, viewers read. */
const living = applyPlanCommand(createBlankPlan('Home'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 4_000,
  h_mm: 3_000,
  name: 'Living',
  room_type: 'living',
});
const wall = elevationWallIds(living, living.rooms[0]!.id)[0]!;

let host: HTMLDivElement;
let root: Root;
let latest: PlanScene = living;

function Harness({ readOnly = false, start = living }: { readOnly?: boolean; start?: PlanScene }) {
  const [plan, setPlan] = useState(start);
  const run = (c: PlanCommand | PlanCommand[]) => {
    const next = (Array.isArray(c) ? c : [c]).reduce((q, x) => applyPlanCommand(q, x), plan);
    latest = next;
    setPlan(next);
  };
  return (
    <PanelTool plan={plan} roomId={plan.rooms[0]!.id} wallId={wall} run={run} readOnly={readOnly} />
  );
}
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text);
const typeInto = (label: string, value: string) => {
  const input = [...host.querySelectorAll('label')]
    .find((l) => l.textContent?.startsWith(label))!
    .querySelector('input')!;
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
  act(() => {
    desc.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

beforeEach(() => {
  latest = living;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('PanelTool', () => {
  it('adds a fluted design covering the wall and lists its pieces and area', () => {
    act(() => root.render(<Harness />));
    expect(host.textContent).toContain(PANEL_COPY.empty);
    act(() => button(PANEL_COPY.add)!.click());
    expect(latest.panel_designs).toHaveLength(1);
    expect(host.textContent).toMatch(/Fluted: \d+ pieces, [\d.]+ m²/);
    expect(button(PANEL_COPY.dxf)).toBeDefined();
  });

  it('refuses a region past the wall end with the reason, and saves nothing', () => {
    act(() => root.render(<Harness />));
    typeInto('Length', '9000');
    act(() => button(PANEL_COPY.add)!.click());
    expect(latest.panel_designs ?? []).toHaveLength(0);
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/past the end of its wall/);
  });

  it('a viewer reads a design without the add form', () => {
    act(() => root.render(<Harness />));
    act(() => button(PANEL_COPY.add)!.click());
    const made = latest;
    act(() => root.render(<Harness readOnly start={made} key="ro" />));
    expect(host.querySelector('fieldset')).toBeNull();
    expect(button(PANEL_COPY.remove)).toBeUndefined();
    expect(host.textContent).toMatch(/Fluted: \d+ pieces/);
  });
});
