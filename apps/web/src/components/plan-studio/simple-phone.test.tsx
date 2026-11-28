// @vitest-environment jsdom
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { crowdedSizeIds } from './canvas/label-crowding';
import { Editor } from './Editor';
import { assertNoAiWord } from './honesty';
import type { PlanMode } from './prefs';
import { PHONE_COPY } from './phone-copy';
import { WS_COPY } from './SimpleWorkspace';
import { openFreshStore } from './store-test-utils';

/**
 * BF-062: the simple workspace under 768 px. The real `Editor` renders it in Simple mode inside a
 * host that holds the mode (as `PlanStudioApp` does); `window.matchMedia` answers as a phone
 * would (every min-width query fails), so the conversation is the bottom sheet.
 */

function polyfillDialog() {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

function screenWidth(phone: boolean) {
  window.matchMedia = (q: string) => ({
    matches: !phone && q.includes('min-width'),
    media: q,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
}

const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

const nameOf = (el: Element) =>
  (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
const header = () => host.querySelector('header')!;
const headerControls = () =>
  [...header().querySelectorAll('button, input')].map(nameOf).filter(Boolean);
const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;
const menuSheet = () => document.querySelector('[data-testid="simple-menu"]');
const sheet = () => document.querySelector<HTMLElement>('section[data-layout]')!;
const slot = () => document.querySelector('[data-testid="selected-thing-slot"]');

let root: Root | null = null;
let host: HTMLElement;
/** The modes the host was asked for, in order (the last one is the mode now). */
const switches: PlanMode[] = [];
const mode = () => switches.at(-1) ?? 'simple';

function Host() {
  const [m, setM] = useState<PlanMode>('simple');
  return (
    <Editor
      planId="phone1"
      initial={twoRooms()}
      underlayUrl={null}
      onExit={() => undefined}
      simpleAvailable
      mode={m}
      onModeChange={(next) => {
        switches.push(next);
        setM(next);
      }}
    />
  );
}

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Host />));
  flushFrames();
}

/** A kitchen 4,000 by 3,000 mm and a bedroom 3,000 by 3,000 mm. */
const twoRooms = () => {
  let p = createBlankPlan('A long family home name that will not fit on a phone');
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
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 4_000,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Bedroom 1',
    room_type: 'bedroom',
    source: 'user',
  });
};

let clock = 10_000;
/** A finger tap on an element of the plan (pointer events with pointerType "touch"). */
function tap(target: Element) {
  for (const type of ['pointerdown', 'pointerup'] as const) {
    const ev = new window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: 50,
      clientY: 50,
    });
    Object.defineProperty(ev, 'pointerType', { value: 'touch' });
    Object.defineProperty(ev, 'pointerId', { value: 7 });
    Object.defineProperty(ev, 'timeStamp', { value: clock });
    act(() => {
      target.dispatchEvent(ev);
      flushFrames();
    });
  }
  clock += 1_000;
}

beforeEach(async () => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  await openFreshStore();
  screenWidth(true);
  switches.length = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('the simple workspace on a phone (BF-062)', () => {
  it('the compact top bar has three controls: name, Undo and Menu', async () => {
    mount();
    await wait(20);
    expect(header().getAttribute('data-compact')).toBe('true');
    expect(headerControls()).toEqual(['Plan name', 'Undo', 'Menu']);
    // The full name is the field's value (shown with an ellipsis when it does not fit).
    const name = header().querySelector<HTMLInputElement>('input[aria-label="Plan name"]')!;
    expect(name.value).toBe('A long family home name that will not fit on a phone');
    for (const moved of ['Redo', '2D', '3D', 'Get drawings', 'Project', 'Advanced editing'])
      expect(button(moved, header())).toBeNull();
    // The plan's own tools: zoom at the bottom-right; "Read my plan as a list" is in the menu.
    for (const zoom of ['Zoom in', 'Zoom out', WS_COPY['plan.fit']])
      expect(button(zoom)).not.toBeNull();
    expect(button('Read my plan as a list')).toBeNull();
  });

  it('the menu holds the moved controls as a list of buttons; Escape returns focus to Menu', async () => {
    mount();
    await wait(20);
    const menu = button('Menu', header())!;
    act(() => menu.click());
    const list = menuSheet()!;
    expect(list).not.toBeNull();
    expect(list.querySelector('[role="menu"]')).toBeNull();
    const names = [...list.querySelectorAll('li button')].map(nameOf);
    expect(names).toEqual([
      'Redo',
      '2D',
      '3D',
      'Get drawings',
      'Read my plan as a list',
      'Rename',
      'Download my project',
      // BF-141 (D-BF-1414): the check report.
      'Check report',
      'What will it take to build?',
      'Start a new design',
      'Advanced editing',
    ]);
    expect(button('2D', list)!.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(
      button('Redo', list)!.disabled ? button('2D', list) : button('Redo', list),
    );
    act(() => {
      list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menuSheet()).toBeNull();
    expect(document.activeElement).toBe(menu);
  });

  it('a menu button runs its action and focus returns to Menu', async () => {
    mount();
    await wait(20);
    act(() => button('Menu', header())!.click());
    act(() => button('3D', menuSheet()!)!.click());
    expect(menuSheet()).toBeNull();
    // BF-150: this browser (jsdom) has no WebGL, so on a phone the plan stays and says so.
    expect(host.querySelector('svg[role="application"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="phone-3d-failed"]')?.textContent).toBe(
      PHONE_COPY['phone.3d_failed'],
    );
    expect(document.activeElement).toBe(button('Menu', header()));
    act(() => button('Menu', header())!.click());
    act(() => button('2D', menuSheet()!)!.click());
    expect(host.querySelector('svg[role="application"]')).not.toBeNull();
  });

  it('Advanced editing asks first on a phone: Stay keeps Simple, Open switches', async () => {
    mount();
    await wait(20);
    act(() => button('Menu', header())!.click());
    act(() => button('Advanced editing', menuSheet()!)!.click());
    const dialog = document.querySelector('dialog[open]')!;
    expect(dialog.textContent).toContain(
      'Advanced editing works best on a laptop or tablet. Open it anyway?',
    );
    expect(mode()).toBe('simple');
    act(() => button('Stay in simple view', dialog)!.click());
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(mode()).toBe('simple');
    act(() => button('Menu', header())!.click());
    act(() => button('Advanced editing', menuSheet()!)!.click());
    act(() => button('Open', document.querySelector('dialog[open]')!)!.click());
    expect(mode()).toBe('advanced');
  });

  it('the sheet is "Conversation with Tatva"; its handle says Show more', async () => {
    mount();
    await wait(20);
    expect(sheet().getAttribute('aria-label')).toBe('Conversation with Tatva');
    expect(sheet().dataset.sheet).toBe('peek');
    const handle = sheet().querySelector('button')!;
    expect(nameOf(handle)).toBe('Show more');
    act(() => handle.click());
    expect(sheet().dataset.sheet).toBe('half');
    act(() => handle.click());
    expect(sheet().dataset.sheet).toBe('full');
    expect(nameOf(sheet().querySelector('button')!)).toBe('Show less');
  });

  it('selecting a room raises the sheet to half and shows it; clearing puts it back', async () => {
    mount();
    await wait(20);
    expect(sheet().dataset.sheet).toBe('peek');
    expect(slot()).toBeNull();
    const bedroom =
      [...host.querySelectorAll('polygon[data-kind="room"]')].find((p) =>
        (p.getAttribute('aria-label') ?? p.textContent ?? '').includes('Bedroom 1'),
      ) ?? host.querySelectorAll('polygon[data-kind="room"]')[1]!;
    tap(bedroom);
    await wait(20);
    expect(sheet().dataset.sheet).toBe('half');
    // The slot is at the top of the sheet, before the messages and the input.
    expect(sheet().contains(slot())).toBe(true);
    expect(slot()!.textContent).toContain('Bedroom 1');
    tap(host.querySelector('svg[role="application"]')!);
    await wait(20);
    expect(slot()).toBeNull();
    expect(sheet().dataset.sheet).toBe('peek');
  });

  it('says "Tatva AI" only inside the exact honesty labels at phone width', async () => {
    mount();
    await wait(20);
    act(() => button('Menu', header())!.click());
    expect(() => assertNoAiWord(document.body.textContent ?? '')).not.toThrow();
  });

  it('at 768 px and wider the BF-060 top bar is unchanged', async () => {
    screenWidth(false);
    mount();
    await wait(20);
    expect(header().getAttribute('data-compact')).toBeNull();
    for (const name of ['Undo', 'Redo', '2D', '3D', 'Get drawings', 'Project', 'Advanced editing'])
      expect(button(name, header())).not.toBeNull();
    expect(button('Menu', header())).toBeNull();
    expect(button('Read my plan as a list')).not.toBeNull();
  });
});

describe('room labels on a crowded plan (BF-062, D-BF-0623)', () => {
  const spot = (id: string, x: number, font: number) => ({
    id,
    x,
    y: 1_500,
    roomW: 3_000,
    roomD: 3_000,
    name: 'Bedroom',
    size: '9 ft 10 in x 9 ft 10 in',
    font,
  });

  it('keeps sizes where labels are apart and fit their rooms', () => {
    expect(crowdedSizeIds([spot('a', 1_500, 150), spot('b', 4_500, 150)]).size).toBe(0);
  });

  it('hides both sizes where two labels would overlap, and shows them again zoomed in', () => {
    expect([...crowdedSizeIds([spot('a', 1_500, 300), spot('b', 3_300, 300)])].sort()).toEqual([
      'a',
      'b',
    ]);
    // Zoomed in, the canvas font is smaller on the plan, so the same rooms no longer crowd.
    expect(crowdedSizeIds([spot('a', 1_500, 120), spot('b', 3_300, 120)]).size).toBe(0);
  });

  it('hides the size where the label would not fit inside its room', () => {
    expect([...crowdedSizeIds([{ ...spot('a', 1_500, 300), roomW: 1_200 }])]).toEqual(['a']);
  });
});
