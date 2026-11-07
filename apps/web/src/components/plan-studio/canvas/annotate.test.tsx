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

describe('dimension tool (DS-029)', () => {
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

describe('measure tool (DS-029)', () => {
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

describe('automatic room sizes (DS-029)', () => {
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
