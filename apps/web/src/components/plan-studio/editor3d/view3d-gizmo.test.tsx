// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { addToSelection, EMPTY_SELECTION, planLevel, type PlanCommand } from '@tatva/design';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from '../canvas/test-harness';
import { furnishedPlan } from '../fixture';
import { FurnitureFlag } from '../furniture-flag';
import { Plan3dTestHook, type Plan3dWindowHook } from '../plan3d-test-hook';
import { View3D, type View3DEdit, type View3DPick } from '../View3D';

/**
 * AHS-P05.3: the 3D view with the editor's edit channel. jsdom has no WebGL, so only the renderer
 * is a stand-in; the scene, the pick layer and the gizmo are real three.js. Keys go to the canvas
 * as they do in the browser. Every change leaves through `edit.onCommands` as plan commands.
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
let sent: PlanCommand[][] = [];
let selected: unknown[] = [];

const pickOf = (ids: string[], extra: Partial<View3DPick> = {}): View3DPick => ({
  selection: ids.length
    ? addToSelection(
        EMPTY_SELECTION,
        ids.map((id) => ({ kind: 'furniture' as const, id })),
      )
    : EMPTY_SELECTION,
  onSelect: (items) => selected.push(items),
  hidden: new Set(),
  boxSelect: true,
  words: null,
  ...extra,
});
const editOf = (mode: 'simple' | 'advanced' = 'advanced'): View3DEdit => ({
  mode,
  onCommands: (c) => sent.push(c),
});

function render(plan: PlanScene, pick: View3DPick, edit: View3DEdit | null) {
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
          }),
        ),
      ),
    ),
  );
  act(() => flushFrames());
}

function mount(plan: PlanScene, pick: View3DPick, edit: View3DEdit | null = editOf()) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  render(plan, pick, edit);
}

const canvas = () => host.querySelector('canvas')!;
const keys = (...ks: string[]) => {
  for (const key of ks)
    act(() => {
      canvas().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
};
const button = (name: string) =>
  [...host.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === name,
  ) ?? null;
const status = () => host.querySelector('[data-testid="view3d-edit-status"]')?.textContent ?? '';
const hook = () => (window as unknown as { __plan3d: Plan3dWindowHook }).__plan3d;

beforeEach(() => {
  installDom();
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
  window.localStorage.clear();
  sent = [];
  selected = [];
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('3D editor viewport toolbar (AHS-P05.3)', () => {
  it('groups every control in one top column: tools, box select, zoom and a View menu', () => {
    mount(furnishedPlan(), pickOf(['sofa_1']));
    const top = host.querySelector('[data-testid="view3d-top"]')!;
    expect(top).not.toBeNull();
    for (const n of ['Select', 'Move', 'Turn', 'Size', 'Box select', 'Zoom in', 'Zoom out', 'View'])
      expect(top.contains(button(n)), n).toBe(true);
    // The old bottom-right controls and the piece chips are not drawn in the editor.
    expect(host.querySelector('[data-testid="view3d-controls"]')).toBeNull();
    expect(host.querySelector('ul[aria-label="Furniture in 3D"]')).toBeNull();
    // Turn, reset and the light moods are in the View menu.
    expect(button('Turn left')).toBeNull();
    act(() => button('View')!.click());
    expect(button('View')!.getAttribute('aria-expanded')).toBe('true');
    expect(top.contains(button('Turn left'))).toBe(true);
    expect(top.contains(button('Warm'))).toBe(true);
    expect(button('Move')!.getAttribute('aria-keyshortcuts')).toBe('G');
  });

  it('Simple shows fewer (no box select); a viewer gets no edit tools', () => {
    mount(furnishedPlan(), pickOf(['sofa_1'], { boxSelect: false }), editOf('simple'));
    expect(button('Box select')).toBeNull();
    expect(button('Move')).not.toBeNull();
    render(furnishedPlan(), pickOf(['sofa_1'], { boxSelect: false }), null);
    expect(button('Move')).toBeNull();
    expect(button('Zoom in')).not.toBeNull();
  });

  it('without the editor the view keeps its own controls (switch off is unchanged)', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(
          FurnitureFlag.Provider,
          { value: true },
          createElement(View3D, { plan: furnishedPlan(), mode: 'orbit' }),
        ),
      ),
    );
    expect(host.querySelector('[data-testid="view3d-controls"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="view3d-top"]')).toBeNull();
    expect(button('Turn left')).not.toBeNull();
  });
});

describe('3D edits leave as plan commands (AHS-P05.3)', () => {
  it('G, a number and Enter move the piece along a plan axis: one array, one step', () => {
    mount(furnishedPlan(), pickOf(['sofa_1']));
    keys('g', '5', '0', '0');
    expect(status()).toMatch(/^Move along plan X: 500 mm/);
    expect(button('Move')!.getAttribute('aria-pressed')).toBe('true');
    keys('Enter');
    expect(sent).toEqual([
      [{ type: 'move_furniture', id: 'sofa_1', by: { dx_mm: 500, dy_mm: 0 } }],
    ]);
    expect(status()).toBe('Sofa moved 500 mm right.');
    keys('g', 'y', '-', '2', '5', '0', 'Enter');
    expect(sent[1]).toEqual([
      { type: 'move_furniture', id: 'sofa_1', by: { dx_mm: 0, dy_mm: -250 } },
    ]);
  });

  it('a refused change sends nothing and says why; Escape cancels, then clears', () => {
    mount(furnishedPlan(), pickOf(['sofa_1']));
    keys('g', '9', '0', '0', '0', 'Enter');
    expect(sent).toEqual([]);
    expect(status()).toMatch(/does not fit there/);
    keys('e', '4', '5', 'Enter');
    expect(sent).toEqual([]);
    expect(status()).toBe('A piece turns in quarter turns only: 90, 180 or 270.');
    keys('g', '5');
    keys('Escape');
    expect(status()).toBe('');
    expect(selected).toEqual([]);
    keys('Escape');
    expect(selected).toEqual([[]]);
  });

  it('[ and ] turn a quarter; E 180 Enter turns half', () => {
    mount(furnishedPlan(), pickOf(['sofa_1']));
    keys(']');
    keys('e', '1', '8', '0', 'Enter');
    expect(sent).toEqual([
      [{ type: 'rotate_furniture', id: 'sofa_1', rotation_deg: 90 }],
      [{ type: 'rotate_furniture', id: 'sofa_1', rotation_deg: 180 }],
    ]);
  });

  it('a locked piece shows "Locked" and takes no move; single keys can be off', () => {
    const plan = furnishedPlan();
    const locked = {
      ...plan,
      furniture: plan.furniture.map((f) => (f.id === 'sofa_1' ? { ...f, locked: true } : f)),
    };
    mount(locked, pickOf(['sofa_1']));
    keys('g', '5', 'Enter');
    expect(sent).toEqual([]);
    // An icon and the word "Locked", then the sentence (never colour alone).
    expect(status()).toBe('LockedSofa is locked. Unlock it to move it.');
    act(() => button('Move')!.click());
    expect(status()).toBe('LockedSofa is locked. Unlock it to move it.');
    render(plan, pickOf(['sofa_1']), { ...editOf(), keys: false });
    keys('g', '5', 'Enter', ']');
    expect(sent).toEqual([]);
  });

  it('offers no Size for a piece made of parts', () => {
    mount(furnishedPlan(), pickOf(['table_1']));
    expect(button('Size')!.hasAttribute('disabled')).toBe(true);
    expect(button('Size')!.getAttribute('title')).toMatch(/made of parts/);
  });

  it('rebuilds the scene once per applied plan, not on a selection or a tool change', () => {
    const plan = furnishedPlan();
    mount(plan, pickOf(['sofa_1']));
    const n = hook().builds!();
    render(plan, pickOf(['table_1']), editOf());
    act(() => button('Turn')!.click());
    act(() => flushFrames());
    expect(hook().builds!()).toBe(n);
    expect(hook().piece!('sofa_1')).toMatchObject({ x_mm: 7_000, rotation_deg: 0 });
    const moved = {
      ...plan,
      furniture: plan.furniture.map((f) => (f.id === 'sofa_1' ? { ...f, x_mm: 7_500 } : f)),
    };
    render(moved, pickOf(['sofa_1']), editOf());
    expect(hook().builds!()).toBe(n + 1);
    expect(hook().piece!('sofa_1')).toMatchObject({ x_mm: 7_500 });
  });
});
