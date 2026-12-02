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
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { FurnitureFlag } from './furniture-flag';
import type * as FurnitureModels from './3d/furniture-models';
import { View3D } from './View3D';

/**
 * Scenario 2 W2.09: the 3D view draws a catalogue piece as a box first, swaps in the real model
 * when it loads and says so, and keeps the box with the reason when the model fails (AC-02, AC-04).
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

const load = vi.hoisted(() => ({ next: null as null | (() => Promise<unknown>) }));
vi.mock('./3d/furniture-models', async (orig) => {
  const real = await orig<typeof FurnitureModels>();
  return { ...real, loadModel: () => load.next!() };
});

const VARIANT = '11111111-1111-4111-8111-111111111111';
let root: Root | null = null;
let host: HTMLElement;

function withSofa(): PlanScene {
  const base = applyPlanCommands(createBlankPlan('Our home'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Living',
      room_type: 'living',
    },
  ]);
  const lvl = planLevel(base).id;
  const sofa = genericPiece(genericFurniture('sofa_3seat')!, 'f1', lvl, {
    x_mm: 2_500,
    y_mm: 2_000,
    rotation_deg: 0,
  });
  const side = genericPiece(genericFurniture('side_table')!, 'f2', lvl, {
    x_mm: 1_000,
    y_mm: 1_000,
    rotation_deg: 0,
  });
  return {
    ...base,
    furniture: [
      { ...sofa, item: { kind: 'catalogue', ref: VARIANT, variant_ref: VARIANT, label: 'Sofa' } },
      side,
    ],
  };
}

function models() {
  return {
    data: [
      {
        variant_id: VARIANT,
        asset_id: '22222222-2222-4222-8222-222222222222',
        url: 'https://files.example/m.glb',
        url_expires_at: '2026-12-02T10:00:00Z',
        bbox_mm: { width_mm: 2000, depth_mm: 900, height_mm: 800 },
        licence: 'permission:x',
        attribution: null,
        redistribution: false,
      },
    ],
    refused: [],
  };
}

async function mount(plan: PlanScene) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  // eslint-disable-next-line @typescript-eslint/require-await -- act flushes the effects it starts
  await act(async () =>
    root!.render(
      createElement(
        FurnitureFlag.Provider,
        { value: true },
        createElement(View3D, { plan, mode: 'orbit', doc: plan, levelId: planLevel(plan).id }),
      ),
    ),
  );
  await act(async () => {
    flushFrames();
    await Promise.resolve();
  });
}

const listText = () =>
  [...host.querySelectorAll('ul[aria-label="Furniture in 3D"] button')].map((b) => b.textContent);

beforeEach(() => {
  installDom();
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
  window.localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(models()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ),
  );
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('W2.09 real models in the 3D view', () => {
  it('shows the box first, then swaps in the model and says "Real model"', async () => {
    let resolve!: (o: THREE.Object3D) => void;
    load.next = () => new Promise((r) => (resolve = r));
    await mount(withSofa());
    expect(listText()).toContain('Sofa');
    await act(async () => {
      resolve(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
      await Promise.resolve();
    });
    expect(listText()).toContain('Sofa. Real model');
    // A piece without a catalogue model stays a plain box.
    expect(listText().some((t) => t?.startsWith('Side table') || t?.includes('table'))).toBe(true);
  });

  it('keeps the box with the reason when the model fails to load (AC-04)', async () => {
    load.next = () => Promise.reject(new Error('timeout'));
    await mount(withSofa());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(listText()).toContain('Sofa. 3D model took too long');
  });
});
