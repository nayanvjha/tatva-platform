// @vitest-environment jsdom
import { applyPlanCommand, assembleSpatialIndex, createBlankPlan } from '@tatva/design';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { Editor } from './Editor';
import type { PlanMode } from './prefs';
import type { SpatialFlags } from './SpatialSection';
import { SPATIAL_PILL_COPY } from './SimpleWorkspace';
import { openFreshStore } from './store-test-utils';

/**
 * SI-UI2: Spatial Intelligence must be findable. Live on staging it sat only at the bottom of the
 * simple view's checks list and never appeared in the advanced editor at all. These tests hold
 * both entry points: a "Spatial score" button in the simple view that opens its own window, and
 * the same panels in the advanced editor's Checks tab. Each stays off when every switch is off.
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

function desktop() {
  window.matchMedia = (q: string) => ({
    matches: q.includes('min-width'),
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

const ON: SpatialFlags = {
  index: true,
  findings: true,
  recommendations: true,
  report: true,
  simulation: false,
  capture: false,
};
const OFF: SpatialFlags = {
  index: false,
  findings: false,
  recommendations: false,
  report: false,
  simulation: false,
  capture: false,
};

/** A kitchen 4,000 by 3,000 mm and a bedroom 3,000 by 3,000 mm. */
const twoRooms = () => {
  let p = createBlankPlan('Spatial test home');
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

let root: Root | null = null;
let host: HTMLElement;

function mount(spatial: SpatialFlags, start: PlanMode) {
  function Host() {
    const [m, setM] = useState<PlanMode>(start);
    return (
      <Editor
        planId="spatial1"
        initial={twoRooms()}
        underlayUrl={null}
        onExit={() => undefined}
        simpleAvailable
        mode={m}
        onModeChange={setM}
        spatial={spatial}
      />
    );
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Host />));
  flushFrames();
}

const pill = () => document.querySelector<HTMLButtonElement>('[data-testid="spatial-pill"]');
const sections = () => document.querySelectorAll('[data-testid="spatial-section"]');
const openDialogs = () => [...document.querySelectorAll('dialog[open]')];
const checksTab = () =>
  [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) =>
    /Checks/.test(t.textContent ?? ''),
  );

beforeEach(async () => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  await openFreshStore();
  desktop();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('Spatial Intelligence in the simple view (SI-UI2)', () => {
  it('has its own "Spatial score" button, labelled with the engine\'s own estimate', async () => {
    mount(ON, 'simple');
    await wait(20);
    const b = pill();
    expect(b).not.toBeNull();
    // The label is exactly what the deterministic engine says: the estimate out of 10 when the
    // plan can be scored, the plain label when it cannot yet. Never a number it did not produce.
    const overall = assembleSpatialIndex(twoRooms(), { city: null }).overall;
    const expected =
      overall === null
        ? SPATIAL_PILL_COPY.label
        : SPATIAL_PILL_COPY.scored.replace('{score}', overall.toFixed(1));
    expect(b!.textContent.trim()).toBe(expected);
  });

  it('opens the Spatial panels in their own window, not buried in the checks list', async () => {
    mount(ON, 'simple');
    await wait(20);
    // Nothing spatial is mounted until the person asks for it.
    expect(sections()).toHaveLength(0);
    act(() => pill()!.click());
    await wait(10);
    const open = openDialogs();
    expect(open).toHaveLength(1);
    expect(open[0]!.textContent).toContain(SPATIAL_PILL_COPY.title);
    expect(open[0]!.querySelector('[data-testid="spatial-section"]')).not.toBeNull();
    // The honest caveat travels with the score.
    expect(open[0]!.textContent).toMatch(/Not a professional assessment/i);
  });

  it('shows no button when every Spatial switch is off', async () => {
    mount(OFF, 'simple');
    await wait(20);
    expect(pill()).toBeNull();
  });
});

describe('Spatial Intelligence in the advanced editor (SI-UI2)', () => {
  it('appears in the Checks tab', async () => {
    mount(ON, 'advanced');
    await wait(20);
    expect(checksTab()).toBeDefined();
    act(() => checksTab()!.click());
    await wait(10);
    expect(sections().length).toBeGreaterThanOrEqual(1);
  });

  it('stays out of the Checks tab when every Spatial switch is off', async () => {
    mount(OFF, 'advanced');
    await wait(20);
    act(() => checksTab()!.click());
    await wait(10);
    expect(sections()).toHaveLength(0);
  });
});
