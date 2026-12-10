// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames as runFrames, installDom } from './canvas/test-harness';
import { OPTIONS_COPY as C } from './options/copy';
import { Compare3D } from './options/Compare3D';
import { CompareView } from './options/CompareView';
import type { StoredOption } from './options/options-state';
import { click, plotted, stateFor, textOf } from './options/test-helpers';
import { Plan3dTestHook, type Plan3dWindowHook } from './plan3d-test-hook';

/**
 * BF-102: compare two options in 3D. jsdom has no WebGL, so three's renderer is replaced by a
 * stand-in that counts the renderers made and disposed (the scene, geometry and materials are
 * three's own). `fake.limit` makes the browser refuse a context after that many live ones.
 */
const fake = vi.hoisted(() => ({ live: 0, made: 0, disposed: 0, limit: Infinity }));
vi.mock('three', async (orig) => {
  const real = await orig<typeof THREE>();
  class FakeRenderer {
    domElement: HTMLCanvasElement;
    shadowMap = { enabled: false };
    private ratio = 1;
    constructor() {
      if (fake.live >= fake.limit) throw new Error('Error creating WebGL context.');
      fake.live++;
      fake.made++;
      this.domElement = document.createElement('canvas');
    }
    setPixelRatio(r: number) {
      this.ratio = r;
    }
    getPixelRatio() {
      return this.ratio;
    }
    setSize() {}
    render() {}
    dispose() {
      fake.live--;
      fake.disposed++;
    }
  }
  return { ...real, WebGLRenderer: FakeRenderer };
});

// MVP-T52: the editor and the compare view load the 3D view lazily (View3DLazy). These tests are
// about the 3D view itself, so the lazy wrapper is the view, rendered at once; the lazy loading has
// its own test (view3d-lazy.test.tsx).
vi.mock('./View3DLazy', async () => ({ View3D: (await import('./View3D')).View3D }));

const flushFrames = () => act(() => runFrames());

let root: Root | null = null;
let host: HTMLElement;

function screenWidth(wide: boolean) {
  window.matchMedia = (q: string) =>
    ({
      matches: wide && q.includes('min-width'),
      media: q,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

beforeEach(() => {
  installDom();
  // The 3D view asks for a WebGL context before it builds; say yes.
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
  Object.assign(fake, { live: 0, made: 0, disposed: 0, limit: Infinity });
  screenWidth(true);
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  Reflect.deleteProperty(window, 'matchMedia');
  vi.restoreAllMocks();
});

const req = plotted(40, 50, 3);
const three = stateFor(req).list!;
const pair = [three[0]!, three[1]!] as const;

function mount(node: ReactNode) {
  root = createRoot(host);
  act(() => root!.render(createElement(Plan3dTestHook.Provider, { value: true }, node)));
  flushFrames();
}

const hook = () => (window as unknown as { __plan3d?: Plan3dWindowHook }).__plan3d;
const canvases = () => [...host.querySelectorAll('canvas')];
const within = (letter: string) => host.querySelector(`[data-testid="compare3d-${letter}"]`)!;
const buttonIn = (el: Element, name: string) => {
  const b = [...el.querySelectorAll('button')].find((x) => textOf(x) === name);
  if (!b) throw new Error(`No button "${name}"`);
  return b;
};

function compare3d(onChoose = vi.fn(), onBack = vi.fn(), options = pair) {
  mount(
    createElement(Compare3D, {
      pair: options,
      strengths: ['Biggest living room', 'Smallest built-up area'],
      units: 'imperial',
      requirements: req,
      onBack,
      onChoose,
    }),
  );
  return { onChoose, onBack };
}

describe('the compare view offers 3D (BF-102)', () => {
  it('shows "See both in 3D" for two designs and opens both in 3D', async () => {
    mount(
      createElement(CompareView, {
        options: [...pair],
        units: 'imperial',
        requirements: req,
        onBack: vi.fn(),
        onChoose: vi.fn(),
      }),
    );
    expect(textOf(host)).not.toContain(C['compare3d.pick']);
    await click(host, C['compare3d.open']);
    flushFrames();
    expect(host.querySelector('[data-layout="side-by-side"]')).not.toBeNull();
    expect(canvases().map((c) => c.getAttribute('aria-label'))).toEqual([
      '3D view of Option A',
      '3D view of Option B',
    ]);
    await click(host, C['compare3d.back']);
    expect(document.activeElement?.textContent).toContain(C['compare3d.open']);
  });

  it('with three designs asks to choose two first', async () => {
    mount(
      createElement(CompareView, {
        options: three,
        units: 'imperial',
        requirements: req,
        onBack: vi.fn(),
        onChoose: vi.fn(),
      }),
    );
    expect(textOf(host)).toContain(C['compare3d.pick']);
    const open = buttonIn(host, C['compare3d.open']);
    expect(open.disabled).toBe(true);
    await click(host, 'Design A');
    await click(host, 'Design C');
    expect(buttonIn(host, 'Design C').getAttribute('aria-pressed')).toBe('true');
    expect(open.disabled).toBe(false);
    // A third pick replaces the first.
    await click(host, 'Design B');
    expect(buttonIn(host, 'Design A').getAttribute('aria-pressed')).toBe('false');
    await click(host, C['compare3d.open']);
    expect(textOf(host)).toContain('Option B');
    expect(textOf(host)).toContain('Option C');
    expect(textOf(host)).not.toContain('Option A');
  });
});

describe('Compare3D (BF-102)', () => {
  it('links the camera: turning one view turns the other the same way', () => {
    compare3d();
    expect(fake.made).toBe(2);
    const a = hook()!.view('A')!;
    const b = hook()!.view('B')!;
    const before = b.camera().yaw;
    act(() => buttonIn(within('A'), 'Turn left').click());
    expect(b.camera().yaw).not.toBeCloseTo(before, 6);
    expect(b.camera().yaw).toBeCloseTo(a.camera().yaw, 9);
    expect(b.camera().pitch).toBeCloseTo(a.camera().pitch, 9);
    act(() => buttonIn(within('B'), 'Zoom in').click());
    // The same share of each plan's own size (each view fits its own plan; D-BF-1022).
    expect(a.camera().yaw).toBeCloseTo(b.camera().yaw, 9);
  });

  it('walking: the look is shared, a step is not (D-BF-1021)', () => {
    compare3d();
    act(() => buttonIn(within('A').closest('li')!, 'Front').click());
    flushFrames();
    const a = hook()!.view('A')!;
    const b = hook()!.view('B')!;
    const eyeB = b.camera().eye;
    act(() => buttonIn(within('A'), 'Zoom in').click());
    expect(b.camera().eye).toEqual(eyeB);
    act(() => buttonIn(within('A'), 'Turn left').click());
    expect(b.camera().yaw).toBeCloseTo(a.camera().yaw, 9);
    expect(b.camera().eye).toEqual(eyeB);
  });

  it('a preset applies to both, from either side', () => {
    compare3d();
    const presetsA = within('A').closest('li')!;
    const presetsB = within('B').closest('li')!;
    act(() => buttonIn(presetsB, 'Front').click());
    flushFrames();
    for (const el of [presetsA, presetsB]) {
      const front = [...el.querySelectorAll('button[data-preset="front"]')][0]!;
      expect(front.getAttribute('aria-pressed')).toBe('true');
    }
  });

  it('Choose runs the existing choose handler; Back returns', () => {
    const { onChoose, onBack } = compare3d();
    act(() => buttonIn(host, 'Choose Option B').click());
    expect(onChoose).toHaveBeenCalledWith(pair[1]);
    act(() => buttonIn(host, C['compare3d.back']).click());
    expect(onBack).toHaveBeenCalled();
  });

  it('leaving disposes both renderers and the geometry', () => {
    const geo = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    compare3d();
    expect(fake.live).toBe(2);
    act(() => root!.unmount());
    root = null;
    expect(fake.disposed).toBe(2);
    expect(fake.live).toBe(0);
    expect(geo.mock.calls.length).toBeGreaterThan(0);
    expect(hook()).toBeUndefined();
  });

  it('at phone width: one view and a toggle that keeps the turn', () => {
    screenWidth(false);
    compare3d();
    expect(host.querySelector('[data-layout="toggle"]')).not.toBeNull();
    expect(canvases()).toHaveLength(1);
    const group = host.querySelector('[role="group"][aria-label="Which option to show"]')!;
    const [optA, optB] = [...group.querySelectorAll('button')];
    expect(optA!.getAttribute('aria-pressed')).toBe('true');
    act(() => buttonIn(host, 'Turn left').click());
    const yaw = hook()!.camera().yaw;
    act(() => optB!.click());
    flushFrames();
    expect(optB!.getAttribute('aria-pressed')).toBe('true');
    expect(canvases()).toHaveLength(1);
    expect(canvases()[0]!.getAttribute('aria-label')).toBe('3D view of Option B');
    expect(hook()!.camera().yaw).toBeCloseTo(yaw, 9);
    // The first option's renderer was disposed when the view rebuilt from the other scene.
    expect(fake.disposed).toBe(1);
    expect(fake.live).toBe(1);
  });

  it('a refused second context falls back to one option at a time', () => {
    fake.limit = 1;
    compare3d();
    flushFrames();
    expect(textOf(host)).toContain(C['compare3d.one_at_a_time']);
    expect(host.querySelector('[data-layout="toggle"]')).not.toBeNull();
    expect(canvases()).toHaveLength(1);
    expect(fake.live).toBe(1);
  });

  it('an option that cannot be built says so; the other still shows', () => {
    const broken = {
      ...pair[1],
      scene: { ...pair[1].scene, levels: [] },
    } as unknown as StoredOption;
    compare3d(vi.fn(), vi.fn(), [pair[0], broken] as const);
    expect(textOf(within('B'))).toContain(C['compare3d.failed']);
    expect(canvases()).toHaveLength(1);
  });
});
