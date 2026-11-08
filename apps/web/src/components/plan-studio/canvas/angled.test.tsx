// @vitest-environment jsdom
import type { PlanNode, PlanScene, PlanWall } from '@tatva/contracts';
import { analysePlan, createBlankPlan, provenance, selectOne } from '@tatva/design';
import { createRoot } from 'react-dom/client';
import { Inspector } from '../Inspector';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAngle, parseTypedLength } from '../format';
import { readTypedCorner } from '../TypedEntry';
import { type EditorDriver, installDom, mountEditor } from './test-harness';

/**
 * DS-013 through the real editor in jsdom: typed length and angle, snapping onto an angled wall,
 * a door on an angled wall, the room Sides list and the wall angle field.
 */

/** A plan from closed loops of whole-millimetre corners, with a room in each. */
function loops(rings: [number, number][][], rooms: [string, number, number][]): PlanScene {
  const plan = createBlankPlan('Angled');
  const level = plan.levels[0]!.id;
  const nodes: PlanNode[] = [];
  const walls: PlanWall[] = [];
  const nodeAt = (x: number, y: number) => {
    let n = nodes.find((q) => q.x_mm === x && q.y_mm === y);
    if (!n) {
      n = { id: `n${nodes.length + 1}`, level_id: level, x_mm: x, y_mm: y };
      nodes.push(n);
    }
    return n.id;
  };
  for (const ring of rings)
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      walls.push({
        id: `w${walls.length + 1}`,
        a: nodeAt(p[0], p[1]),
        b: nodeAt(q[0], q[1]),
        thickness_mm: 115,
        kind: 'interior',
        length: provenance('user', Math.hypot(q[0] - p[0], q[1] - p[1])),
      });
    });
  return {
    ...plan,
    nodes,
    walls,
    rooms: rooms.map(([name, x, y], i) => ({
      id: `room${i + 1}`,
      level_id: level,
      name,
      type: 'other' as const,
      anchor: { x_mm: x, y_mm: y },
      finishes: null,
    })),
  };
}

/** A parallelogram whose right side (w2) runs from (5000, 0) up the sheet at 30 degrees. */
const C30 = Math.cos(Math.PI / 6);
const S30 = Math.sin(Math.PI / 6);
const slant: [number, number][] = [
  [0, 0],
  [5_000, 0],
  [Math.round(5_000 + C30 * 3_000), Math.round(-S30 * 3_000)],
  [Math.round(C30 * 3_000), Math.round(-S30 * 3_000)],
];
const tri: [number, number][] = [
  [0, 0],
  [5_000, 0],
  [1_500, 3_500],
];

function typeInto(input: HTMLInputElement, value: string) {
  const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!;
  act(() => {
    desc.set!.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}
function enter(input: HTMLInputElement) {
  act(() => {
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}
const field = (d: EditorDriver, label: string) =>
  [...d.host.querySelectorAll<HTMLLabelElement>('[aria-label="Next corner"] label')]
    .find((l) => l.textContent?.startsWith(label))!
    .querySelector('input')!;

let n = 0;
function mount(p: PlanScene) {
  const key = `ds013-${n++}`;
  return { d: mountEditor(key, p), key };
}

beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('typed length and angle fields (DS-013 sub-task 12)', () => {
  it('read metres, millimetres, feet and inches, and degrees', () => {
    expect(parseTypedLength('3.6 m', 'metric')).toBe(3_600);
    expect(parseTypedLength('3600', 'metric')).toBe(3_600);
    expect(parseTypedLength('360 cm', 'metric')).toBe(3_600);
    expect(parseTypedLength('11 ft 10 in', 'imperial')).toBe(3_607);
    expect(parseTypedLength('12', 'imperial')).toBe(3_658);
    expect(parseTypedLength('142 in', 'imperial')).toBe(3_607);
    expect(parseTypedLength('three metres', 'metric')).toBeNull();
    expect(parseAngle('30')).toBe(30);
    expect(parseAngle('17.3°')).toBe(17.3);
    expect(parseAngle('-45 degrees')).toBe(-45);
    expect(parseAngle('north')).toBeNull();
    expect(readTypedCorner('50', null, 0, 'metric')).toEqual({
      field: 'length',
      message: 'Type a length over 100 mm',
    });
    expect(readTypedCorner('3.6 m', 'up', 0, 'metric')).toMatchObject({ field: 'angle' });
    expect(readTypedCorner('3.6 m', null, 45, 'metric')).toEqual({
      length_mm: 3_600,
      angle_deg: 45,
    });
  });

  it('place a 3.6 m wall at 30 degrees; a bad length keeps the chain open and says why', async () => {
    const { d, key } = mount(createBlankPlan('Typed'));
    // The Wall tool is on for a blank plan; the fields wait for a first corner.
    expect(field(d, 'Length').disabled).toBe(true);
    d.click(1_000, 1_000);
    const length = field(d, 'Length');
    expect(length.disabled).toBe(false);
    typeInto(length, 'abc');
    enter(length);
    expect(d.host.textContent).toContain('Type a length over 100 mm');
    typeInto(length, '3.6 m');
    typeInto(field(d, 'Angle'), '30');
    enter(length);
    d.key('Escape');
    const plan = await d.savedPlan(key);
    expect(plan.walls).toHaveLength(1);
    const [a, b] = [plan.walls[0]!.a, plan.walls[0]!.b].map((id) =>
      plan.nodes.find((x) => x.id === id)!,
    );
    expect([a!.x_mm, a!.y_mm]).toEqual([1_000, 1_000]);
    expect([b!.x_mm, b!.y_mm]).toEqual([1_000 + 3_118, 1_000 - 1_800]);
    d.unmount();
  });
});

describe('angled walls on the canvas (DS-013 sub-task 13)', () => {
  it('snaps a wall end onto an angled wall', async () => {
    const p = loops([slant], [['Slant', 3_000, -700]]);
    const { d, key } = mount(p);
    d.key('w');
    d.click(3_000, -500);
    // About 1,500 mm along the 30 degree wall, a little off it.
    const on = { x: 5_000 + C30 * 1_500, y: -S30 * 1_500 };
    d.pointer('pointermove', on.x + 30, on.y + 25);
    d.click(on.x + 30, on.y + 25);
    d.key('Escape');
    const plan = await d.savedPlan(key);
    const added = plan.walls.find((w) => !p.walls.some((x) => x.id === w.id))!;
    const end = plan.nodes.find((x) => x.id === added.b)!;
    // On the wall's line, within a millimetre.
    const off = (end.x_mm - 5_000) * -S30 - end.y_mm * C30;
    expect(Math.abs(off)).toBeLessThanOrEqual(1);
    d.unmount();
  });

  it('places a door on an angled wall with its swing turned to the wall', async () => {
    const p = loops([slant], [['Slant', 3_000, -700]]);
    const { d, key } = mount(p);
    d.key('d');
    d.click(5_000 + C30 * 1_500 - 20, -S30 * 1_500 + 30);
    const plan = await d.savedPlan(key);
    expect(plan.openings).toHaveLength(1);
    expect(plan.openings[0]!.wall_id).toBe('w2');
    const leaf = d.host.querySelector('line[data-kind="opening"]')!;
    const v = {
      x: Number(leaf.getAttribute('x2')) - Number(leaf.getAttribute('x1')),
      y: Number(leaf.getAttribute('y2')) - Number(leaf.getAttribute('y1')),
    };
    // The open leaf stands square to the 30 degree wall, 900 mm long.
    expect(Math.abs(v.x * C30 + v.y * -S30)).toBeLessThan(1);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(900, 3);
    d.unmount();
  });
});

describe('inspector sides and angle (DS-013 sub-task 14)', () => {
  it('lists every side of a closed polygon room with stretch controls; no rectangle-only control', async () => {
    const p = loops([tri], [['Triangle', 2_000, 1_000]]);
    const { d, key } = mount(p);
    d.key('v');
    d.click(2_000, 1_000, d.find('polygon[data-kind="room"]'));
    const sides = d.host.querySelectorAll('ul[aria-label="Sides"] li');
    expect(sides).toHaveLength(3);
    expect(d.host.querySelector('select[aria-label="Side"]')).toBeNull();
    const a0 = analysePlan(p).rooms[0]!.area_mm2;
    const grow = d.host.querySelector<HTMLButtonElement>('button[aria-label^="Grow side 1"]')!;
    act(() => grow.click());
    const all = d.host.querySelector<HTMLButtonElement>('button[aria-label="Grow all sides"]')!;
    act(() => all.click());
    const plan = await d.savedPlan(key);
    expect(analysePlan(plan).rooms[0]!.area_mm2).toBeGreaterThan(a0);
    d.unmount();
  });

  it('a refused stretch shows the engine reason and changes nothing', () => {
    const p = loops([tri], [['Triangle', 2_000, 1_000]]);
    const { d } = mount(p);
    d.key('v');
    d.click(2_000, 1_000, d.find('polygon[data-kind="room"]'));
    const amount = d.host.querySelector<HTMLInputElement>('input[aria-label="By how much"]')!;
    typeInto(amount, '5 m');
    const shrink = d.host.querySelector<HTMLButtonElement>(
      'button[aria-label="Shrink all sides"]',
    )!;
    act(() => shrink.click());
    expect(d.host.textContent).toMatch(
      /fold the room over itself|under 600 mm across|shorter than 100 mm/,
    );
    d.unmount();
  });

  it('an open room says to close it first', () => {
    const p = loops([tri], [['Triangle', 2_000, 1_000]]);
    const open = { ...p, walls: p.walls.slice(0, 2) };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <Inspector
          plan={open}
          analysis={analysePlan(open)}
          selection={selectOne({ kind: 'room', id: 'room1' })}
          findings={[]}
          units="metric"
          run={() => {}}
          onSelect={() => {}}
        />,
      ),
    );
    expect(host.textContent).toContain('Close this room with walls first.');
    const stretch = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Stretch a side',
    )!;
    expect(stretch.disabled).toBe(true);
    act(() => root.unmount());
  });

  it('the wall panel shows the angle and turns the wall, keeping its length', async () => {
    const p = loops(
      [
        [
          [0, 0],
          [4_000, 0],
          [4_000, 3_000],
          [0, 3_000],
        ],
      ],
      [['Box', 2_000, 1_500]],
    );
    const { d, key } = mount(p);
    d.key('v');
    d.click(2_000, 0, d.find('polygon[data-kind="wall"][data-id="w1"]'));
    const input = [...d.host.querySelectorAll<HTMLLabelElement>('[aria-label="Inspector"] label')]
      .find((l) => l.textContent?.startsWith('Angle in degrees'))!
      .querySelector('input')!;
    expect(input.value).toBe('0');
    typeInto(input, '10');
    enter(input);
    const plan = await d.savedPlan(key);
    const n2 = plan.nodes.find((x) => x.id === 'n2')!;
    expect(Math.round(Math.hypot(n2.x_mm, n2.y_mm))).toBe(4_000);
    expect(n2.y_mm).toBeLessThan(0);
    expect(plan.walls[0]!.length.source).toBe('user');
    d.unmount();
  });
});
