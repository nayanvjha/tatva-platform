// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  isDoubleTap,
  isSimpleTap,
  LONG_PRESS_MS,
  panView,
  pinchView,
  simpleGestureFor,
  simpleTapTarget,
  zoomAboutCentre,
  zoomAboutPoint,
} from '../touch';
import { type EditorDriver, flushFrames, installDom, mountEditor } from './test-harness';

/**
 * DS-030 touch script in jsdom: simulated fingers (pointer events with pointerType "touch").
 * The browser version is `e2e/plan-touch.spec.ts`; a real tablet walk is a founder walk.
 */

function room(): PlanScene {
  return applyPlanCommand(createBlankPlan('Touch'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Kitchen',
    room_type: 'kitchen',
    source: 'user',
  });
}

let d: EditorDriver;
beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  frozen = null;
  d?.unmount();
  document.body.innerHTML = '';
});

/** The script's clock for event times, in milliseconds; `later` moves it on. */
let clock = 0;
const later = (ms: number) => {
  clock += ms;
};

/** Screen points are fixed when a gesture starts: the view moves under the fingers. */
let frozen: ((x: number, y: number) => { x: number; y: number }) | null = null;
function freeze() {
  const m = d.svg().getScreenCTM() as unknown as { a: number; d: number; e: number; f: number };
  const snap = { ...m };
  frozen = (x, y) => ({ x: snap.a * x + snap.e, y: snap.d * y + snap.f });
}

/** A finger event at plan millimetres (as the plan was when `freeze` was called, if it was). */
function finger(
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  id: number,
  x: number,
  y: number,
  target?: Element | null,
) {
  const c = frozen ? frozen(x, y) : d.toClient(x, y);
  const ev = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: c.x,
    clientY: c.y,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
  });
  Object.defineProperty(ev, 'pointerType', { value: 'touch' });
  Object.defineProperty(ev, 'pointerId', { value: id });
  // Event times are set by the script, so the test never depends on how fast the laptop is.
  Object.defineProperty(ev, 'timeStamp', { value: clock });
  act(() => {
    (target ?? d.svg()).dispatchEvent(ev);
    flushFrames();
  });
}

const viewBox = () => d.svg().getAttribute('viewBox')!.split(' ').map(Number);
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

describe('tablet touch (DS-030)', () => {
  it(
    'two fingers pinch to zoom about their midpoint, and no tool action happens',
    { timeout: 30_000 },
    async () => {
      d = mountEditor('t1', createBlankPlan('Blank')); // the Wall tool is on
      const [, , w0] = viewBox();
      freeze();
      finger('pointerdown', 1, 4_000, 4_000);
      finger('pointerdown', 2, 6_000, 4_000);
      finger('pointermove', 1, 3_000, 4_000);
      finger('pointermove', 2, 7_000, 4_000);
      const [, , w1] = viewBox();
      expect(w1!).toBeLessThan(w0!);
      expect(w1! / w0!).toBeCloseTo(0.5, 1);
      finger('pointerup', 1, 3_000, 4_000);
      finger('pointerup', 2, 7_000, 4_000);
      const p = await d.savedPlan('t1');
      expect(p.walls).toHaveLength(0);
      expect(p.nodes).toHaveLength(0);
    },
  );

  it('two fingers moving together pan without zooming', { timeout: 30_000 }, () => {
    d = mountEditor('t2', room());
    const [x0, y0, w0] = viewBox();
    freeze();
    finger('pointerdown', 1, 1_000, 1_000);
    finger('pointerdown', 2, 2_000, 1_000);
    finger('pointermove', 1, 1_500, 1_800);
    finger('pointermove', 2, 2_500, 1_800);
    const [x1, y1, w1] = viewBox();
    expect(w1).toBeCloseTo(w0!, 3);
    expect(x1!).toBeLessThan(x0!);
    expect(y1!).toBeLessThan(y0!);
    finger('pointerup', 1, 1_500, 1_800);
    finger('pointerup', 2, 2_500, 1_800);
  });

  it(
    'when one of two fingers lifts, the view change is kept and the other starts nothing',
    { timeout: 30_000 },
    async () => {
      d = mountEditor('t3', room());
      d.key('v');
      const roomEl = d.find('polygon[data-kind="room"]');
      finger('pointerdown', 1, 2_000, 1_500, roomEl);
      finger('pointerdown', 2, 3_000, 1_500, roomEl);
      finger('pointermove', 2, 3_500, 1_500);
      finger('pointerup', 2, 3_500, 1_500);
      const kept = viewBox();
      finger('pointermove', 1, 2_600, 1_500);
      finger('pointerup', 1, 2_600, 1_500);
      expect(viewBox()).toEqual(kept);
      const p = await d.savedPlan('t3');
      expect(p.nodes.map((n) => n.x_mm).sort((a, b) => a - b)).toEqual(
        room()
          .nodes.map((n) => n.x_mm)
          .sort((a, b) => a - b),
      );
    },
  );

  it(
    'a long press opens the context menu at the finger with a visual cue',
    { timeout: 30_000 },
    async () => {
      d = mountEditor('t4', room());
      d.key('v');
      const wall = d.find('polygon[data-kind="wall"]');
      finger('pointerdown', 1, 2_000, 0, wall);
      expect(document.querySelector('[role="menu"]')).toBeNull();
      await wait(LONG_PRESS_MS + 100);
      expect(document.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe(
        'Actions for 1 wall',
      );
      expect(d.host.querySelector('[data-testid="press-cue"]')).not.toBeNull();
      finger('pointerup', 1, 2_000, 0);
      expect(d.host.querySelector('[data-testid="press-cue"]')).toBeNull();
      expect(document.querySelector('[role="menu"]')).not.toBeNull();
    },
  );

  it('a finger that moves is not a long press', { timeout: 30_000 }, async () => {
    d = mountEditor('t5', room());
    d.key('h'); // Pan tool: the finger drags the view.
    finger('pointerdown', 1, 2_000, 1_000);
    finger('pointermove', 1, 2_600, 1_000);
    await wait(LONG_PRESS_MS + 100);
    finger('pointerup', 1, 2_600, 1_000);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it(
    'with the Wall tool a tap places a corner when the finger lifts; a double tap ends the chain',
    { timeout: 30_000 },
    async () => {
      d = mountEditor('t6', createBlankPlan('Blank'));
      const tap = (x: number, y: number) => {
        finger('pointerdown', 9, x, y);
        finger('pointerup', 9, x, y);
      };
      later(10_000);
      tap(1_000, 1_000);
      later(1_000);
      tap(4_000, 1_000); // a wall from the first corner
      later(150);
      tap(4_000, 1_000); // a second tap 150 ms later: the chain ends
      later(1_000);
      tap(4_000, 3_000); // starts a new chain: no wall from (4000, 1000)
      later(1_000);
      tap(6_000, 3_000); // a wall in the new chain
      const p = await d.savedPlan('t6');
      expect(p.walls).toHaveLength(2);
      const byId = new Map(p.nodes.map((n) => [n.id, n]));
      const vertical = p.walls.some((w) => byId.get(w.a)!.x_mm === byId.get(w.b)!.x_mm);
      expect(vertical).toBe(false);
    },
  );

  it('the zoom buttons zoom about the middle of the view (single-pointer alternative)', () => {
    d = mountEditor('t7', room());
    const [, , w0] = viewBox();
    const btn = (label: string) =>
      d.host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    act(() => btn('Zoom in').click());
    expect(viewBox()[2]!).toBeCloseTo(w0! * 0.8, 3);
    act(() => btn('Zoom out').click());
    expect(viewBox()[2]!).toBeCloseTo(w0!, 3);
  });
});

describe('touch maths (DS-030)', () => {
  it('a pinch keeps the anchor under the fingers and scales by the spread ratio', () => {
    const start = { x: 0, y: 0, w: 10_000, h: 7_500 };
    const v = pinchView(start, { x: 5_000, y: 3_750 }, { x: 5_000, y: 3_750 }, 0.5);
    expect(v).toEqual({ x: 2_500, y: 1_875, w: 5_000, h: 3_750 });
    const panned = pinchView(start, { x: 5_000, y: 3_750 }, { x: 4_000, y: 3_750 }, 1);
    expect(panned.x).toBe(1_000);
    expect(pinchView(start, { x: 0, y: 0 }, { x: 0, y: 0 }, 0.0001).w).toBe(1_000);
  });

  it('zooms about the centre and knows a double tap', () => {
    expect(zoomAboutCentre({ x: 0, y: 0, w: 10_000, h: 8_000 }, 0.5)).toEqual({
      x: 2_500,
      y: 2_000,
      w: 5_000,
      h: 4_000,
    });
    expect(isDoubleTap({ t: 0, x: 0, y: 0 }, 300, { x: 10, y: 0 })).toBe(true);
    expect(isDoubleTap({ t: 0, x: 0, y: 0 }, 400, { x: 10, y: 0 })).toBe(false);
    expect(isDoubleTap({ t: 0, x: 0, y: 0 }, 100, { x: 40, y: 0 })).toBe(false);
    expect(isDoubleTap(null, 100, { x: 0, y: 0 })).toBe(false);
  });
});

/** BF-062: a phone-width window (every min-width media query fails), for the phone sheet. */
function phoneWidth() {
  window.matchMedia = (q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
}

const slot = () => document.querySelector('[data-testid="selected-thing-slot"]');

describe('Simple touch (BF-062)', () => {
  beforeEach(() => {
    phoneWidth();
    clock = 50_000;
  });
  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it(
    'one finger pans the plan and never adds a wall or moves a room',
    { timeout: 30_000 },
    async () => {
      d = mountEditor('s1', room(), undefined, { simple: true });
      const roomEl = d.find('polygon[data-kind="room"]');
      // Select the room first: in Advanced a finger on a selected room would drag it.
      finger('pointerdown', 1, 2_000, 1_500, roomEl);
      finger('pointerup', 1, 2_000, 1_500, roomEl);
      later(1_000);
      const [x0, y0, w0] = viewBox();
      freeze();
      finger('pointerdown', 1, 2_000, 1_500, roomEl);
      finger('pointermove', 1, 2_600, 1_900, roomEl);
      finger('pointermove', 1, 3_000, 2_200, roomEl);
      const [x1, y1, w1] = viewBox();
      expect(w1).toBeCloseTo(w0!, 3);
      expect(Math.abs(x1! - (x0! - 1_000))).toBeLessThan(20);
      expect(Math.abs(y1! - (y0! - 700))).toBeLessThan(20);
      finger('pointerup', 1, 3_000, 2_200, roomEl);
      await wait(900);
      const p = await d.savedPlan('s1');
      expect(p.walls).toHaveLength(room().walls.length);
      expect(p.nodes.map((n) => [n.x_mm, n.y_mm])).toEqual(
        room().nodes.map((n) => [n.x_mm, n.y_mm]),
      );
    },
  );

  it('a blank plan: one finger drag pans and draws nothing', { timeout: 30_000 }, async () => {
    d = mountEditor('s2', createBlankPlan('Blank'), undefined, { simple: true });
    const [x0] = viewBox();
    freeze();
    finger('pointerdown', 1, 1_000, 1_000);
    finger('pointermove', 1, 4_000, 1_000);
    finger('pointerup', 1, 4_000, 1_000);
    expect(Math.abs(viewBox()[0]! - (x0! - 3_000))).toBeLessThan(40);
    await wait(900);
    const p = await d.savedPlan('s2');
    expect(p.walls).toHaveLength(0);
    expect(p.nodes).toHaveLength(0);
  });

  it(
    'a tap selects the room under the finger; a tap on empty space clears it',
    { timeout: 30_000 },
    () => {
      d = mountEditor('s3', room(), undefined, { simple: true });
      const roomEl = d.find('polygon[data-kind="room"]');
      expect(slot()).toBeNull();
      finger('pointerdown', 1, 2_000, 1_500, roomEl);
      finger('pointerup', 1, 2_000, 1_500, roomEl);
      expect(slot()?.textContent).toContain('Kitchen');
      later(1_000);
      finger('pointerdown', 1, 9_000, 9_000);
      finger('pointerup', 1, 9_000, 9_000);
      expect(slot()).toBeNull();
    },
  );

  it('two fingers pinch to zoom in Simple too, and select nothing', { timeout: 30_000 }, () => {
    d = mountEditor('s4', room(), undefined, { simple: true });
    const roomEl = d.find('polygon[data-kind="room"]');
    const [, , w0] = viewBox();
    freeze();
    finger('pointerdown', 1, 1_000, 1_500, roomEl);
    finger('pointerdown', 2, 3_000, 1_500, roomEl);
    finger('pointermove', 1, 0, 1_500, roomEl);
    finger('pointermove', 2, 4_000, 1_500, roomEl);
    expect(viewBox()[2]! / w0!).toBeCloseTo(0.5, 1);
    finger('pointerup', 1, 0, 1_500, roomEl);
    finger('pointerup', 2, 4_000, 1_500, roomEl);
    expect(slot()).toBeNull();
  });

  it('a long press opens no menu in Simple', { timeout: 30_000 }, async () => {
    d = mountEditor('s5', room(), undefined, { simple: true });
    const wall = d.find('polygon[data-kind="wall"]');
    finger('pointerdown', 1, 2_000, 0, wall);
    await wait(LONG_PRESS_MS + 100);
    const menu = new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    Object.defineProperty(menu, 'timeStamp', { value: clock });
    act(() => {
      wall.dispatchEvent(menu);
    });
    finger('pointerup', 1, 2_000, 0, wall);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(d.host.querySelector('[data-testid="press-cue"]')).toBeNull();
  });

  it('a double tap zooms in one step about the tap point', { timeout: 30_000 }, () => {
    d = mountEditor('s6', room(), undefined, { simple: true });
    const [, , w0] = viewBox();
    freeze();
    finger('pointerdown', 1, 2_000, 1_500);
    finger('pointerup', 1, 2_000, 1_500);
    later(150);
    finger('pointerdown', 1, 2_000, 1_500);
    finger('pointerup', 1, 2_000, 1_500);
    expect(viewBox()[2]!).toBeCloseTo(w0! * 0.8, 3);
  });
});

describe('Simple touch maths (BF-062)', () => {
  it('names the gesture, the tap and its target', () => {
    const still = { x: 10, y: 10, sx: 10, sy: 10 };
    const moved = { x: 40, y: 10, sx: 10, sy: 10 };
    expect(simpleGestureFor(1, still)).toBe('pending');
    expect(simpleGestureFor(1, moved)).toBe('pan');
    expect(simpleGestureFor(2, still)).toBe('pinch');
    expect(isSimpleTap(still, false)).toBe(true);
    expect(isSimpleTap(moved, false)).toBe(false);
    expect(isSimpleTap(still, true)).toBe(false);
    expect(simpleTapTarget('room', 'r1')).toEqual({ kind: 'room', id: 'r1' });
    expect(simpleTapTarget('opening', 'o1')).toEqual({ kind: 'opening', id: 'o1' });
    expect(simpleTapTarget('wall', 'w1')).toBeNull();
    expect(simpleTapTarget(null, null)).toBeNull();
  });

  it('pans by the finger and zooms about a point', () => {
    expect(panView({ x: 0, y: 0, w: 10_000, h: 8_000 }, 100, -50, 10)).toEqual({
      x: -1_000,
      y: 500,
      w: 10_000,
      h: 8_000,
    });
    const z = zoomAboutPoint({ x: 0, y: 0, w: 10_000, h: 8_000 }, 0.5, { x: 2_000, y: 2_000 });
    expect(z).toEqual({ x: 1_000, y: 1_000, w: 5_000, h: 4_000 });
  });
});
