// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import {
  applyPlanCommands,
  createBlankPlan,
  genericFurniture,
  genericPiece,
  planLevel,
} from '@tatva/design';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { FurnitureFlag } from './furniture-flag';
import { EC013_COPY, View3D, type Mode3D } from './View3D';

/**
 * EC-013: the 3D view builds the real three.js scene (jsdom has no WebGL, so only the renderer is
 * a stand-in), measures every floor and piece it built and compares them with the 2D plan.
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

function furnished(): PlanScene {
  const base = applyPlanCommands(createBlankPlan('Our home'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_500,
      name: 'Bedroom',
      room_type: 'bedroom',
    },
    {
      type: 'add_rect_room',
      x_mm: 4_000,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_500,
      name: 'Study',
      room_type: 'study',
    },
  ]);
  const lvl = planLevel(base).id;
  const bed = genericPiece(genericFurniture('bed_king')!, 'f1', lvl, {
    x_mm: 2_000,
    y_mm: 1_700,
    rotation_deg: 90,
  });
  return { ...base, furniture: [bed] };
}

function mount(plan: PlanScene, mode: Mode3D = 'orbit', extra: Record<string, unknown> = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(
        FurnitureFlag.Provider,
        { value: true },
        createElement(View3D, { plan, mode, doc: plan, levelId: planLevel(plan).id, ...extra }),
      ),
    ),
  );
  act(() => flushFrames());
}

const buttonByText = (t: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === t) ?? null;

beforeEach(() => {
  installDom();
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
  window.localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('EC-013 the 3D view agrees with the 2D plan', () => {
  it('builds every floor and piece where the plan puts them, so no warning shows', () => {
    mount(furnished());
    expect(host.querySelector('[data-testid="view3d-mismatch"]')).toBeNull();
    expect(host.textContent).toContain('King-size bed');
  });
});

describe('EC-013 light moods', () => {
  it('starts in daylight, switches to warm and remembers it in this browser', () => {
    mount(furnished());
    const warm = buttonByText('Warm')!;
    expect(buttonByText('Daylight')!.getAttribute('aria-pressed')).toBe('true');
    act(() => warm.click());
    expect(warm.getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem('tatva.view3d.lighting')).toBe('warm');
  });

  it('opens with the remembered mood', () => {
    window.localStorage.setItem('tatva.view3d.lighting', 'cool');
    mount(furnished());
    expect(buttonByText('Cool')!.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('EC-013 every floor of the home', () => {
  const twoFloors = () => {
    const p = furnished();
    return applyPlanCommands(p, [
      {
        type: 'add_level',
        name: 'First floor',
        height_mm: 3_000,
        copy_from: planLevel(p).id,
        copy: 'all',
      },
    ]);
  };

  it('offers all floors in orbit and says which floor the labels are on', () => {
    mount(twoFloors());
    const show = buttonByText(EC013_COPY.all_floors)!;
    expect(show).not.toBeNull();
    act(() => show.click());
    act(() => flushFrames());
    expect(host.textContent).toContain('Showing every floor.');
    expect(buttonByText(EC013_COPY.one_floor)).not.toBeNull();
    expect(host.querySelector('[data-testid="view3d-mismatch"]')).toBeNull();
  });

  it('does not offer all floors while walking', () => {
    mount(twoFloors(), 'walk');
    expect(buttonByText(EC013_COPY.all_floors)).toBeNull();
  });
});

describe('EC-013 a slow first frame', () => {
  it('offers the Isometric view when the first frame took too long', () => {
    let t = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (t += 1_000));
    const onUseIso = vi.fn();
    mount(furnished(), 'orbit', { onUseIso });
    expect(host.querySelector('[data-testid="view3d-slow"]')?.textContent).toContain(
      EC013_COPY.slow,
    );
    act(() => buttonByText(EC013_COPY.use_iso)!.click());
    expect(onUseIso).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the first frame was quick', () => {
    vi.spyOn(performance, 'now').mockReturnValue(5);
    mount(furnished());
    expect(host.querySelector('[data-testid="view3d-slow"]')).toBeNull();
  });
});
