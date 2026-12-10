// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { analysePlan, applyPlanCommands, createBlankPlan, viewPresets } from '@tatva/design';
import { act, createElement, type ComponentProps, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { Editor } from './Editor';
import { assertNoAiWord } from './honesty';
import { installPlan3dHook, type Plan3dHook } from './plan3d-test-hook';
import type { PlanMode } from './prefs';
import { openFreshStore } from './store-test-utils';
import type * as View3DModule from './View3D';
import type { View3D as RealView3D } from './View3D';
import { VIEW3D_COPY, View3DPresets } from './View3DPresets';

/**
 * BF-100: the preset group, "See my home in 3D" and the props the editor passes to the 3D view.
 * jsdom has no WebGL, so the real view shows its WebGL message; a thin wrapper records its props.
 */
const seen: { props: ComponentProps<typeof RealView3D> | null } = { props: null };
vi.mock('./View3D', async (orig) => {
  const real = await orig<typeof View3DModule>();
  return {
    ...real,
    View3D: (props: ComponentProps<typeof RealView3D>) => {
      seen.props = props;
      return createElement(real.View3D, props);
    },
  };
});

// MVP-T52: the editor and the compare view load the 3D view lazily (View3DLazy). These tests are
// about the 3D view itself, so the lazy wrapper is the view, rendered at once; the lazy loading has
// its own test (view3d-lazy.test.tsx).
vi.mock('./View3DLazy', async () => ({ View3D: (await import('./View3D')).View3D }));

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
const click = (el: Element | null) => act(() => (el as HTMLElement).click());

let root: Root | null = null;
let host: HTMLElement;
function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  flushFrames();
}

const rect = (name: string, type: PlanScene['rooms'][number]['type'], x: number, y = 0) =>
  ({
    type: 'add_rect_room',
    x_mm: x,
    y_mm: y,
    w_mm: 3_000,
    h_mm: 3_000,
    name,
    room_type: type,
  }) as const;

/** A kitchen and a study: no living room, no bedroom, no door and no facing. */
const twoRooms = () =>
  applyPlanCommands(createBlankPlan('Our home'), [
    rect('Kitchen', 'kitchen', 0),
    rect('Study', 'study', 3_000),
  ]);

const presetsOf = (p: PlanScene) => viewPresets(p, analysePlan(p), null, 'imperial');

function Host({ planId, initial }: { planId: string; initial: PlanScene }) {
  const [mode, setMode] = useState<PlanMode>('simple');
  return (
    <Editor
      planId={planId}
      initial={initial}
      underlayUrl={null}
      onExit={() => undefined}
      simpleAvailable
      mode={mode}
      onModeChange={setMode}
    />
  );
}

beforeEach(async () => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  seen.props = null;
  await openFreshStore();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the 3D preset group (BF-100)', () => {
  it('shows the five presets with their words, and why an unavailable one cannot be used', () => {
    const onPreset = vi.fn();
    const onBack = vi.fn();
    mount(
      <View3DPresets
        presets={presetsOf(twoRooms())}
        active={{ id: 'above', key: 1 }}
        onPreset={onPreset}
        onBack={onBack}
      />,
    );
    const group = host.querySelector('[role="group"]')!;
    expect(group.getAttribute('aria-label')).toBe(VIEW3D_COPY['view3d.presets_aria']);
    expect([...group.querySelectorAll('button')].map(nameOf)).toEqual([
      'From above',
      'Front',
      'Living room',
      'Bedroom',
      'Walk through my home',
      'Back to 2D',
    ]);
    expect(button('From above')!.getAttribute('aria-pressed')).toBe('true');
    // Front: no facing and no main door. It stays in the Tab order and says why on focus.
    const front = button('Front')!;
    expect(front.getAttribute('aria-disabled')).toBe('true');
    expect(front.disabled).toBe(false);
    act(() => front.focus());
    expect(host.querySelector('[data-testid="view3d-reason"]')!.textContent).toBe(
      'Tell Tatva which way the front of the house faces to see the front view.',
    );
    click(button('Living room'));
    expect(host.querySelector('[data-testid="view3d-reason"]')!.textContent).toBe(
      'This design has no living room.',
    );
    click(button('Bedroom'));
    expect(host.querySelector('[data-testid="view3d-reason"]')!.textContent).toBe(
      'This design has no bedroom.',
    );
    expect(onPreset).not.toHaveBeenCalled();
    click(button('From above'));
    click(button('Walk through my home'));
    expect(onPreset.mock.calls).toEqual([['above'], ['walk']]);
    click(button('Back to 2D'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('offers the bedrooms by name when there are two or more, and the floors', () => {
    const p = applyPlanCommands(createBlankPlan('Beds'), [
      rect('Bedroom 2', 'bedroom', 0),
      rect('Master bedroom', 'master_bedroom', 3_000),
    ]);
    const onPreset = vi.fn();
    mount(
      <View3DPresets
        presets={presetsOf(p)}
        active={{ id: 'bedroom', key: 2 }}
        onPreset={onPreset}
        levels={[
          { id: 'g', name: 'Ground floor' },
          { id: 'f', name: 'First floor' },
        ]}
        activeLevel="g"
        onLevel={() => undefined}
      />,
    );
    const beds = host.querySelector('[aria-label="Which bedroom"]')!;
    expect([...beds.querySelectorAll('button')].map(nameOf)).toEqual([
      'Bedroom 2',
      'Master bedroom',
    ]);
    // The master bedroom is the default.
    expect(button('Master bedroom', beds)!.getAttribute('aria-pressed')).toBe('true');
    click(button('Bedroom 2', beds));
    const id = p.rooms.find((r) => r.name === 'Bedroom 2')!.id;
    expect(onPreset).toHaveBeenCalledWith('bedroom', id);
    const floors = host.querySelector('[aria-label="Which floor"]')!;
    expect([...floors.querySelectorAll('button')].map(nameOf)).toEqual([
      'Ground floor',
      'First floor',
    ]);
  });
});

describe('"See my home in 3D" in the simple workspace (BF-100)', () => {
  it('switches to 3D "From above", passes the labels and selection, and goes back to 2D', async () => {
    const initial = twoRooms();
    mount(<Host planId="v3d-1" initial={initial} />);
    await wait(20);
    const see = button('See my home in 3D')!;
    expect(see).not.toBeNull();
    click(see);
    await wait(20);
    expect(host.querySelector('[data-testid="view3d"]')).not.toBeNull();
    expect(button('From above')!.getAttribute('aria-pressed')).toBe('true');
    // jsdom has no WebGL: the message and a way back.
    expect(host.textContent).toContain('3D needs WebGL');
    expect(button('Turn left')).toBeNull();
    // The props: the "From above" camera, labels in feet, the 2D selection.
    const props = seen.props!;
    expect(props.preset?.camera.kind).toBe('orbit');
    expect(props.labels?.map((l) => `${l.name} ${l.size}`).sort()).toEqual([
      'Kitchen 9 ft 10 in x 9 ft 10 in',
      'Study 9 ft 10 in x 9 ft 10 in',
    ]);
    expect(props.selection).toEqual([]);
    // A tap on the kitchen floor in 3D selects it; the same selection is kept in 2D.
    const kitchen = initial.rooms.find((r) => r.name === 'Kitchen')!.id;
    act(() => props.onSelectRoom!(kitchen));
    await wait(20);
    expect(seen.props!.selection).toEqual([kitchen]);
    expect(() => assertNoAiWord(host.textContent ?? '')).not.toThrow();
    click(button('Back to 2D'));
    await wait(20);
    expect(host.querySelector('[data-testid="view3d"]')).toBeNull();
    expect(host.querySelector('[data-testid="selected-thing-card"]')).not.toBeNull();
    // The top bar's 3D opens "From above" too, with the selection still highlighted.
    click(button('3D'));
    await wait(20);
    expect(button('From above')!.getAttribute('aria-pressed')).toBe('true');
    expect(seen.props!.selection).toEqual([kitchen]);
    act(() => seen.props!.onSelectRoom!(null));
    await wait(20);
    expect(seen.props!.selection).toEqual([]);
  });
});

describe('the 3D test hook (BF-100, D-BF-1004)', () => {
  const hook: Plan3dHook = {
    camera: () => ({ yaw: 0, pitch: 1, dist: 10_000, eye: { x: 0, y: 1_600, z: 0 } }),
    screenPointOfRoom: () => ({ x: 1, y: 2 }),
  };
  const w = () => window as unknown as { __plan3d?: Plan3dHook };

  it('is absent when APP_ENV is not test', async () => {
    const remove = installPlan3dHook(false, hook);
    expect(w().__plan3d).toBeUndefined();
    remove();
    // The studio mounted without the switch never adds it either.
    mount(<Host planId="v3d-2" initial={twoRooms()} />);
    await wait(20);
    click(button('See my home in 3D'));
    await wait(20);
    expect(w().__plan3d).toBeUndefined();
  });

  it('is read-only when on, and removed on close', () => {
    const remove = installPlan3dHook(true, hook);
    const h = w().__plan3d!;
    expect(h.camera().dist).toBe(10_000);
    expect(Object.isFrozen(h)).toBe(true);
    expect(() => {
      (h as unknown as Record<string, unknown>).camera = () => null;
    }).toThrow();
    remove();
    expect(w().__plan3d).toBeUndefined();
  });
});
