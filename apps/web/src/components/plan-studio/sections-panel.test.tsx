// @vitest-environment jsdom
import { applyPlanCommand, createBlankPlan, SECTION_EMPTY } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SectionsPanel } from './SectionsPanel';

/** Scenario 2 W2.06: the Sections tab (AC-04 viewer, AC-06 empty cut). */
const box = applyPlanCommand(createBlankPlan('Home'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 6_000,
  h_mm: 4_000,
  name: 'Living',
  room_type: 'living',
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

describe('SectionsPanel', () => {
  it('adds a section across the floor as a plan command, then draws it', () => {
    const run = vi.fn();
    act(() => root.render(<SectionsPanel plan={box} run={run} />));
    expect(host.textContent).toContain('No section lines yet.');
    act(() => (host.querySelector('[data-testid="sec-add-across"]') as HTMLButtonElement).click());
    const cmd = run.mock.calls[0]![0] as { type: string; a: { y_mm: number }; b: { y_mm: number } };
    expect(cmd.type).toBe('add_section_line');
    expect(cmd.a.y_mm).toBe(cmd.b.y_mm);
    const withLine = applyPlanCommand(box, cmd as never);
    act(() => root.render(<SectionsPanel plan={withLine} run={run} />));
    expect(host.querySelector('[data-testid="sec-drawing"]')).not.toBeNull();
  });

  it('AC-04: a viewer sees sections but no add or remove controls', () => {
    const withLine = applyPlanCommand(box, {
      type: 'add_section_line',
      level_id: 'l1',
      a: { x_mm: 3_000, y_mm: -1_000 },
      b: { x_mm: 3_000, y_mm: 5_000 },
    });
    act(() => root.render(<SectionsPanel plan={withLine} run={vi.fn()} readOnly />));
    expect(host.querySelector('[data-testid="sec-add-across"]')).toBeNull();
    expect(host.textContent).not.toContain('Remove');
    expect(host.querySelector('[data-testid="sec-drawing"]')).not.toBeNull();
  });

  it('AC-06: a line that cuts no wall says so instead of an empty drawing', () => {
    const far = applyPlanCommand(box, {
      type: 'add_section_line',
      level_id: 'l1',
      a: { x_mm: 20_000, y_mm: 0 },
      b: { x_mm: 20_000, y_mm: 5_000 },
    });
    act(() => root.render(<SectionsPanel plan={far} run={vi.fn()} />));
    expect(host.querySelector('[data-testid="sec-empty"]')!.textContent).toBe(SECTION_EMPTY);
    expect(host.querySelector('[data-testid="sec-drawing"]')).toBeNull();
  });
});
