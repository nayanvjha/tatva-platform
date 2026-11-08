// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { roomSizesKey } from '../prefs';
import { type EditorDriver, installDom, mountEditor } from './test-harness';

/**
 * DS-029 tools through the real editor in jsdom: the dimension tool (single and chained), the
 * measure tool (both units, angle, running total, "Keep as dimension"), automatic room sizes.
 */

/** One 4 by 3 m room with its corner at the origin. */
const box = () =>
  applyPlanCommand(createBlankPlan('Box'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });

const nodeAt = (p: PlanScene, x: number, y: number) =>
  p.nodes.find((n) => n.x_mm === x && n.y_mm === y)!.id;

const hud = (d: EditorDriver) => d.host.querySelector('main')?.textContent ?? '';

let n = 0;
let d: EditorDriver | null = null;
function mount(plan: PlanScene) {
  const key = `ann-${++n}`;
  d = mountEditor(key, plan);
  return { d, key };
}

beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  d?.unmount();
  d = null;
});

describe('dimension tool (DS-029)', { timeout: 30_000 }, () => {
  it('two corners and a third click store an aligned dimension that follows the corners', async () => {
    const p = box();
    const { d, key } = mount(p);
    d.key('l');
    d.click(0, 0);
    d.click(4_000, 0);
    d.click(2_000, -600);
    const saved = await d.savedPlan(key);
    expect(saved.dimensions).toEqual([
      {
        id: 'dim1',
        level_id: 'l1',
        kind: 'aligned',
        a: { type: 'node', node_id: nodeAt(p, 0, 0) },
        b: { type: 'node', node_id: nodeAt(p, 4_000, 0) },
        offset_mm: -600,
        layer_id: null,
      },
    ]);
    expect(d.find('line[data-kind="dimension"][data-id="dim1"]')).toBeTruthy();
    expect(d.svg().textContent).toContain('4,000 mm');
    // Each dimension is one undo step.
    d.key('z', { ctrlKey: true });
    expect((await d.savedPlan(key)).dimensions).toEqual([]);
  });

  it('Shift on the placing click carries on in a chain at the same offset; Esc ends it', async () => {
    const { d, key } = mount(box());
    d.key('l');
    d.click(0, 3_000);
    d.click(1_000, 3_000);
    d.pointer('pointerdown', 500, 3_500, null, { shiftKey: true });
    d.pointer('pointerup', 500, 3_500, null, { shiftKey: true });
    d.pointer('pointerdown', 2_500, 3_000, null, { shiftKey: true });
    d.pointer('pointerup', 2_500, 3_000, null, { shiftKey: true });
    d.click(4_000, 3_000);
    let saved = await d.savedPlan(key);
    expect(saved.dimensions.map((x) => x.offset_mm)).toEqual([500, 500, 500]);
    expect(saved.dimensions[1]!.a).toEqual({ type: 'point', x_mm: 1_000, y_mm: 3_000 });
    // After the chain ends, a click starts a new dimension rather than adding one.
    d.click(0, 0);
    d.key('Escape');
    d.click(4_000, 0);
    saved = await d.savedPlan(key);
    expect(saved.dimensions).toHaveLength(3);
  });

  it('a locked dimensions layer gives a hint and adds nothing', async () => {
    const p = applyPlanCommand(box(), { type: 'set_layer', layer: 'dimensions', locked: true });
    const { d, key } = mount(p);
    d.key('l');
    d.click(0, 0);
    expect(hud(d)).toContain('The dimensions layer is locked.');
    d.click(4_000, 0);
    d.click(2_000, -600);
    expect((await d.savedPlan(key)).dimensions).toEqual([]);
  });
});

describe('measure tool (DS-029)', { timeout: 30_000 }, () => {
  it('shows both units and the angle, keeps a running total, and changes nothing', async () => {
    const p = box();
    const { d, key } = mount(p);
    d.key('m');
    d.click(0, 0);
    d.click(4_000, 0);
    expect(hud(d)).toContain('4,000 mm (13 ft 1 in) at 0°');
    d.pointer('pointerdown', 4_000, 3_000, null, { shiftKey: true });
    d.pointer('pointerup', 4_000, 3_000, null, { shiftKey: true });
    expect(hud(d)).toContain('3,000 mm (9 ft 10 in) at 90°');
    expect(hud(d)).toContain('Total 7,000 mm (23 ft 0 in)');
    const saved = await d.savedPlan(key);
    expect(saved.dimensions).toEqual([]);
    expect(saved.walls).toEqual(p.walls);
  });

  it('"Keep as dimension" stores the measured path as dimensions in one undo step', async () => {
    const p = box();
    const { d, key } = mount(p);
    d.key('m');
    d.click(0, 0);
    d.click(4_000, 0);
    d.pointer('pointerdown', 4_000, 3_000, null, { shiftKey: true });
    d.pointer('pointerup', 4_000, 3_000, null, { shiftKey: true });
    const keep = [...d.host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Keep as dimension',
    )!;
    act(() => keep.click());
    const saved = await d.savedPlan(key);
    expect(saved.dimensions.map((x) => [x.a, x.b])).toEqual([
      [
        { type: 'node', node_id: nodeAt(p, 0, 0) },
        { type: 'node', node_id: nodeAt(p, 4_000, 0) },
      ],
      [
        { type: 'node', node_id: nodeAt(p, 4_000, 0) },
        { type: 'node', node_id: nodeAt(p, 4_000, 3_000) },
      ],
    ]);
    expect(hud(d)).not.toContain('Keep as dimension');
    d.key('z', { ctrlKey: true });
    expect((await d.savedPlan(key)).dimensions).toEqual([]);
  });
});

describe('automatic room sizes (DS-029)', { timeout: 30_000 }, () => {
  it('the plan panel switch shows inside sizes on every room and is kept on this device', async () => {
    const p = box();
    const { d, key } = mount(p);
    const t = p.walls[0]!.thickness_mm;
    expect(d.host.querySelectorAll('g[class*="roomSize"]')).toHaveLength(0);
    const box1 = [...d.host.querySelectorAll('label')].find((l) =>
      l.textContent?.includes('Show the width and depth of every room'),
    )!;
    act(() => box1.querySelector('input')!.click());
    expect(d.host.querySelectorAll('g[class*="roomSize"]')).toHaveLength(2);
    expect(d.svg().textContent).toContain(`${(4_000 - t).toLocaleString('en-IN')} mm`);
    expect(JSON.parse(window.localStorage.getItem(roomSizesKey(key))!)).toEqual({
      all: true,
      rooms: {},
    });
    // Not in the plan: plan-2 has no field for it (D-DS-085).
    expect(JSON.stringify(await d.savedPlan(key))).not.toContain('room-sizes');
  });
});

/** Types into a React-controlled input. */
function typeInto(input: HTMLInputElement, value: string) {
  const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!;
  act(() => {
    desc.set!.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}
const button = (d: EditorDriver, text: string) =>
  [...d.host.querySelectorAll('button')].find((b) => b.textContent === text)!;
const noteInput = (d: EditorDriver) =>
  d.host.querySelector<HTMLInputElement>('form[aria-label$="note"] input')!;

describe('notes and labels (DS-029)', { timeout: 30_000 }, () => {
  it('the note tool on a room adds an attached label; markup shows as plain text', async () => {
    const p = box();
    const { d, key } = mount(p);
    d.key('t');
    d.click(1_000, 1_000, d.find('polygon[data-kind="room"]'));
    expect(d.host.textContent).toContain('Attach to Bedroom (moves with it)');
    const text = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    typeInto(noteInput(d), text);
    act(() => button(d, 'Save note').click());
    const saved = await d.savedPlan(key);
    expect(saved.annotations).toEqual([
      {
        id: 'note1',
        level_id: 'l1',
        kind: 'room_note',
        at: { x_mm: 1_000, y_mm: 1_000 },
        text,
        target_id: p.rooms[0]!.id,
        rotation_deg: 0,
        size: 'medium',
        layer_id: null,
      },
    ]);
    const el = d.find('text[data-kind="annotation"][data-id="note1"]');
    expect(el.textContent).toBe(text);
    expect(el.children).toHaveLength(0);
    expect(d.host.querySelector('svg script, svg img')).toBeNull();
  });

  it('Escape in the field cancels and adds nothing', async () => {
    const { d, key } = mount(box());
    d.key('t');
    d.click(500, 500);
    typeInto(noteInput(d), 'Not this one');
    act(() => {
      noteInput(d).dispatchEvent(
        new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(d.host.querySelector('form[aria-label$="note"]')).toBeNull();
    expect((await d.savedPlan(key)).annotations).toEqual([]);
  });

  it('double-click edits, drag moves, Delete removes: each one undo step', async () => {
    const p = applyPlanCommand(box(), {
      type: 'add_annotation',
      text: 'Check beam',
      at: { x_mm: 1_000, y_mm: 1_000 },
    });
    const { d, key } = mount(p);
    d.key('v');
    const note = () => d.find('text[data-kind="annotation"][data-id="note1"]');
    act(() => {
      note().dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    });
    expect(noteInput(d).value).toBe('Check beam');
    typeInto(noteInput(d), 'Beam checked');
    act(() => button(d, 'Save note').click());
    expect((await d.savedPlan(key)).annotations[0]!.text).toBe('Beam checked');
    d.drag([1_000, 1_000], [2_000, 1_500], note());
    expect((await d.savedPlan(key)).annotations[0]!.at).toEqual({ x_mm: 2_000, y_mm: 1_500 });
    d.key('Delete');
    expect((await d.savedPlan(key)).annotations).toEqual([]);
    d.key('z', { ctrlKey: true });
    d.key('z', { ctrlKey: true });
    expect((await d.savedPlan(key)).annotations[0]).toMatchObject({
      text: 'Beam checked',
      at: { x_mm: 1_000, y_mm: 1_000 },
    });
  });
});

describe('layers panel (DS-029)', { timeout: 30_000 }, () => {
  const tab = (d: EditorDriver, name: string) => {
    const b = [...d.host.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find((x) =>
      x.textContent?.startsWith(name),
    )!;
    act(() => {
      b.click();
    });
  };
  const toggle = (d: EditorDriver, layer: string, which: 0 | 1) => {
    const b = d.host.querySelectorAll<HTMLButtonElement>(`li[data-layer="${layer}"] button`)[
      which
    ]!;
    act(() => {
      b.click();
    });
  };

  it('hides and locks layers, each one undo step; hidden is not drawn, locked is not picked', async () => {
    const { d, key } = mount(box());
    tab(d, 'Layers');
    expect(d.host.querySelectorAll('li[data-layer]')).toHaveLength(8);
    expect(d.host.querySelector('li[data-layer="furniture"]')!.textContent).toContain(
      'No furniture yet',
    );
    toggle(d, 'rooms', 0);
    expect(d.host.querySelector('polygon[data-kind="room"]')).toBeNull();
    expect(d.svg().textContent).not.toContain('Bedroom');
    toggle(d, 'walls', 1);
    expect(d.host.querySelector('polygon[data-kind="wall"]')).toBeNull();
    expect(d.host.querySelectorAll('svg polygon').length).toBeGreaterThan(0);
    const lockBtn = d.host.querySelectorAll('li[data-layer="walls"] button')[1]!;
    expect(lockBtn.getAttribute('aria-pressed')).toBe('true');
    expect(lockBtn.textContent).toContain('Locked');
    d.key('w');
    d.click(6_000, 0);
    expect(hud(d)).toContain('The walls layer is locked.');
    let saved = await d.savedPlan(key);
    expect(saved.layers.find((l) => l.system_key === 'rooms')!.visible).toBe(false);
    expect(saved.layers.find((l) => l.system_key === 'walls')!.locked).toBe(true);
    expect(saved.walls).toHaveLength(4);
    // Furniture has nothing to lock: the button explains instead.
    toggle(d, 'furniture', 1);
    expect(d.host.textContent).toContain('No furniture yet: nothing to lock yet.');
    d.key('z', { ctrlKey: true });
    saved = await d.savedPlan(key);
    expect(saved.layers.find((l) => l.system_key === 'walls')!.locked).toBe(false);
    expect(saved.layers.find((l) => l.system_key === 'rooms')!.visible).toBe(false);
  });

  it('a finding on a hidden layer says so in Checks', () => {
    const open = applyPlanCommand(
      applyPlanCommand(createBlankPlan('Open'), {
        type: 'add_room',
        name: 'Hall',
        room_type: 'living',
        x_mm: 500,
        y_mm: 500,
      }),
      { type: 'set_layer', layer: 'rooms', visible: false },
    );
    const { d } = mount(open);
    tab(d, 'Checks');
    expect(d.host.textContent).toContain('On a hidden layer: Rooms.');
  });
});

describe('save and reload (DS-029)', { timeout: 30_000 }, () => {
  it('dimensions, notes and layer states come back identical after a reload', async () => {
    let p = box();
    p = applyPlanCommand(p, {
      type: 'add_dimension',
      a: { type: 'node', node_id: nodeAt(p, 0, 0) },
      b: { type: 'node', node_id: nodeAt(p, 4_000, 0) },
      offset_mm: -600,
    });
    p = applyPlanCommand(p, {
      type: 'add_annotation',
      text: 'Keep',
      at: { x_mm: 100, y_mm: 100 },
      target_id: p.rooms[0]!.id,
      size: 'small',
    });
    const first = mount(p);
    first.d.key('t');
    first.d.click(2_000, 2_000);
    typeInto(noteInput(first.d), 'Second note');
    act(() => button(first.d, 'Save note').click());
    const before = await first.d.savedPlan(first.key);
    first.d.unmount();
    // Reload: a new editor from what this device stored.
    const again = mountEditor(first.key, before);
    d = again;
    const after = await again.savedPlan(first.key);
    expect(after.dimensions).toEqual(before.dimensions);
    expect(after.annotations).toEqual(before.annotations);
    expect(after.layers).toEqual(before.layers);
    expect(after.annotations).toHaveLength(2);
    expect(again.find('text[data-kind="annotation"][data-id="note2"]').textContent).toBe(
      'Second note',
    );
  });
});

describe('context menu (DS-029)', { timeout: 30_000 }, () => {
  const menu = (d: EditorDriver) => d.host.ownerDocument.querySelector('[role="menu"]');
  const items = (d: EditorDriver) =>
    [...(menu(d)?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])].map((b) =>
      b.getAttribute('data-menu'),
    );

  it('right-click on a wall selects it and offers the actions that fit; Delete works', async () => {
    const p = box();
    const { d, key } = mount(p);
    d.key('v');
    const w = d.find(`polygon[data-kind="wall"][data-id="${p.walls[0]!.id}"]`);
    const c = d.toClient(2_000, 0);
    act(() => {
      w.dispatchEvent(
        new window.MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: c.x,
          clientY: c.y,
          button: 2,
        }),
      );
    });
    expect(menu(d)?.getAttribute('aria-label')).toBe('Actions for 1 wall');
    expect(items(d)).toEqual([
      'delete',
      'duplicate',
      'rotate-left',
      'rotate-right',
      'add-dimension',
      'add-note',
      'lock-layer',
      'hide-layer',
      'properties',
      'select-kind',
      'shortcuts',
    ]);
    expect(document.activeElement?.getAttribute('data-menu')).toBe('delete');
    act(() => {
      menu(d)!.querySelector<HTMLButtonElement>('[data-menu="add-dimension"]')!.click();
    });
    expect(menu(d)).toBeNull();
    const saved = await d.savedPlan(key);
    expect(saved.dimensions).toHaveLength(1);
    expect(saved.dimensions[0]).toMatchObject({
      a: { type: 'node', node_id: p.walls[0]!.a },
      b: { type: 'node', node_id: p.walls[0]!.b },
    });
  });

  it('Shift+F10 opens it at the selection; arrow keys move and Escape closes', () => {
    const p = box();
    const { d } = mount(p);
    d.key('v');
    d.click(2_000, 0, d.find(`polygon[data-kind="wall"][data-id="${p.walls[0]!.id}"]`));
    d.svg().focus();
    d.key('F10', { shiftKey: true });
    expect(menu(d)).not.toBeNull();
    const press = (key: string) =>
      act(() => {
        document.activeElement!.dispatchEvent(
          new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        );
      });
    press('ArrowDown');
    expect(document.activeElement?.getAttribute('data-menu')).toBe('duplicate');
    press('End');
    expect(document.activeElement?.getAttribute('data-menu')).toBe('shortcuts');
    press('ArrowDown');
    expect(document.activeElement?.getAttribute('data-menu')).toBe('delete');
    press('Escape');
    expect(menu(d)).toBeNull();
    // The Menu key opens it too, with nothing selected: plan actions.
    d.key('Escape');
    d.key('ContextMenu');
    expect(menu(d)?.getAttribute('aria-label')).toBe('Plan actions');
    expect(items(d)).toEqual(['add-dimension', 'add-note', 'shortcuts']);
  });
});
