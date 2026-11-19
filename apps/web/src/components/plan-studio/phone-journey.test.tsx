// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { Editor } from './Editor';
import { CompareView } from './options/CompareView';
import { plotted, stateFor } from './options/test-helpers';
import { PHONE_COPY } from './phone-copy';
import type { PlanMode } from './prefs';
import { openFreshStore } from './store-test-utils';
import { timingReset, timingStart, timingEnd, TIMING_COPY } from './timing';
import { TimingReadout } from './TimingReadout';

/**
 * BF-150: the phone journey's own pieces in jsdom. The timing readout shows only with
 * `?timing=1`; the plan canvas turns off the iOS text menu; a long press on a room in Simple
 * selects it while the finger is still down; compare shows one option at a time under 768 px;
 * Advanced editing on a phone says detailed drawing is easier on a laptop or tablet.
 */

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

const nameOf = (el: Element) =>
  (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;

let root: Root | null = null;
let host: HTMLElement;

function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  flushFrames();
}

beforeEach(async () => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  await openFreshStore();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  Reflect.deleteProperty(window, 'matchMedia');
  window.history.replaceState(null, '', '/');
  timingReset();
});

describe('the timing readout (BF-150, D-BF-1501)', () => {
  it('renders nothing without ?timing=1, and measures nothing', async () => {
    window.history.replaceState(null, '', '/studio/plan?timing=0');
    timingReset();
    render(createElement(TimingReadout));
    await wait(5);
    expect(host.innerHTML).toBe('');
    timingStart('change');
    timingEnd('change');
    flushFrames();
    expect(host.innerHTML).toBe('');
  });

  it('with ?timing=1 lists the three figures in words, filling them as they are measured', async () => {
    window.history.replaceState(null, '', '/studio/plan?timing=1');
    timingReset();
    render(createElement(TimingReadout));
    await wait(5);
    const aside = host.querySelector('[data-testid="timing"]')!;
    expect(aside).not.toBeNull();
    expect(aside.getAttribute('aria-label')).toBe(TIMING_COPY.title);
    const text = aside.textContent ?? '';
    for (const k of ['designs', 'change', 'pan_frame'] as const)
      expect(text).toContain(TIMING_COPY[k]);
    expect(aside.querySelectorAll('dd')).toHaveLength(3);
    expect(text).toContain(TIMING_COPY.none);
    act(() => {
      timingStart('change');
      timingEnd('change');
      flushFrames();
    });
    const dd = aside.querySelector('dd[data-key="change"]')!;
    expect(dd.getAttribute('data-ms')).toMatch(/^\d+$/);
    expect(dd.textContent).toMatch(/^\d+ milliseconds$/);
  });
});

describe('the plan canvas on a phone (BF-150)', () => {
  it('turns off the iOS text menu and text selection on the plan only', () => {
    const css = readFileSync(join(__dirname, 'studio.module.css'), 'utf8');
    const svgRules = [...css.matchAll(/(^|\n)\.svg \{([^}]*)\}/g)].map((m) => m[2]).join('\n');
    expect(svgRules).toContain('-webkit-touch-callout: none');
    expect(svgRules).toContain('-webkit-user-select: none');
    expect(svgRules).toContain('user-select: none');
  });
});

/** A kitchen 4,000 by 3,000 mm and a bedroom 3,000 by 3,000 mm. */
const twoRooms = () => {
  let p = createBlankPlan('Phone home');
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

function Host({ start = 'simple' as PlanMode }) {
  const [m, setM] = useState<PlanMode>(start);
  return (
    <Editor
      planId="phone150"
      initial={twoRooms()}
      underlayUrl={null}
      onExit={() => undefined}
      simpleAvailable
      mode={m}
      onModeChange={setM}
    />
  );
}

function finger(type: 'pointerdown' | 'pointerup', target: Element, t: number) {
  const ev = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: 50,
    clientY: 50,
  });
  Object.defineProperty(ev, 'pointerType', { value: 'touch' });
  Object.defineProperty(ev, 'pointerId', { value: 9 });
  Object.defineProperty(ev, 'timeStamp', { value: t });
  act(() => {
    target.dispatchEvent(ev);
    flushFrames();
  });
}

describe('a long press on a room in Simple (BF-150, D-BF-1502)', () => {
  it('selects the room while the finger is still down; lifting does not undo it', async () => {
    screenWidth(true);
    render(<Host />);
    await wait(20);
    const room = document.querySelector('polygon[data-kind="room"]')!;
    expect(room).not.toBeNull();
    const slot = () => document.querySelector('[data-testid="selected-thing-slot"]');
    finger('pointerdown', room, 1_000);
    expect(slot()).toBeNull();
    await wait(650);
    expect(slot()).not.toBeNull();
    expect(document.querySelector('section[data-layout="sheet"]')!.getAttribute('data-sheet')).toBe(
      'half',
    );
    finger('pointerup', room, 1_700);
    await wait(5);
    expect(slot()).not.toBeNull();
  });

  it('a short tap still selects, as before (BF-062)', async () => {
    screenWidth(true);
    render(<Host />);
    await wait(20);
    const room = document.querySelector('polygon[data-kind="room"]')!;
    finger('pointerdown', room, 5_000);
    finger('pointerup', room, 5_100);
    await wait(5);
    expect(document.querySelector('[data-testid="selected-thing-slot"]')).not.toBeNull();
  });
});

describe('Advanced editing on a phone (BF-150, 04 section 7)', () => {
  it('shows the line about detailed drawing on a phone only', async () => {
    screenWidth(true);
    render(<Host start="advanced" />);
    await wait(20);
    expect(document.querySelector('[data-testid="phone-advanced-line"]')?.textContent).toBe(
      PHONE_COPY['phone.advanced_line'],
    );
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = '';
    screenWidth(false);
    render(<Host start="advanced" />);
    await wait(20);
    expect(document.querySelector('[data-testid="phone-advanced-line"]')).toBeNull();
  });
});

describe('compare on a phone (BF-150, D-BF-1503)', () => {
  const req = plotted(30, 40, 3);
  const three = stateFor(req).list!;

  it('shows one option at a time with "Previous option" and "Next option"', () => {
    screenWidth(true);
    render(
      createElement(CompareView, {
        options: three,
        units: 'imperial',
        onBack: vi.fn(),
        onChoose: vi.fn(),
        requirements: req,
      }),
    );
    const items = () => [...host.querySelectorAll('ul[data-count] > li')];
    const shown = () => items().filter((li) => !(li as HTMLElement).hidden);
    expect(items()).toHaveLength(three.length);
    expect(shown()).toHaveLength(1);
    const prev = button(PHONE_COPY['compare.previous_option'], host)!;
    const next = button(PHONE_COPY['compare.next_option'], host)!;
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
    const first = shown()[0];
    act(() => next.click());
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).not.toBe(first);
    expect(button(PHONE_COPY['compare.previous_option'], host)!.disabled).toBe(false);
    expect(host.textContent).toContain(`Option 2 of ${three.length}`);
  });

  it('keeps the options side by side from 768 px', () => {
    screenWidth(false);
    render(
      createElement(CompareView, {
        options: three,
        units: 'imperial',
        onBack: vi.fn(),
        onChoose: vi.fn(),
        requirements: req,
      }),
    );
    const items = [...host.querySelectorAll('ul[data-count] > li')];
    expect(items.filter((li) => (li as HTMLElement).hidden)).toHaveLength(0);
    expect(button(PHONE_COPY['compare.next_option'], host)).toBeNull();
  });
});
