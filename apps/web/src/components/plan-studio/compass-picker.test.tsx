// @vitest-environment jsdom
import { applyPlanCommand } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { angleFrom, CompassPicker } from './CompassPicker';
import { vastuTestPlan } from './vastu-test-utils';

/** BF-193 requirement 6: the compass picker (drag, keys, typed degrees, `set_north`). */

let root: Root | null = null;
let host: HTMLElement;
function mount(onSet: (b: number) => void, initial = 0) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <CompassPicker
        initial={initial}
        onSet={onSet}
        outline={[
          { x: 0, y: 0 },
          { x: 9_000, y: 0 },
          { x: 9_000, y: 12_000 },
          { x: 0, y: 12_000 },
        ]}
      />,
    ),
  );
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});
const dial = () => host.querySelector<SVGSVGElement>('[role="slider"]')!;
const useIt = () =>
  act(() =>
    [...host.querySelectorAll('button')]
      .find((b) => b.textContent === 'Use this direction')!
      .click(),
  );
const key = (k: string, shift = false) =>
  act(() => {
    dial().dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true }));
  });
const typeDegrees = (v: string) =>
  act(() => {
    const el = host.querySelector<HTMLInputElement>('input')!;
    Reflect.set(HTMLInputElement.prototype, 'value', v, el);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('CompassPicker', () => {
  it('is a keyboard slider that announces "North at N degrees"', () => {
    const onSet = vi.fn();
    mount(onSet);
    expect(dial().getAttribute('tabindex')).toBe('0');
    expect(dial().getAttribute('aria-valuetext')).toBe('North at 0 degrees');
    key('ArrowRight');
    expect(dial().getAttribute('aria-valuetext')).toBe('North at 1 degrees');
    key('ArrowRight', true);
    expect(dial().getAttribute('aria-valuenow')).toBe('16');
    key('ArrowLeft', true);
    key('ArrowLeft');
    key('ArrowLeft');
    expect(dial().getAttribute('aria-valuenow')).toBe('359');
    expect(host.textContent).toContain(
      'North is about 1 degrees to the left of the top of your drawing.',
    );
    useIt();
    expect(onSet).toHaveBeenCalledWith(359);
  });

  it('a typed value sets the needle; a bad value says so and cannot be used', () => {
    const onSet = vi.fn();
    mount(onSet);
    typeDegrees('30');
    expect(dial().getAttribute('aria-valuetext')).toBe('North at 30 degrees');
    expect(host.textContent).toContain(
      'North is about 30 degrees to the right of the top of your drawing.',
    );
    typeDegrees('400');
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('Type a number from 0 to 359.');
    const use = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Use this direction',
    )!;
    expect(use.disabled).toBe(true);
    typeDegrees('45');
    useIt();
    expect(onSet).toHaveBeenCalledWith(45);
  });

  it('dragging turns the needle to the pointer', () => {
    const onSet = vi.fn();
    mount(onSet);
    const svg = dial();
    svg.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 240,
        height: 240,
        right: 240,
        bottom: 240,
        x: 0,
        y: 0,
        toJSON() {},
      }) as DOMRect;
    // Right of the centre: 90 degrees.
    act(() => {
      svg.dispatchEvent(
        new MouseEvent('pointerdown', { clientX: 230, clientY: 120, bubbles: true }),
      );
      svg.dispatchEvent(new MouseEvent('pointerup', { clientX: 230, clientY: 120, bubbles: true }));
    });
    expect(dial().getAttribute('aria-valuenow')).toBe('90');
    expect(angleFrom(0, -1)).toBe(0);
    expect(angleFrom(-1, 0)).toBe(270);
  });

  it('the bearing it gives dispatches set_north with source user (one command)', () => {
    let bearing = -1;
    mount((b) => (bearing = b), 30);
    useIt();
    const plan = applyPlanCommand(vastuTestPlan(), {
      type: 'set_north',
      north: { bearing_deg: bearing, source: 'user', note: null },
    });
    expect(plan.north).toEqual({ bearing_deg: 30, source: 'user', note: null });
    // A stated facing is kept (BF-191).
    expect(plan.facing).toBe('north');
  });
});
