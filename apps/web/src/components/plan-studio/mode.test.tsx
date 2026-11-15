// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import PlanStudioApp from './PlanStudioApp';
import { PLAN_MODE_KEY, readMode, writeMode } from './prefs';
import { savePlan } from './store';

/**
 * BF-011: Simple and Advanced modes. The real `PlanStudioApp` (which holds the mode, D-BF-0115)
 * opens a saved plan, as a person would, and the tests read controls by their accessible names.
 */

function twoRooms(): PlanScene {
  let p = createBlankPlan('Modes');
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

/** An element's accessible name, enough for these controls (aria-label, else its words). */
const nameOf = (el: Element) =>
  (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();

let root: Root | null = null;
let host: HTMLElement;

/** Mounts the studio with one saved plan and opens it from the home screen. */
async function openStudio(simpleAvailable: boolean) {
  await savePlan('m1', twoRooms());
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<PlanStudioApp simpleAvailable={simpleAvailable} />));
  // BF-080: the studio opens the browser store before its first screen shows.
  for (let i = 0; i < 6; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  // BF-012: the Simple home lists saved designs under "Continue my design"; "Open Modes".
  const more = [...host.querySelectorAll('button')].find((b) => nameOf(b) === 'Continue my design');
  if (more) act(() => more.click());
  const open = [...host.querySelectorAll('button')].find(
    (b) => nameOf(b) === 'Open' || nameOf(b) === 'Open Modes',
  );
  expect(open).toBeTruthy();
  act(() => open!.click());
  flushFrames();
}

const header = () => host.querySelector('header')!;
const headerControls = () =>
  [...header().querySelectorAll('button, input')].map(nameOf).filter(Boolean);
const allButtons = () => [...host.querySelectorAll('button')].map(nameOf);
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;

/** The PS-1 top bar, control by control (the units are mm unless the plan says imperial). */
const PS1_TOP_BAR = [
  'Plans',
  'Plan name',
  'Undo',
  'Redo',
  '2D',
  '3D',
  'Isometric',
  'Walk',
  'mm',
  'ft',
  'Plan as a list',
  'Shortcuts',
  'Render',
  'Share',
  'Export',
  'Assistant and checks panel',
  'Inspector panel',
];

beforeEach(() => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('mode preference (BF-011, D-BF-0110)', () => {
  it('defaults to Simple, keeps Advanced, and reads a corrupt value as Simple', () => {
    expect(readMode()).toBe('simple');
    writeMode('advanced');
    expect(window.localStorage.getItem(PLAN_MODE_KEY)).toBe('advanced');
    expect(readMode()).toBe('advanced');
    window.localStorage.setItem(PLAN_MODE_KEY, '{"mode":"advanced"}');
    expect(readMode()).toBe('simple');
    window.localStorage.setItem(PLAN_MODE_KEY, 'ADVANCED');
    expect(readMode()).toBe('simple');
  });

  it('works for the visit when storage is blocked', () => {
    const real = window.localStorage;
    const blocked = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
    };
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => blocked });
    try {
      expect(readMode()).toBe('simple');
      expect(() => writeMode('advanced')).not.toThrow();
    } finally {
      Object.defineProperty(window, 'localStorage', { configurable: true, get: () => real });
    }
  });
});

describe('Simple and Advanced modes (BF-011)', () => {
  it('switch off shows PS-1 unchanged', { timeout: 30_000 }, async () => {
    // Even a saved Simple choice is ignored when the server switch is off.
    window.localStorage.setItem(PLAN_MODE_KEY, 'simple');
    await openStudio(false);
    expect(host.querySelector('[data-testid="plan-mode-switch"]')).toBeNull();
    expect(button('Advanced editing')).toBeNull();
    expect(button('Back to simple view')).toBeNull();
    expect(headerControls()).toEqual(PS1_TOP_BAR);
    expect(host.querySelector('aside[aria-label="Assistant and checks"]')).not.toBeNull();
    expect(host.querySelector('aside[aria-label="Inspector"]')).not.toBeNull();
    expect(host.querySelector('[role="toolbar"][aria-label="Drawing tools"]')).not.toBeNull();
  });

  it('Simple hides the PS-1 tools', { timeout: 30_000 }, async () => {
    await openStudio(true);
    // Hidden (requirement 5).
    for (const name of [
      'Isometric',
      'Walk',
      'mm',
      'ft',
      'Shortcuts',
      'Render',
      'Share',
      'Assistant and checks panel',
      'Inspector panel',
      'Plan as a list',
    ])
      expect(allButtons(), name).not.toContain(name);
    expect(host.querySelector('aside')).toBeNull();
    expect(host.querySelector('[role="toolbar"][aria-label="Drawing tools"]')).toBeNull();
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    // Kept (requirement 6), in this order, with words beside Undo and Redo. BF-060: the simple
    // workspace's top bar ("Get drawings" for Export, the project menu, no "Plans").
    expect(headerControls()).toEqual([
      'Plan name',
      // BF-080: the save status explains where the design is kept.
      'What does this mean?',
      'Undo',
      'Redo',
      '2D',
      '3D',
      'Get drawings',
      'Project',
      'Advanced editing',
    ]);
    expect(header().querySelector('[role="group"][aria-label="Plan view"]')).not.toBeNull();
    expect(host.querySelector('svg[role="application"]')).not.toBeNull();
    expect(button('Read my plan as a list')).not.toBeNull();
    // The saved status stays; BF-060 hides the status ladder badge (BF-120 brings its own).
    expect(header().querySelector('[role="status"]')).not.toBeNull();
    // No icon-only control in Simple mode: every button shows words.
    for (const b of header().querySelectorAll('button'))
      expect(b.textContent?.trim(), nameOf(b)).not.toBe('');
  });

  it('opens the plan as a list in a dialog in Simple mode', { timeout: 30_000 }, async () => {
    await openStudio(true);
    act(() => button('Read my plan as a list')!.click());
    flushFrames();
    const dialog = host.querySelector('dialog[open]');
    expect(dialog).not.toBeNull();
    expect(dialog!.querySelector('[data-testid="plan-outline"]')).not.toBeNull();
    expect(dialog!.textContent).toMatch(/Kitchen/);
  });

  it('turns single-key shortcuts off in Simple mode', { timeout: 30_000 }, async () => {
    const pressQuestion = () =>
      act(() => {
        document.body.dispatchEvent(
          new window.KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }),
        );
      });
    await openStudio(true);
    pressQuestion();
    // In Simple nothing opens.
    expect(host.querySelector('dialog[open]')).toBeNull();
    // In Advanced, "?" opens the shortcut sheet as in PS-1.
    act(() => button('Advanced editing')!.click());
    flushFrames();
    pressQuestion();
    expect(host.querySelector('dialog[open]')).not.toBeNull();
  });

  it(
    'switching writes the device setting, announces it and keeps focus',
    {
      timeout: 30_000,
    },
    async () => {
      await openStudio(true);
      const toAdvanced = button('Advanced editing')!;
      act(() => toAdvanced.focus());
      act(() => toAdvanced.click());
      flushFrames();
      expect(window.localStorage.getItem(PLAN_MODE_KEY)).toBe('advanced');
      const back = button('Back to simple view');
      expect(back).not.toBeNull();
      expect(document.activeElement).toBe(back);
      // Advanced is the PS-1 editor with only "Back to simple view" added, first on the right.
      expect(headerControls()).toEqual([
        'Plans',
        'Plan name',
        'Back to simple view',
        ...PS1_TOP_BAR.slice(2),
      ]);
      expect(host.querySelector('[role="toolbar"][aria-label="Drawing tools"]')).not.toBeNull();
      expect(host.querySelector('aside[aria-label="Inspector"]')).not.toBeNull();
      await wait(300);
      expect(document.querySelector('[data-live="polite"]')?.textContent).toMatch(
        /Advanced editing is on/,
      );

      act(() => back!.click());
      flushFrames();
      expect(window.localStorage.getItem(PLAN_MODE_KEY)).toBe('simple');
      expect(document.activeElement).toBe(button('Advanced editing'));
      await wait(300);
      expect(document.querySelector('[data-live="polite"]')?.textContent).toMatch(
        /Simple view is on/,
      );
    },
  );

  it('remembers the mode on this device', { timeout: 30_000 }, async () => {
    window.localStorage.setItem(PLAN_MODE_KEY, 'advanced');
    await openStudio(true);
    expect(button('Back to simple view')).not.toBeNull();
    expect(button('Isometric')).not.toBeNull();
  });

  it('reads a corrupt stored mode as Simple', { timeout: 30_000 }, async () => {
    window.localStorage.setItem(PLAN_MODE_KEY, 'expert');
    await openStudio(true);
    expect(button('Advanced editing')).not.toBeNull();
    expect(button('Isometric')).toBeNull();
  });

  it('starts Simple sizes in feet for a PS-1 plan', { timeout: 30_000 }, async () => {
    await openStudio(true);
    act(() => button('Advanced editing')!.click());
    flushFrames();
    // PS-1 plans are "both"; Simple started them in feet, and Advanced keeps that choice.
    expect(button('ft')?.getAttribute('aria-pressed')).toBe('true');
  });
});
