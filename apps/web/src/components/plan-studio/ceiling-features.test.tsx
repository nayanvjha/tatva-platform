// @vitest-environment jsdom
import { applyPlanCommand, createBlankPlan, type PlanCommand } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CeilingPanel, parseFeatureLength } from './CeilingPanel';
import { LeftPanel } from './LeftPanel';

/** Scenario 2 W2.07: the Ceiling tab (AC-03, AC-04 inline refusals, AC-05 hidden, viewer). */
const box = applyPlanCommand(createBlankPlan('Home'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 4_230,
  h_mm: 3_230,
  name: 'Master bedroom',
  room_type: 'master_bedroom',
});
const roomId = box.rooms[0]!.id;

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

function q<T extends Element>(id: string): T | null {
  return host.querySelector<T>(`[data-testid="${id}"]`);
}
function type(id: string, value: string) {
  const input = q<HTMLInputElement>(id)!;
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', value, input);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('CeilingPanel', () => {
  it('adds a cove as one plan command and draws the RCP', () => {
    const run = vi.fn();
    act(() => root.render(<CeilingPanel plan={box} run={run} />));
    expect(q('ceil-drawing')).not.toBeNull();
    expect(host.textContent).toContain('A flat ceiling');
    expect(host.textContent).toContain('Lighting points are not modelled.');
    act(() => q<HTMLButtonElement>('ceil-add')!.click());
    expect(run).toHaveBeenCalledWith({
      type: 'add_ceiling_feature',
      room_id: roomId,
      kind: 'cove',
      offset_mm: 300,
      depth_mm: 150,
    });
    const withCove = applyPlanCommand(box, run.mock.calls[0]![0] as PlanCommand);
    act(() => root.render(<CeilingPanel plan={withCove} run={run} />));
    const heights = host.querySelector('ul[aria-label="Ceiling heights"]')!.textContent;
    expect(heights).toMatch(/cove [0-9,]+ mm long/);
  });

  it('AC-04: an offset too wide is refused beside the inputs and nothing runs', () => {
    const run = vi.fn();
    act(() => root.render(<CeilingPanel plan={box} run={run} />));
    type('ceil-offset', '1.6 m');
    act(() => q<HTMLButtonElement>('ceil-add')!.click());
    expect(run).not.toHaveBeenCalled();
    const err = q('ceil-error')!;
    expect(err.textContent).toMatch(/least inside width/);
    expect(q('ceil-offset')!.getAttribute('aria-describedby')).toBe(err.id);
  });

  it('AC-03: a depth reaching the door head is refused with the head height', () => {
    let p = box;
    p = applyPlanCommand(p, {
      type: 'add_opening',
      opening: {
        wall_id: p.walls[0]!.id,
        kind: 'door',
        offset_mm: 1_500,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
    const run = vi.fn();
    act(() => root.render(<CeilingPanel plan={p} run={run} />));
    type('ceil-depth', '2000');
    act(() => q<HTMLButtonElement>('ceil-add')!.click());
    expect(run).not.toHaveBeenCalled();
    expect(q('ceil-error')!.textContent).toMatch(/door head at 2,100 mm/);
  });

  it('a viewer sees the drawing but no add or remove controls', () => {
    const withCove = applyPlanCommand(box, {
      type: 'add_ceiling_feature',
      room_id: roomId,
      kind: 'cove',
      offset_mm: 300,
      depth_mm: 150,
    });
    act(() => root.render(<CeilingPanel plan={withCove} run={vi.fn()} readOnly />));
    expect(q('ceil-drawing')).not.toBeNull();
    expect(q('ceil-add')).toBeNull();
    expect(host.querySelector('button[aria-label^="Remove"]')).toBeNull();
  });

  it('parses lengths like the ceiling height field', () => {
    expect(parseFeatureLength('300', 'offset')).toBe(300);
    expect(parseFeatureLength('0.3 m', 'offset')).toBe(300);
    expect(parseFeatureLength('abc', 'offset')).toMatch(/Type the offset/);
  });
});

describe('LeftPanel Ceiling tab', () => {
  // Only the tab list matters here; the other panels are not opened.
  const Panel = LeftPanel as unknown as (p: Record<string, unknown>) => React.JSX.Element;
  const props = {
    onTab: vi.fn(),
    plan: box,
    analysis: undefined as never,
    findings: [],
    ladder: [] as never,
    selection: [] as never,
    units: 'metric' as never,
    planId: null as never,
    run: vi.fn(),
    onSelect: vi.fn(),
  };
  it('AC-05: hidden while plan_ceilings is off, shown when on', () => {
    act(() => root.render(<Panel {...props} tab="layers" />));
    expect([...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).not.toContain(
      'Ceiling',
    );
    act(() => root.render(<Panel {...props} tab="layers" ceilings />));
    expect([...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toContain(
      'Ceiling',
    );
  });
});
