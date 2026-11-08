// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createBlankPlan, gridPlan } from '@tatva/design';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type EditorDriver, installDom, mountEditor } from './test-harness';

/**
 * DS-027 behaviour script: the same pointer and key sequence through the real editor must give
 * byte-identical plan JSON before and after the canvas performance work. The expected JSON was
 * written by the canvas before any change (commit 2 of DS-027); regenerate it only on purpose,
 * with UPDATE_PLAN_BEHAVIOUR=1, and say why in the commit.
 */
// Vitest runs from apps/web (jsdom gives import.meta.url a non-file scheme).
const GOLDEN = resolve(process.cwd(), 'src/components/plan-studio/canvas/behaviour.golden.json');

function nodeAt(d: EditorDriver, x: number, y: number) {
  const el = [...d.host.querySelectorAll('circle[data-kind="node"]')].find(
    (c) => c.getAttribute('cx') === String(x) && c.getAttribute('cy') === String(y),
  );
  if (!el) throw new Error(`No handle at ${x}, ${y}`);
  return el;
}

const wall = (d: EditorDriver, id: string) => d.find(`polygon[data-kind="wall"][data-id="${id}"]`);

async function blankSequence() {
  const d = mountEditor('behaviour-blank', createBlankPlan('Behaviour blank'));
  // Wall chain round a room (the Wall tool is on for a blank plan), hovering between clicks.
  const corners: [number, number][] = [
    [1_000, 1_000],
    [5_000, 1_000],
    [5_000, 4_000],
    [1_000, 4_000],
    [1_000, 1_000],
  ];
  for (const [x, y] of corners) {
    d.pointer('pointermove', x - 230, y + 170);
    d.pointer('pointermove', x + 40, y - 30);
    d.click(x + 40, y - 30);
  }
  d.key('Escape');
  // A door and a window.
  d.key('d');
  d.click(3_000, 1_040);
  d.key('n');
  d.click(4_970, 2_500);
  // Drag a wall.
  d.key('v');
  d.drag([1_000, 2_500], [600, 2_500], wall(d, 'w4'));
  // Select the room and stretch its right side by 300 mm.
  d.click(2_800, 2_500, d.find('polygon[data-kind="room"]'));
  // DS-013: the Sides list replaced PS-1's side picker; the east side's Grow button does the same.
  const grow = d.host.querySelector<HTMLButtonElement>(
    'button[aria-label^="Grow side"][aria-label$="(east)"]',
  );
  if (!grow) throw new Error('No stretch control for the selected room');
  act(() => grow.click());
  // Select a wall and drag one of its corners.
  d.click(4_000, 1_000, wall(d, 'w1'));
  d.drag([5_300, 1_000], [5_800, 700], nodeAt(d, 5_300, 1_000));
  // Undo twice, redo once.
  d.key('z', { ctrlKey: true });
  d.key('z', { ctrlKey: true });
  d.key('y', { ctrlKey: true });
  // Measure (changes nothing), zoom, then a room box.
  d.key('m');
  d.click(1_000, 1_000);
  d.pointer('pointermove', 3_000, 3_000);
  d.click(4_000, 3_000);
  d.wheel(5_000, 4_000, -100);
  d.wheel(5_000, 4_000, -100);
  d.key('r');
  d.drag([6_000, 5_000], [9_000, 7_100], null);
  const plan = await d.savedPlan('behaviour-blank');
  d.unmount();
  return plan;
}

async function gridSequence() {
  const d = mountEditor('behaviour-grid', gridPlan(50));
  // Wall tool: snap to a corner, to a wall line (T-junction) and to 45 degrees.
  d.key('w');
  d.pointer('pointermove', 1_480, 1_530);
  d.click(1_480, 1_530);
  d.pointer('pointermove', 1_510, 2_950);
  d.click(1_510, 2_950);
  d.key('Escape');
  d.key('w');
  d.click(3_060, 3_050);
  d.pointer('pointermove', 4_400, 4_420);
  d.click(4_400, 4_420);
  d.click(4_380, 5_950);
  d.key('Escape');
  // Zoomed out, the snapping reach grows.
  d.wheel(7_500, 6_000, 100);
  d.wheel(7_500, 6_000, 100);
  d.key('w');
  d.click(9_150, 6_120);
  d.click(10_400, 6_100);
  d.key('Escape');
  // A door on an existing wall, then a window that misses every wall.
  d.key('d');
  d.click(7_500, 6_040);
  d.key('n');
  d.click(7_400, 7_400);
  // Drag a wall, select another and drag its corner, Alt turns snapping off.
  d.key('v');
  d.drag([6_000, 4_500], [6_350, 4_500], wall(d, 'w30'));
  d.click(10_500, 3_000, wall(d, 'w7'));
  const handle = d.host.querySelector('circle[data-kind="node"]')!;
  const hx = Number(handle.getAttribute('cx'));
  const hy = Number(handle.getAttribute('cy'));
  d.pointer('pointerdown', hx, hy, handle);
  d.pointer('pointermove', hx + 220, hy + 130, null, { altKey: true });
  d.pointer('pointermove', hx + 437, hy + 263, null, { altKey: true });
  d.pointer('pointerup', hx + 437, hy + 263);
  // Drag a door along its wall.
  const door = d.host.querySelector('line[data-kind="opening"]')!;
  const x1 = Number(door.getAttribute('x1'));
  const y1 = Number(door.getAttribute('y1'));
  d.drag([x1, y1], [x1 + 610, y1], door);
  d.key('z', { ctrlKey: true });
  const plan = await d.savedPlan('behaviour-grid');
  d.unmount();
  return plan;
}

beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('plan canvas behaviour (DS-027)', () => {
  it(
    'gives the same plan JSON as the canvas before the performance work',
    { timeout: 60_000 },
    async () => {
      const actual = `${JSON.stringify(
        { blank: await blankSequence(), grid: await gridSequence() },
        null,
        2,
      )}\n`;
      if (process.env.UPDATE_PLAN_BEHAVIOUR === '1') writeFileSync(GOLDEN, actual);
      expect(actual).toBe(readFileSync(GOLDEN, 'utf8'));
    },
  );
});
