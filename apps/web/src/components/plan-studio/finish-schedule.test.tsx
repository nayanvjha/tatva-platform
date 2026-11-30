// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, applyPlanCommands, createBlankPlan, materialBoq } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoqView } from './BoqView';

/** Scenario 2 W2.08: the By material tab and the finish schedule in the BOQ view. */
function twoRooms(): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Flat 4B'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_000,
      name: 'Bedroom',
      room_type: 'bedroom',
    },
    {
      type: 'add_rect_room',
      x_mm: 3_000,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Living',
      room_type: 'living',
    },
  ]);
  const living = p.rooms.find((r) => r.name === 'Living')!;
  return applyPlanCommand(p, {
    type: 'update_room',
    id: living.id,
    finishes: { floor: 'marble-white' },
  });
}

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.restoreAllMocks();
});

const tab = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (t) => t.textContent === label,
  )!;

describe('BOQ view groups (W2.08)', () => {
  it('has a keyboard tab list: By room, By material, Finish schedule', () => {
    act(() => root!.render(<BoqView doc={twoRooms()} units="metric" />));
    const tabs = [...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
    expect(tabs).toEqual(['By room', 'By material', 'Finish schedule']);
    expect(host.querySelector('[role="tablist"]')!.getAttribute('aria-label')).toBe(
      'Group the quantities',
    );
  });

  it('shows By material totals that expand to the rooms they come from', () => {
    const doc = twoRooms();
    act(() => root!.render(<BoqView doc={doc} units="metric" />));
    act(() => tab('By material').click());
    const panel = host.querySelector('[role="tabpanel"]')!;
    expect(panel.querySelector('caption')!.textContent).toBe('Bill of quantities by material');
    const marble = materialBoq(doc, { generated_at: '2026-11-29T00:00:00.000Z' }).lines.find(
      (l) => l.id === 'flooring:marble-white',
    )!;
    const row = [...panel.querySelectorAll('tbody tr')].find((r) =>
      r.textContent?.includes('White marble'),
    )!;
    expect(row.textContent).toContain(
      marble.quantity.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    );
    const open = row.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    act(() => open.click());
    expect(open.getAttribute('aria-expanded')).toBe('true');
    expect(panel.textContent).toContain('Living');
    expect(panel.textContent).not.toMatch(/₹|\bINR\b|\brate\b|\bamount\b|\bcurrency\b/i);
  });

  it('lists every surface in the finish schedule; a row selects its room or wall', () => {
    const onSelectThing = vi.fn();
    const doc = twoRooms();
    act(() => root!.render(<BoqView doc={doc} units="metric" onSelectThing={onSelectThing} />));
    act(() => tab('Finish schedule').click());
    const panel = host.querySelector('[role="tabpanel"]')!;
    const heads = [...panel.querySelectorAll('thead th')].map((t) => t.textContent);
    expect(heads).toEqual(['Room', 'Surface', 'Finish', 'Area (sq m)', 'Skirting (running m)']);
    const floorBtn = [...panel.querySelectorAll<HTMLButtonElement>('tbody button')].find(
      (b) => b.textContent === 'Floor',
    )!;
    act(() => floorBtn.click());
    expect(onSelectThing).toHaveBeenCalledWith({ kind: 'room', id: doc.rooms[0]!.id });
    const wallBtn = [...panel.querySelectorAll<HTMLButtonElement>('tbody button')].find((b) =>
      b.textContent?.startsWith('Wall '),
    )!;
    act(() => wallBtn.click());
    expect(onSelectThing.mock.calls.at(-1)![0]).toMatchObject({ kind: 'wall' });
    expect(panel.textContent).toContain('No finish chosen');
  });
});
