// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, elevationWallIds, provenance } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ElevationsPanel } from './ElevationsPanel';

/** Scenario 2 W2.05 AC-05: the Elevations tab redraws at once from the editor scene. */
const base = applyPlanCommand(createBlankPlan('Home'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 4_000,
  h_mm: 3_000,
  name: 'Living',
  room_type: 'living',
});
const wall = elevationWallIds(base, base.rooms[0]!.id)[0]!;
const withWindow = (offset: number): PlanScene => ({
  ...base,
  openings: [
    {
      id: 'win1',
      wall_id: wall,
      kind: 'window',
      offset_mm: offset,
      width_mm: 1200,
      height_mm: 1200,
      sill_mm: 1050,
      swing: 'none',
      side: 1,
      provenance: provenance('user', 1200),
    },
  ],
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const src = () => host.querySelector('[data-testid="elev-drawing"]')!.getAttribute('src')!;

describe('ElevationsPanel', () => {
  it('draws the first wall of the room and redraws when the window moves (unsaved)', () => {
    act(() => root.render(<ElevationsPanel plan={withWindow(1500)} />));
    expect(host.querySelectorAll('[data-testid="elev-wall"]')).toHaveLength(4);
    const before = src();
    expect(decodeURIComponent(before)).toContain('class="opening window"');
    expect(host.querySelector('img')!.getAttribute('alt')).toMatch(/^Elevation of Living, wall 1/);
    act(() => root.render(<ElevationsPanel plan={withWindow(2500)} />));
    expect(src()).not.toBe(before);
  });

  it('says so when there is no room', () => {
    act(() => root.render(<ElevationsPanel plan={createBlankPlan('Empty')} />));
    expect(host.textContent).toContain('Draw a room to see its wall elevations.');
  });
});
