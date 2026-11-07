// @vitest-environment jsdom
import type { PlanOpening, PlanScene } from '@tatva/contracts';
import {
  applyPlanCommand,
  applyPlanCommands,
  createBlankPlan,
  type PlanCommand,
} from '@tatva/design';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SNAP_BACK_KEY } from '../prefs';
import { type EditorDriver, installDom, mountEditor } from './test-harness';

/**
 * DS-028 gestures through the real editor in jsdom: box selection both ways, Shift-click, group
 * move, rotate, duplicate, delete and room drag, each one undo step; the pan change; the live
 * cut-off warning and snap back. Each step's plan is checked against the engine's own result.
 */

const rect = (p: PlanScene, x: number, name: string, w = 3_000, h = 4_000) =>
  applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: x,
    y_mm: 0,
    w_mm: w,
    h_mm: h,
    name,
    room_type: 'bedroom',
  });
/** A, B and C in a row; walls w1 to w4 are A's, w5 to w7 B's, w8 to w10 C's. */
const row = () => rect(rect(rect(createBlankPlan('Row'), 0, 'A'), 3_000, 'B'), 6_000, 'C');
const box = () => rect(createBlankPlan('Box'), 0, 'Bedroom', 4_000, 3_000);

const geometry = (p: PlanScene) => ({
  nodes: p.nodes,
  walls: p.walls,
  openings: p.openings,
  rooms: p.rooms,
});

const wall = (d: EditorDriver, id: string) => d.find(`polygon[data-kind="wall"][data-id="${id}"]`);
const room = (d: EditorDriver, id: string) => d.find(`polygon[data-kind="room"][data-id="${id}"]`);
const inspector = (d: EditorDriver) => d.find('aside[aria-label="Inspector"]').textContent ?? '';
const hud = (d: EditorDriver) => d.host.querySelector('main')?.textContent ?? '';
const viewBox = (d: EditorDriver) => d.svg().getAttribute('viewBox');

let id = 0;
async function saved(d: EditorDriver, key: string) {
  return geometry(await d.savedPlan(key));
}

function mount(plan: PlanScene) {
  const key = `sel-${++id}`;
  return { d: mountEditor(key, plan), key };
}

beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('selecting (DS-028)', { timeout: 30_000 }, () => {
  it('a box left to right picks what is wholly inside; right to left what it touches', () => {
    const { d } = mount(row());
    d.drag([-500, -500], [3_200, 4_500], null);
    expect(inspector(d)).toContain('5 selected');
    expect(inspector(d)).toContain('1 room, 4 walls');
    d.drag([3_500, 2_000], [2_500, 1_000], null);
    expect(inspector(d)).toContain('3 selected');
    expect(inspector(d)).toContain('2 rooms, 1 wall');
    // A click on empty canvas clears.
    d.click(-800, -800);
    expect(inspector(d)).toContain('Plan');
    d.unmount();
  });

  it('Shift-click adds and removes; Escape clears, then returns to the Select tool', () => {
    const { d } = mount(row());
    d.click(1_500, 0, wall(d, 'w1'));
    d.pointer('pointerdown', 4_500, 0, wall(d, 'w5'), { shiftKey: true });
    d.pointer('pointerup', 4_500, 0, wall(d, 'w5'), { shiftKey: true });
    expect(inspector(d)).toContain('2 walls');
    d.pointer('pointerdown', 4_500, 0, wall(d, 'w5'), { shiftKey: true });
    d.pointer('pointerup', 4_500, 0, wall(d, 'w5'), { shiftKey: true });
    expect(inspector(d)).toContain('Wall');
    expect(inspector(d)).not.toContain('selected');
    d.key('Escape');
    expect(inspector(d)).toContain('Plan');
    d.unmount();
  });
});

describe('moving and editing a selection, one undo step each (DS-028)', { timeout: 30_000 }, () => {
  it('group move by dragging a selected wall', async () => {
    const plan = row();
    const { d, key } = mount(plan);
    d.click(3_000, 2_000, wall(d, 'w2'));
    d.pointer('pointerdown', 6_000, 2_000, wall(d, 'w6'), { shiftKey: true });
    d.pointer('pointerup', 6_000, 2_000, wall(d, 'w6'), { shiftKey: true });
    d.drag([3_000, 2_000], [3_500, 2_000], wall(d, 'w2'));
    const expected = applyPlanCommand(plan, {
      type: 'move_elements',
      node_ids: plan.nodes
        .filter((n) =>
          plan.walls.some(
            (w) => (w.id === 'w2' || w.id === 'w6') && (w.a === n.id || w.b === n.id),
          ),
        )
        .map((n) => n.id),
      dx_mm: 500,
      dy_mm: 0,
    });
    expect(await saved(d, key)).toEqual(geometry(expected));
    d.key('z', { ctrlKey: true });
    expect(await saved(d, key)).toEqual(geometry(plan));
    d.unmount();
  });

  it('arrow keys nudge; a held key is one undo step', async () => {
    const plan = box();
    const { d, key } = mount(plan);
    d.click(4_000, 1_500, wall(d, 'w2'));
    d.key('ArrowRight');
    d.key('ArrowRight', { repeat: true });
    d.key('ArrowRight', { repeat: true });
    d.key('ArrowRight', { type: 'keyup' });
    const step: PlanCommand = {
      type: 'move_elements',
      node_ids: ['n2', 'n3'],
      dx_mm: 100,
      dy_mm: 0,
    };
    expect(await saved(d, key)).toEqual(geometry(applyPlanCommands(plan, [step, step, step])));
    d.key('z', { ctrlKey: true });
    expect(await saved(d, key)).toEqual(geometry(plan));
    d.unmount();
  });

  it('rotate with ] and duplicate with Ctrl + D', async () => {
    const plan = box();
    const roomId = plan.rooms[0]!.id;
    const { d, key } = mount(plan);
    d.click(2_000, 1_500, room(d, roomId));
    d.key(']');
    const turned = applyPlanCommand(plan, {
      type: 'rotate_elements',
      node_ids: ['n1', 'n2', 'n3', 'n4'],
      quarter_turns: 1,
      centre: { x_mm: 2_000, y_mm: 1_500 },
    });
    expect(await saved(d, key)).toEqual(geometry(turned));
    d.key('z', { ctrlKey: true });
    d.key('d', { ctrlKey: true });
    const copied = applyPlanCommand(plan, {
      type: 'duplicate_elements',
      ids: [roomId],
      dx_mm: 5_000,
      dy_mm: 0,
    });
    expect(await saved(d, key)).toEqual(geometry(copied));
    // The copy is selected: one room and its four walls.
    expect(inspector(d)).toContain('1 room, 4 walls');
    d.key('z', { ctrlKey: true });
    expect(await saved(d, key)).toEqual(geometry(plan));
    d.unmount();
  });

  it('Delete removes the whole set in one step', async () => {
    const plan = box();
    const { d, key } = mount(plan);
    d.drag([-500, -500], [4_500, 3_500], null);
    d.key('Delete');
    const after = await d.savedPlan(key);
    expect(after.walls).toEqual([]);
    expect(after.rooms).toEqual([]);
    d.key('z', { ctrlKey: true });
    expect(await saved(d, key)).toEqual(geometry(plan));
    d.unmount();
  });

  it('dragging a selected room moves shared walls; neighbours resize', async () => {
    const plan = row();
    const b = plan.rooms.find((r) => r.name === 'B')!.id;
    const { d, key } = mount(plan);
    d.click(4_500, 2_000, room(d, b));
    d.drag([4_500, 2_000], [5_000, 2_000], room(d, b));
    const expected = applyPlanCommand(plan, { type: 'move_room', id: b, dx_mm: 500, dy_mm: 0 });
    expect(await saved(d, key)).toEqual(geometry(expected));
    d.key('z', { ctrlKey: true });
    expect(await saved(d, key)).toEqual(geometry(plan));
    d.unmount();
  });
});

describe('pan gesture change (DS-028, D-DS-038)', { timeout: 30_000 }, () => {
  it('Shift-drag selects instead of panning and shows the hint once; Space-drag and the middle button pan', () => {
    const { d } = mount(row());
    const before = viewBox(d);
    d.pointer('pointerdown', -500, -500, null, { shiftKey: true });
    expect(hud(d)).toContain('Pan now uses Space and drag');
    d.pointer('pointermove', 1_000, 1_000, null, { shiftKey: true });
    d.pointer('pointerup', 3_200, 4_500, null, { shiftKey: true });
    expect(viewBox(d)).toBe(before);
    d.key(' ');
    d.drag([0, 0], [1_000, 0], null);
    d.key(' ', { type: 'keyup' });
    expect(viewBox(d)).not.toBe(before);
    const panned = viewBox(d);
    d.pointer('pointerdown', 0, 0, null, { button: 1 });
    d.pointer('pointermove', 0, 1_000, null, { button: 1 });
    d.pointer('pointerup', 0, 1_000, null, { button: 1 });
    expect(viewBox(d)).not.toBe(panned);
    d.unmount();
  });
});

const door = (wall_id: string, offset_mm: number, idv: string): PlanOpening => ({
  id: idv,
  wall_id,
  kind: 'door',
  offset_mm,
  width_mm: 900,
  height_mm: 2_100,
  sill_mm: 0,
  swing: 'left',
  side: 1,
  provenance: { source: 'user', confidence: null, uncertainty_mm: 10, note: null },
});

/** The design test's home: A's only door is in the long wall at 2.4 m; dragging B left by 1 m
 * puts that door under B and cuts A off. */
function cutPlan(): PlanScene {
  const base = createBlankPlan('Cut');
  const level = base.levels[0]!.id;
  const n = (idv: string, x: number, y: number) => ({ id: idv, level_id: level, x_mm: x, y_mm: y });
  const prov = { source: 'user' as const, confidence: null, uncertainty_mm: 10, note: null };
  const w = (idv: string, a: string, b: string) => ({
    id: idv,
    a,
    b,
    thickness_mm: 115,
    kind: 'interior' as const,
    length: prov,
  });
  const r = (idv: string, name: string, x: number, y: number) => ({
    id: idv,
    level_id: level,
    name,
    type: 'bedroom' as const,
    anchor: { x_mm: x, y_mm: y },
    finishes: null,
  });
  return {
    ...base,
    nodes: [
      n('n1', 0, 0),
      n('n2', 3_000, 0),
      n('n3', 6_000, 0),
      n('n4', 6_000, 3_000),
      n('n5', 6_000, 6_000),
      n('n6', 0, 6_000),
      n('n7', 0, 3_000),
      n('n8', 3_000, 3_000),
    ],
    walls: [
      w('top1', 'n1', 'n2'),
      w('top2', 'n2', 'n3'),
      w('right', 'n3', 'n5'),
      w('bottom', 'n5', 'n6'),
      w('left', 'n6', 'n1'),
      w('long', 'n7', 'n4'),
      w('mid', 'n2', 'n8'),
    ],
    openings: [door('long', 2_400, 'da'), door('long', 4_500, 'db'), door('bottom', 3_000, 'din')],
    rooms: [
      r('ra', 'Bedroom 1', 1_500, 1_500),
      r('rb', 'Bedroom 2', 4_500, 1_500),
      r('rh', 'Hall', 3_000, 4_500),
    ],
  };
}

async function pause(ms: number) {
  await act(async () => {
    await new Promise((res) => setTimeout(res, ms));
  });
}

describe('live cut-off warning and snap back (DS-028)', { timeout: 30_000 }, () => {
  it('warns while dragging; with snap back on, release undoes the move and says why', async () => {
    window.localStorage.setItem(SNAP_BACK_KEY, '1');
    const plan = cutPlan();
    const { d, key } = mount(plan);
    d.click(4_500, 1_500, room(d, 'rb'));
    d.pointer('pointerdown', 4_500, 1_500, room(d, 'rb'));
    for (let i = 1; i <= 8; i++) d.pointer('pointermove', 4_500 - i * 125, 1_500);
    await pause(200);
    expect(hud(d)).toContain('Bedroom 1 would be cut off from the entrance.');
    expect(d.host.querySelector('svg text')?.closest('svg')).toBeTruthy();
    d.pointer('pointerup', 3_500, 1_500);
    expect(hud(d)).toContain('Move undone: Bedroom 1 would be cut off from the entrance');
    expect(await saved(d, key)).toEqual(geometry(plan));
    d.unmount();
  });

  it('with snap back off, the move is kept and the finding shows in Checks', async () => {
    const plan = cutPlan();
    const { d, key } = mount(plan);
    d.click(4_500, 1_500, room(d, 'rb'));
    d.drag([4_500, 1_500], [3_500, 1_500], room(d, 'rb'));
    const expected = applyPlanCommand(plan, {
      type: 'move_room',
      id: 'rb',
      dx_mm: -1_000,
      dy_mm: 0,
    });
    expect(await saved(d, key)).toEqual(geometry(expected));
    expect(d.find('aside[aria-label="Assistant and checks"]').textContent).toContain(
      'cannot be reached through a door from the entrance',
    );
    d.unmount();
  });
});
