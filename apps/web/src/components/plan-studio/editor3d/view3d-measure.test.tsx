// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { addToSelection, applyPlanCommands, EMPTY_SELECTION, planLevel } from '@tatva/design';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from '../canvas/test-harness';
import { clearancePlan } from '../fixture';
import { FurnitureFlag } from '../furniture-flag';
import { Plan3dTestHook, type Plan3dWindowHook } from '../plan3d-test-hook';
import { View3D, type View3DEdit, type View3DOverlay, type View3DPick } from '../View3D';
import { clearanceOverlay } from './clearance-overlay';
import { moveCommand } from './gizmo-map';

/**
 * AHS-P05.5: measure, the clearance overlay and Undo and Redo on the 3D editor's toolbar. jsdom
 * has no WebGL, so only the renderer is a stand-in (as in view3d-gizmo.test.tsx).
 */
vi.mock('three', async (orig) => {
  const real = await orig<typeof THREE>();
  class FakeRenderer {
    domElement = document.createElement('canvas');
    shadowMap = { enabled: false };
    setPixelRatio() {}
    getPixelRatio() {
      return 1;
    }
    setSize() {}
    render() {}
    dispose() {}
  }
  return { ...real, WebGLRenderer: FakeRenderer };
});

let root: Root | null = null;
let host: HTMLElement;
let calls: string[] = [];

const pick: View3DPick = {
  selection: addToSelection(EMPTY_SELECTION, [{ kind: 'furniture', id: 'sofa_1' }]),
  onSelect: () => undefined,
  hidden: new Set(),
  boxSelect: true,
  words: null,
};
const editOf = (canUndo: boolean, canRedo: boolean): View3DEdit => ({
  mode: 'advanced',
  onCommands: () => undefined,
  history: {
    canUndo,
    canRedo,
    undo: () => calls.push('undo'),
    redo: () => calls.push('redo'),
  },
});
const overlayOf = (plan: PlanScene, zonesToggle = true): View3DOverlay => ({
  units: 'metric',
  clearance: clearanceOverlay(plan),
  zonesToggle,
  onTag: (id) => calls.push(`tag:${id}`),
});

function render(plan: PlanScene, edit: View3DEdit | null, overlay: View3DOverlay | null) {
  act(() =>
    root!.render(
      createElement(
        Plan3dTestHook.Provider,
        { value: true },
        createElement(
          FurnitureFlag.Provider,
          { value: true },
          createElement(View3D, {
            plan,
            mode: 'orbit',
            doc: plan,
            levelId: planLevel(plan).id,
            pick,
            edit,
            overlay,
          }),
        ),
      ),
    ),
  );
  act(() => flushFrames());
}

function mount(plan: PlanScene, edit: View3DEdit | null, overlay: View3DOverlay | null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  render(plan, edit, overlay);
}

const canvas = () => host.querySelector('canvas')!;
const key = (k: string) =>
  act(() => {
    canvas().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  });
const button = (name: string) =>
  [...host.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === name,
  ) ?? null;
const live = () => host.querySelector('[data-testid="view3d-live"]')?.textContent ?? '';
const hook = () => (window as unknown as { __plan3d: Plan3dWindowHook }).__plan3d;
const near = () => applyPlanCommands(clearancePlan(), [moveCommand('sofa_1', 0, 1_300)!]);

beforeEach(() => {
  installDom();
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
  window.localStorage.clear();
  calls = [];
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('3D editor Undo and Redo (AHS-P05.5)', () => {
  it('shows Undo and Redo on the toolbar, enabled by the history, using the editor history', () => {
    mount(clearancePlan(), editOf(true, false), overlayOf(clearancePlan()));
    const top = host.querySelector('[data-testid="view3d-top"]')!;
    expect(top.contains(button('Undo'))).toBe(true);
    expect(button('Undo')!.disabled).toBe(false);
    expect(button('Redo')!.disabled).toBe(true);
    act(() => button('Undo')!.click());
    expect(calls).toEqual(['undo']);
    render(clearancePlan(), editOf(false, true), overlayOf(clearancePlan()));
    expect(button('Undo')!.disabled).toBe(true);
    act(() => button('Redo')!.click());
    expect(calls).toEqual(['undo', 'redo']);
  });

  it('a viewer gets no Undo or Redo, but still Measure', () => {
    mount(clearancePlan(), null, overlayOf(clearancePlan()));
    expect(button('Undo')).toBeNull();
    expect(button('Measure')).not.toBeNull();
  });
});

describe('3D measure (AHS-P05.5)', () => {
  it('M turns measuring on and says how; Escape turns it off; the button agrees', () => {
    mount(clearancePlan(), editOf(false, false), overlayOf(clearancePlan()));
    expect(button('Measure')!.getAttribute('aria-pressed')).toBe('false');
    expect(button('Measure')!.getAttribute('aria-keyshortcuts')).toBe('M');
    key('m');
    expect(button('Measure')!.getAttribute('aria-pressed')).toBe('true');
    expect(live()).toMatch(/^Measure is on/);
    expect(host.querySelector('[data-testid="view3d-measure"]')?.textContent).toMatch(
      /^Measure is on/,
    );
    expect(hook().measured!()).toBeNull();
    key('Escape');
    expect(button('Measure')!.getAttribute('aria-pressed')).toBe('false');
    expect(live()).toBe('Measure is off.');
    // Choosing an edit tool ends measuring too.
    act(() => button('Measure')!.click());
    expect(button('Measure')!.getAttribute('aria-pressed')).toBe('true');
    act(() => button('Move')!.click());
    expect(button('Measure')!.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('3D clearance overlay (AHS-P05.5)', () => {
  it('has no tag where the path is clear', () => {
    mount(clearancePlan(), editOf(false, false), overlayOf(clearancePlan()));
    expect(host.querySelectorAll('[data-testid="clearance-tag"]')).toHaveLength(0);
  });

  it('tags a shortfall with an icon and the engine words; a press selects its piece', () => {
    const plan = near();
    const o = overlayOf(plan);
    mount(plan, editOf(true, false), o);
    const tags = host.querySelectorAll<HTMLButtonElement>('[data-testid="clearance-tag"]');
    expect(tags).toHaveLength(1);
    const t = o.clearance!.tags[0]!;
    expect(tags[0]!.textContent).toBe(
      `${t.measured_mm!.toLocaleString('en-IN')} mm clear, needs ${t.required_mm!.toLocaleString('en-IN')} mm`,
    );
    expect(tags[0]!.querySelector('svg')).not.toBeNull();
    expect(tags[0]!.title).toBe(t.message);
    act(() => tags[0]!.click());
    expect(calls).toEqual(['tag:sofa_1']);
    expect(live()).toBe(t.message);
  });

  it('Professional toggles the zones (drawn from the engine), Simple has no toggle', () => {
    const plan = near();
    mount(plan, editOf(false, false), overlayOf(plan));
    expect(hook().overlay!()).toEqual({ zones: 0, tags: 1 });
    act(() => button('Clearances')!.click());
    expect(button('Clearances')!.getAttribute('aria-pressed')).toBe('true');
    expect(hook().overlay!()).toEqual({ zones: 1, tags: 1 });
    expect(live()).toBe('Clearance zones shown.');
    render(plan, editOf(false, false), overlayOf(plan, false));
    expect(button('Clearances')).toBeNull();
    expect(hook().overlay!().zones).toBe(0);
    // The warning itself stays in Simple.
    expect(host.querySelectorAll('[data-testid="clearance-tag"]')).toHaveLength(1);
  });
});
