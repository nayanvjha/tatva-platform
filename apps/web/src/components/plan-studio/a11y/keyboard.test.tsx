// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type EditorDriver, installDom, mountEditor } from '../canvas/test-harness';
import { SINGLE_KEYS_OFF_KEY } from '../prefs';
import { seriousViolations } from './axe-check';

/**
 * DS-030 keyboard-only script: with no pointer at all, move to a room, select it, rename it,
 * nudge it, undo, open the context menu and the shortcut sheet, and leave every dialog.
 */

function twoRooms(): PlanScene {
  let p = createBlankPlan('Keys');
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Kitchen',
    room_type: 'kitchen',
    source: 'user',
  });
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 4_000,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Study',
    room_type: 'study',
    source: 'user',
  });
  return p;
}

/** jsdom has no modal dialogs; enough of one for the editor's <dialog> (open, close, cancel). */
function polyfillDialog() {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

/** A key pressed on whatever has focus (bubbling to the window, as in a browser). */
function press(
  key: string,
  mods: { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean } = {},
) {
  const target = document.activeElement ?? document.body;
  act(() => {
    target.dispatchEvent(
      new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }),
    );
    target.dispatchEvent(
      new window.KeyboardEvent('keyup', { key, bubbles: true, cancelable: true, ...mods }),
    );
  });
}

const polite = () => document.querySelector('[data-live="polite"]')?.textContent?.trim() ?? '';

let d: EditorDriver;
beforeEach(() => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
});
afterEach(() => {
  d?.unmount();
  document.body.innerHTML = '';
});

describe('canvas keyboard model (DS-030)', () => {
  it(
    'moves between rooms, walls and doors with J and K, says each, and selects with Enter',
    { timeout: 30_000 },
    async () => {
      d = mountEditor('kb1', twoRooms());
      act(() => d.svg().focus());
      press('j');
      const first = d.svg().getAttribute('aria-activedescendant');
      expect(first).toMatch(/room/);
      const el = document.getElementById(first!);
      expect(el?.getAttribute('aria-label')).toBe('Kitchen, 3.9 by 2.9 metres, 11.2 square metres');
      expect(d.host.querySelector('[data-focus-ring]')).not.toBeNull();
      await wait(300);
      expect(polite()).toMatch(/^Kitchen, .*1 of \d+\.$/);
      press('j');
      expect(
        document
          .getElementById(d.svg().getAttribute('aria-activedescendant')!)
          ?.getAttribute('aria-label'),
      ).toMatch(/^Study/);
      press('k');
      press('Enter');
      await wait(300);
      expect(polite()).toMatch(/^Selected: Kitchen/);
      // The inspector shows the selected room.
      expect(d.host.querySelector('aside[aria-label="Inspector"] h2')?.textContent).toBe('Room');
    },
  );

  it('Alt and an arrow moves to the nearest element that way', { timeout: 30_000 }, () => {
    d = mountEditor('kb2', twoRooms());
    act(() => d.svg().focus());
    press('j'); // Kitchen, on the left.
    press('ArrowRight', { altKey: true });
    const label = document
      .getElementById(d.svg().getAttribute('aria-activedescendant')!)
      ?.getAttribute('aria-label');
    expect(label).not.toMatch(/^Kitchen/);
  });

  it(
    'keyboard only: select, rename, nudge, undo, context menu, shortcut sheet, leave each',
    { timeout: 30_000 },
    async () => {
      const plan = twoRooms();
      d = mountEditor('kb3', plan);
      act(() => d.svg().focus());
      press('j');
      press('Enter');
      // Rename in the inspector.
      const name = d.host.querySelector<HTMLInputElement>('aside[aria-label="Inspector"] input')!;
      act(() => name.focus());
      act(() => {
        name.value = 'Galley kitchen';
        name.blur();
      });
      await wait(300);
      expect(polite()).toBe('Kitchen renamed to Galley kitchen');
      // Back to the plan, nudge the selected room one grid step to the left.
      act(() => d.svg().focus());
      press('ArrowLeft');
      await wait(300);
      expect(polite()).not.toBe('Kitchen renamed to Galley kitchen');
      const moved = await d.savedPlan('kb3');
      expect(moved.nodes.some((n) => n.x_mm === -100)).toBe(true);
      // Undo the nudge.
      press('z', { ctrlKey: true });
      await wait(300);
      expect(polite()).toMatch(/^Undone: /);
      const back = await d.savedPlan('kb3');
      expect(back.nodes.some((n) => n.x_mm === -100)).toBe(false);
      expect(back.rooms.find((r) => r.name === 'Galley kitchen')).toBeTruthy();
      // Context menu by keyboard, then leave it with Escape: focus goes back to the plan.
      press('F10', { shiftKey: true });
      const menu = document.querySelector('[role="menu"]');
      expect(menu).not.toBeNull();
      expect(document.activeElement?.getAttribute('role')).toBe('menuitem');
      press('ArrowDown');
      press('Escape');
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(d.svg());
      // Shortcut sheet with ?, closed with Escape (the dialog's cancel): focus returns.
      press('?');
      const sheet = [...document.querySelectorAll('dialog')].find((x) => x.hasAttribute('open'));
      expect(sheet?.textContent).toContain('Keyboard shortcuts');
      act(() => {
        sheet!.dispatchEvent(new Event('cancel', { cancelable: true }));
      });
      expect([...document.querySelectorAll('dialog')].some((x) => x.hasAttribute('open'))).toBe(
        false,
      );
      expect(document.activeElement).toBe(d.svg());
    },
  );

  it(
    'places walls from the keyboard with the Wall tool: arrows move a cursor, Enter places',
    { timeout: 30_000 },
    async () => {
      d = mountEditor('kb4', createBlankPlan('Blank'));
      act(() => d.svg().focus());
      press('Enter');
      for (let i = 0; i < 30; i++) press('ArrowRight');
      press('Enter');
      press('Escape');
      const p = await d.savedPlan('kb4');
      expect(p.walls).toHaveLength(1);
      const [a, b] = p.walls[0] ? [p.walls[0].a, p.walls[0].b] : [];
      const na = p.nodes.find((n) => n.id === a)!;
      const nb = p.nodes.find((n) => n.id === b)!;
      expect(Math.abs(nb.x_mm - na.x_mm)).toBe(3_000);
    },
  );
});

describe('single-key shortcuts switch (WCAG 2.2 SC 2.1.4, DS-030)', () => {
  it(
    'turned off, tool letters do nothing; Ctrl shortcuts still work; kept on this device',
    { timeout: 30_000 },
    () => {
      window.localStorage.setItem(SINGLE_KEYS_OFF_KEY, '1');
      d = mountEditor('sk1', twoRooms());
      const pressed = (label: string) =>
        [...d.host.querySelectorAll<HTMLButtonElement>('footer button[aria-pressed="true"]')].some(
          (b) => b.textContent?.startsWith(label),
        );
      expect(pressed('Select')).toBe(true);
      d.key('w');
      expect(pressed('Wall')).toBe(false);
      // Turn them back on from the shortcut sheet.
      d.key('?', { ctrlKey: false });
      const box = document.querySelector<HTMLInputElement>('[data-testid="single-keys"]');
      // "?" is a single key too, so the sheet is opened from its button.
      expect(box).toBeNull();
      act(() => {
        [...d.host.querySelectorAll<HTMLButtonElement>('header button')]
          .find((b) => b.textContent?.includes('Shortcuts'))!
          .click();
      });
      const sw = document.querySelector<HTMLInputElement>('[data-testid="single-keys"]')!;
      expect(sw.checked).toBe(false);
      act(() => sw.click());
      expect(window.localStorage.getItem(SINGLE_KEYS_OFF_KEY)).toBeNull();
      d.key('w');
      expect(pressed('Wall')).toBe(true);
    },
  );
});

describe('automated check of the editor (axe-core, DS-030)', () => {
  it(
    'has no serious or critical violations with a selection, the menu and the sheet open',
    { timeout: 90_000 },
    async () => {
      d = mountEditor('ax1', twoRooms());
      expect(await seriousViolations(document.body)).toEqual([]);
      act(() => d.svg().focus());
      press('j');
      press('Enter');
      expect(await seriousViolations(document.body)).toEqual([]);
      press('F10', { shiftKey: true });
      expect(await seriousViolations(document.body)).toEqual([]);
      press('Escape');
      press('?');
      expect(await seriousViolations(document.body)).toEqual([]);
    },
  );

  it(
    'room names with markup are text in the accessible name, never markup',
    { timeout: 30_000 },
    () => {
      const p = applyPlanCommand(twoRooms(), {
        type: 'update_room',
        id: twoRooms().rooms[0]!.id,
        name: '<img src=x onerror=alert(1)>',
      });
      d = mountEditor('ax2', p);
      const poly = d.host.querySelector('polygon[data-kind="room"]')!;
      expect(poly.getAttribute('aria-label')).toMatch(/^<img src=x onerror=alert\(1\)>, /);
      expect(d.host.querySelector('img')).toBeNull();
    },
  );
});
