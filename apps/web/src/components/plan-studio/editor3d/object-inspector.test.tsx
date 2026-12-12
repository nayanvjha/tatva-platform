// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import type * as DesignModule from '@tatva/design';
import {
  applyPlanCommands,
  EMPTY_SELECTION,
  partItem,
  type PlanCommand,
  type SelectionSet,
} from '@tatva/design';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { furnishedPlan } from '../fixture';
import { INSPECTOR_COPY } from './inspector3d';
import { ObjectInspector3D } from './ObjectInspector3D';

vi.mock('../real-products', async () => {
  const d = await vi.importActual<typeof DesignModule>('@tatva/design');
  return { useCatalogueFinishes: () => d.CODE_FINISHES };
});

/**
 * AHS-P05.4: the 3D editor's object inspector. Every committed field is exactly one `run` call
 * (one undo step); a value out of range is refused with the range and nothing is sent; catalogue
 * sizes, locked pieces and view-only plans are read only; units are typed in the person's units
 * and sent as integer millimetres; two pieces show "Mixed" where they differ.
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

const one = (id: string): SelectionSet => ({ items: [{ kind: 'furniture', id }], primary: 0 });

function show(over: Partial<ComponentProps<typeof ObjectInspector3D>> = {}) {
  const run = vi.fn<(c: PlanCommand | PlanCommand[]) => void>();
  const props: ComponentProps<typeof ObjectInspector3D> = {
    plan: furnishedPlan(),
    selection: one('sofa_1'),
    findings: [],
    units: 'metric',
    run,
    pro: false,
    viewOnly: false,
    onSelect: () => {},
    onBack: () => {},
    inspector: <p data-testid="inspector-2d">2D inspector</p>,
    ...over,
  };
  act(() => root.render(<ObjectInspector3D {...props} />));
  return { run, props };
}

const field = (testId: string) =>
  host.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-testid="${testId}"]`);
const setValue = (el: HTMLInputElement, text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const enter = (el: Element) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
const blur = (el: Element) =>
  act(() => {
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((e) => e.textContent);
const text = () => host.textContent ?? '';

describe('ObjectInspector3D (AHS-P05.4)', () => {
  it('a plain piece: width is one resize_furniture, Enter then leaving the field sends once', () => {
    const { run } = show();
    const width = field('inspector-width') as HTMLInputElement;
    expect(width.value).toBe('1,800 mm');
    setValue(width, '2000');
    enter(width);
    blur(width);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'resize_furniture',
      id: 'sofa_1',
      width_mm: 2000,
      depth_mm: 800,
    });
    // Simple: no height for a plain piece, no lock, no parameters; position is typed too.
    expect(field('inspector-height')).toBeNull();
    expect(field('inspector-x')).not.toBeNull();
    expect(text()).not.toContain(INSPECTOR_COPY.lock);
  });

  it('refuses out of range with the range and sends nothing; the typed value is not clamped', () => {
    const { run } = show();
    const width = field('inspector-width') as HTMLInputElement;
    setValue(width, '7000');
    enter(width);
    expect(run).not.toHaveBeenCalled();
    expect(alerts()).toEqual(['Width must be 100 to 6,000 mm.']);
    expect(width.value).toBe('7000');
    expect(width.getAttribute('aria-invalid')).toBe('true');
    // Typing the size it already has clears the reason; nothing is sent.
    setValue(width, '1,800 mm');
    enter(width);
    expect(alerts()).toEqual([]);
    setValue(width, '7000');
    enter(width);
    setValue(width, 'wide');
    blur(width);
    expect(run).not.toHaveBeenCalled();
    expect(alerts()[0]).toContain('type a length');
  });

  it('imperial: typed in feet and inches, sent as whole millimetres', () => {
    const { run } = show({ units: 'imperial' });
    const depth = field('inspector-depth') as HTMLInputElement;
    setValue(depth, '3 ft');
    enter(depth);
    expect(run).toHaveBeenCalledWith({
      type: 'resize_furniture',
      id: 'sofa_1',
      width_mm: 1800,
      depth_mm: 914,
    });
  });

  it('a turn is one rotate_furniture; the current turn is pressed', () => {
    const { run } = show();
    const turn = (deg: number) =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${deg} degrees"]`)!;
    expect(turn(0).getAttribute('aria-pressed')).toBe('true');
    act(() => turn(90).click());
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'rotate_furniture', id: 'sofa_1', rotation_deg: 90 });
  });

  it('a modelled table sizes through its own params; Professional shows every parameter', () => {
    const { run } = show({ selection: one('table_1'), pro: true });
    const width = field('inspector-param-overall_width') as HTMLInputElement;
    expect(width).not.toBeNull();
    setValue(width, '1500');
    enter(width);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'edit_part_params',
      furniture_id: 'table_1',
      params: { overall_width: 1500 },
    });
    // Height is the table's own `table_height`; other params are listed under Parameters.
    expect(field('inspector-param-table_height')).not.toBeNull();
    const params = host.querySelector('[data-testid="inspector3d-params"]')!;
    expect(params.textContent).toContain('Top thickness');
    expect(params.textContent).not.toMatch(/_/);
    const top = field('inspector-param-top_thickness') as HTMLInputElement;
    setValue(top, '100');
    enter(top);
    expect(run).toHaveBeenCalledTimes(1);
    expect(alerts()).toEqual(['Top thickness must be 12 to 60 mm.']);
    // Position, lock and source in Professional.
    expect(field('inspector-x')).not.toBeNull();
    expect(text()).toContain(INSPECTOR_COPY.lock);
    expect(field('inspector-source')!.textContent).toBe('Tatva standard size, estimate');
  });

  it('Simple on a modelled table: width, depth and height only', () => {
    show({ selection: one('table_1') });
    expect(field('inspector-param-overall_width')).not.toBeNull();
    expect(field('inspector-param-table_height')).not.toBeNull();
    expect(host.querySelector('[data-testid="inspector3d-params"]')).toBeNull();
    expect(field('inspector-source')).toBeNull();
  });

  it('position: typed X is one move_furniture to an absolute centre', () => {
    const { run } = show({ pro: true });
    const x = field('inspector-x') as HTMLInputElement;
    setValue(x, '7200');
    enter(x);
    expect(run).toHaveBeenCalledWith({
      type: 'move_furniture',
      id: 'sofa_1',
      to: { x_mm: 7200, y_mm: 2000 },
    });
  });

  it("the engine's own checks refuse a change first: a move out of every room is not sent", () => {
    const { run } = show({ pro: true });
    const x = field('inspector-x') as HTMLInputElement;
    setValue(x, '40000');
    enter(x);
    expect(run).not.toHaveBeenCalled();
    expect(alerts()).toHaveLength(1);
  });

  it('a catalogue size is read only and labelled "Catalogue size"', () => {
    const plan = furnishedPlan();
    const listed: PlanScene = {
      ...plan,
      furniture: plan.furniture.map((f) =>
        f.id === 'sofa_1' ? { ...f, size: { ...f.size, source: 'catalogue_listed' } } : f,
      ),
    };
    show({ plan: listed });
    expect(field('inspector-width')!.tagName).toBe('SPAN');
    expect(host.querySelector('[data-testid="inspector3d-fixed"]')!.textContent).toBe(
      'Catalogue size',
    );
  });

  it('a locked piece and a view-only plan show values, no fields and no actions', () => {
    const locked = applyPlanCommands(furnishedPlan(), [
      { type: 'set_furniture_lock', id: 'sofa_1', locked: true },
    ]);
    show({ plan: locked, pro: true });
    expect(host.querySelectorAll('input:not([type="checkbox"])')).toHaveLength(0);
    expect(host.querySelector('[data-testid="inspector3d-locked"]')!.textContent).toBe('Locked');
    expect(text()).toContain(INSPECTOR_COPY.lockedHint);
    // The lock itself stays one action away, in Simple too.
    expect(host.querySelector('input[type="checkbox"]')).not.toBeNull();
    show({ plan: locked });
    expect(host.querySelector('input[type="checkbox"]')).not.toBeNull();

    show({ viewOnly: true, pro: true });
    expect(host.querySelectorAll('input')).toHaveLength(0);
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(field('inspector-width')!.textContent).toBe('1,800 mm');
  });

  it('a part: its finish is one set_part_finish; Professional shows its sizes', () => {
    const plan = furnishedPlan();
    const partId = plan.furniture.find((f) => f.id === 'table_1')!.part_spec!.parts[0]!.id;
    const { run } = show({
      plan,
      selection: { items: [partItem('table_1', partId)], primary: 0 },
      pro: true,
    });
    expect(host.querySelector('[data-testid="inspector3d-part"]')).not.toBeNull();
    // AHS-P05.7: the part's finish is in the materials panel, on the selected part.
    const swatch = host.querySelector<HTMLButtonElement>('[data-testid^="swatch-"]')!;
    const first = swatch.dataset.testid!.slice(7);
    act(() => swatch.click());
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'set_part_finish',
      furniture_id: 'table_1',
      part_id: partId,
      finish_id: first,
    });
  });

  it('two pieces: "Mixed" where they differ, and one change sets both (one run call)', () => {
    const sel: SelectionSet = {
      items: [
        { kind: 'furniture', id: 'sofa_1' },
        { kind: 'furniture', id: 'lamp_1' },
      ],
      primary: 1,
    };
    const { run } = show({ selection: sel });
    const shared = host.querySelector('[data-testid="inspector3d-shared"]')!;
    const width = shared.querySelector('input')!;
    expect(width.value).toBe('');
    expect(width.placeholder).toBe('Mixed');
    setValue(width, '900');
    enter(width);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toEqual([
      { type: 'resize_furniture', id: 'sofa_1', width_mm: 900, depth_mm: 800 },
      { type: 'resize_furniture', id: 'lamp_1', width_mm: 900, depth_mm: 300 },
    ]);
    // The 2D inspector (MultiPanel) is reused below for the group actions.
    expect(host.querySelector('[data-testid="inspector-2d"]')).not.toBeNull();
  });

  it('nothing selected, and a room: one sentence; Professional reuses the 2D inspector', () => {
    show({ selection: EMPTY_SELECTION });
    expect(text()).toBe(INSPECTOR_COPY.none);
    const plan = furnishedPlan();
    const room: SelectionSet = { items: [{ kind: 'room', id: plan.rooms[0]!.id }], primary: 0 };
    show({ plan, selection: room });
    expect(text()).toContain(INSPECTOR_COPY.elsewhereRoom);
    // AHS-P05.7: a room's finishes are in the materials panel, in both modes.
    expect(host.querySelector('[data-testid="materials-panel"]')).not.toBeNull();
    show({ plan, selection: room, pro: true });
    expect(host.querySelector('[data-testid="inspector-2d"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="materials-panel"]')).not.toBeNull();
    show({ plan, selection: room, pro: true, viewOnly: true });
    expect(host.querySelector('[data-testid="inspector-2d"]')).toBeNull();
    expect(host.querySelectorAll('button, input')).toHaveLength(0);
    expect(text()).toContain(INSPECTOR_COPY.elsewhereViewOnly);
  });

  it('every field has a label', () => {
    show({ selection: one('table_1'), pro: true });
    for (const el of host.querySelectorAll('input, select')) {
      expect(el.closest('label')?.textContent?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });
});
