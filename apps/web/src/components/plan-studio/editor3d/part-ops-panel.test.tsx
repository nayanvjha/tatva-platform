// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommands, partOpValues, type PlanCommand } from '@tatva/design';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { furnishedPlan } from '../fixture';
import { OPS_COPY, opsPieceOf, opsSummary } from './part-ops';
import { PartOpsPanel } from './PartOpsPanel';

/**
 * AHS-P05.6: the Operations tab. Each form's Apply is exactly one `edit_part_params` (one undo
 * step) with only that operation's keys; a value out of range or a change the family refuses sends
 * nothing and says why (with the rule id); a plain piece, a locked piece and a viewer are handled.
 */
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function show(over: Partial<ComponentProps<typeof PartOpsPanel>> = {}) {
  const run = vi.fn<(c: PlanCommand | PlanCommand[]) => void>();
  const props: ComponentProps<typeof PartOpsPanel> = {
    plan: furnishedPlan(),
    furnitureId: 'table_1',
    units: 'metric',
    run,
    viewOnly: false,
    ...over,
  };
  act(() => root.render(<PartOpsPanel {...props} />));
  return { run, props };
}

const q = <T extends Element>(testId: string) =>
  host.querySelector<T>(`[data-testid="${testId}"]`)!;
const type = (testId: string, text: string) =>
  act(() => {
    const el = q<HTMLInputElement>(testId);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const choose = (testId: string, value: string) =>
  act(() => {
    const el = q<HTMLSelectElement>(testId);
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
const apply = (op: string) =>
  act(() => {
    q<HTMLFormElement>(`part-op-${op}`).requestSubmit();
  });

describe('PartOpsPanel (AHS-P05.6)', () => {
  it('shows the four forms and the preview label for a modelled piece', () => {
    show();
    for (const op of ['round', 'array', 'cutout', 'mirror'])
      expect(q(`part-op-${op}`)).toBeTruthy();
    expect(q('part-ops-label').textContent).toContain('Geometry preview, not manufacturing-ready');
    expect(q('part-ops-current').textContent).toContain(OPS_COPY.nothingApplied);
  });

  it('array: one edit_part_params with the count and gap', () => {
    const { run } = show();
    type('part-op-array-count', '2');
    type('part-op-array-gap', '100');
    apply('array');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'edit_part_params',
      furniture_id: 'table_1',
      params: { op_array_count: 2, op_array_gap: 100 },
    });
    expect(q('part-op-array-status').textContent).toContain('One undo takes it back');
  });

  it('mirror: one command with the axis word', () => {
    const { run } = show();
    choose('part-op-mirror-axis', 'x');
    apply('mirror');
    expect(run).toHaveBeenCalledWith({
      type: 'edit_part_params',
      furniture_id: 'table_1',
      params: { op_mirror: 'x' },
    });
  });

  it('cut-out: round sends the diameter only; an empty centre is the middle', () => {
    const { run } = show();
    choose('part-op-cutout-shape', 'round');
    expect(host.querySelector('[data-testid="part-op-cutout-depth"]')).toBeNull();
    type('part-op-cutout-width', '80');
    apply('cutout');
    expect(run).toHaveBeenCalledWith({
      type: 'edit_part_params',
      furniture_id: 'table_1',
      params: { op_cutout_shape: 'round', op_cutout_width: 80 },
    });
  });

  it('refuses out of range before anything is sent, with the range', () => {
    const { run } = show();
    type('part-op-round-radius', '40');
    apply('round');
    expect(run).not.toHaveBeenCalled();
    expect(q('part-op-round-refusal').textContent).toMatch(/Radius must be 0 to 25 mm/);
  });

  it('a change the family refuses says why, with its rule id, and sends nothing', () => {
    const { run } = show();
    choose('part-op-cutout-shape', 'rectangle');
    type('part-op-cutout-width', '300');
    type('part-op-cutout-x', '100');
    apply('cutout');
    expect(run).not.toHaveBeenCalled();
    const why = q('part-op-cutout-refusal').textContent;
    expect(why).toMatch(/at least 20 mm inside the edges of the 1200 by 600 mm top/);
    expect(why).toContain('Rule PS-18');
  });

  it('round edges too large for a board name the rule (PS-07)', () => {
    const { run } = show();
    type('part-op-round-radius', '25');
    apply('round');
    expect(run).not.toHaveBeenCalled();
    expect(q('part-op-round-refusal').textContent).toMatch(
      /^.*Round edges of 25 mm are larger than half the \d+ mm board of .*Rule PS-07$/,
    );
  });

  it('fills the forms from the spec after a change (undo or 2D refill them too)', () => {
    const plan = applyPlanCommands(furnishedPlan(), [
      {
        type: 'edit_part_params',
        furniture_id: 'table_1',
        params: { op_array_count: 2, op_array_gap: 50, op_mirror: 'x' },
      },
    ]);
    show({ plan });
    expect(q<HTMLInputElement>('part-op-array-count').value).toBe('2');
    expect(q<HTMLSelectElement>('part-op-mirror-axis').value).toBe('x');
    expect(q('part-ops-current').textContent).toMatch(
      /Array of 2, 50 mm apart; Mirrored left to right/,
    );
  });

  it('a plain piece, nothing selected, a viewer and a locked piece', () => {
    show({ furnitureId: 'sofa_1' });
    expect(host.textContent).toContain(OPS_COPY.plain);
    show({ furnitureId: null });
    expect(host.textContent).toContain(OPS_COPY.none);
    show({ viewOnly: true });
    expect(host.textContent).toContain(OPS_COPY.viewOnly);
    const locked: PlanScene = applyPlanCommands(furnishedPlan(), [
      { type: 'set_furniture_lock', id: 'table_1', locked: true },
    ]);
    const { run } = show({ plan: locked });
    expect(host.textContent).toContain(OPS_COPY.locked);
    expect(q<HTMLButtonElement>('part-op-array').querySelector('button')!.disabled).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it('opsPieceOf: one piece or one part; anything else is none', () => {
    expect(opsPieceOf({ items: [{ kind: 'furniture', id: 'a' }], primary: 0 })).toBe('a');
    expect(opsPieceOf({ items: [{ kind: 'part', id: 'a', part_id: 'top' }], primary: 0 })).toBe(
      'a',
    );
    expect(
      opsPieceOf({
        items: [
          { kind: 'furniture', id: 'a' },
          { kind: 'furniture', id: 'b' },
        ],
        primary: 0,
      }),
    ).toBeNull();
  });

  it('summary words for each operation', () => {
    const plan = applyPlanCommands(furnishedPlan(), [
      {
        type: 'edit_part_params',
        furniture_id: 'table_1',
        params: { op_round_edges: 3, op_cutout_shape: 'round', op_cutout_width: 60 },
      },
    ]);
    const f = plan.furniture.find((x) => x.id === 'table_1')!;
    expect(partOpValues(f.part_spec!.params).round_mm).toBe(3);
    expect(opsSummary(f, 'metric')).toEqual(['Round edges 3 mm', 'Round cut-out 60 mm across']);
  });
});
