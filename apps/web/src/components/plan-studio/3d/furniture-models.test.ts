import { furnitureFootprint } from '@tatva/design';
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import {
  failWords,
  loadModel,
  MODEL_COPY,
  placeModel,
  readVariantModels,
  resetModelCache,
  withinBudget,
} from './furniture-models';

afterEach(() => resetModelCache());

/** A unit model 1 x 0.8 x 0.4 m, off-centre and lifted, front towards +Z. */
function template(): THREE.Object3D {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.8, 0.4));
  mesh.position.set(0.3, 0.5, -0.1);
  const g = new THREE.Group();
  g.add(mesh);
  return g;
}

const piece = (rotation_deg: number, elevation_mm = 0) => ({
  x_mm: 2000,
  y_mm: 1500,
  rotation_deg,
  elevation_mm,
  size: { width_mm: 2000, depth_mm: 900, height_mm: 800 },
});

describe('W2.09 model placement in three.js (AC-01)', () => {
  it.each([0, 90, 180, 270])(
    'rotation %i: the box matches the plan footprint within 1 mm',
    (deg) => {
      const f = piece(deg);
      const g = placeModel(template(), f)!;
      g.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(g);
      const foot = furnitureFootprint(f);
      const xs = foot.map((p) => p.x);
      const ys = foot.map((p) => p.y);
      expect(Math.abs(b.min.x * 1000 - Math.min(...xs))).toBeLessThan(1);
      expect(Math.abs(b.max.x * 1000 - Math.max(...xs))).toBeLessThan(1);
      expect(Math.abs(b.min.z * 1000 - Math.min(...ys))).toBeLessThan(1);
      expect(Math.abs(b.max.z * 1000 - Math.max(...ys))).toBeLessThan(1);
      expect(Math.abs(b.min.y * 1000)).toBeLessThan(1);
      expect(Math.abs(b.max.y * 1000 - 800)).toBeLessThan(1);
    },
  );

  it('turns the model with the plan: its front corner lands on the footprint corner', () => {
    const f = piece(90);
    const g = placeModel(template(), f)!;
    g.updateMatrixWorld(true);
    // The template's back-left-bottom corner (min x, min z) maps to footprint corner 0.
    const corner = new THREE.Vector3(0.3 - 0.5, 0.5 - 0.4, -0.1 - 0.2);
    const inner = g.children[0]!.children[0]!;
    const world = inner.localToWorld(corner.clone());
    const foot = furnitureFootprint(f);
    expect(world.x * 1000).toBeCloseTo(foot[0]!.x, 3);
    expect(world.z * 1000).toBeCloseTo(foot[0]!.y, 3);
  });

  it('lifts a wall-hung piece by its elevation', () => {
    const g = placeModel(template(), piece(0, 1200))!;
    g.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(g);
    expect(b.min.y * 1000).toBeCloseTo(1200, 3);
  });
});

describe('W2.09 model loading falls back to the box (AC-04)', () => {
  it('loads once per asset and reuses the cached model', async () => {
    let calls = 0;
    const loader = {
      loadAsync: () => {
        calls += 1;
        return Promise.resolve({ scene: template() });
      },
    };
    const m = { asset_id: 'a1', url: 'https://files.example/a1.glb' };
    const a = await loadModel(m, 1000, loader);
    const b = await loadModel({ ...m, url: 'https://files.example/a1-new.glb' }, 1000, loader);
    expect(a).toBe(b);
    expect(calls).toBe(1);
  });

  it('says why when a model fails or times out, and tries again next time', async () => {
    const failing = { loadAsync: () => Promise.reject(new Error('404')) };
    const err = await loadModel({ asset_id: 'a2', url: 'u' }, 1000, failing).catch(
      (e: unknown) => e,
    );
    expect(failWords(err)).toBe(MODEL_COPY.failed);
    const never = { loadAsync: () => new Promise<{ scene: THREE.Object3D }>(() => {}) };
    const late = await loadModel({ asset_id: 'a3', url: 'u' }, 10, never).catch((e: unknown) => e);
    expect(failWords(late)).toBe(MODEL_COPY.timeout);
    const ok = { loadAsync: () => Promise.resolve({ scene: template() }) };
    await expect(loadModel({ asset_id: 'a2', url: 'u' }, 1000, ok)).resolves.toBeTruthy();
  });
});

describe('W2.09 room budget (AC-05)', () => {
  it('shows at most the budget per room and leaves the rest as boxes', () => {
    const models = new Map([['v', {}]]);
    const pieces = [
      { id: 'a', variant: 'v', room: 'r1' },
      { id: 'b', variant: 'v', room: 'r1' },
      { id: 'c', variant: 'v', room: 'r1' },
      { id: 'd', variant: 'v', room: 'r2' },
      { id: 'e', variant: null, room: 'r2' },
      { id: 'f', variant: 'other', room: 'r2' },
    ];
    const { shown, over } = withinBudget(pieces, models, 2);
    expect([...shown]).toEqual(['a', 'b', 'd']);
    expect([...over]).toEqual(['c']);
  });
});

describe('W2.09 reading the models', () => {
  it('reads models and size refusals, and treats a failed read as boxes only', async () => {
    const body = {
      data: [
        {
          variant_id: '11111111-1111-4111-8111-111111111111',
          asset_id: '22222222-2222-4222-8222-222222222222',
          url: 'https://files.example/m.glb',
          url_expires_at: '2026-12-02T10:00:00Z',
          bbox_mm: { width_mm: 2000, depth_mm: 900, height_mm: 800 },
          licence: 'permission:x',
          attribution: null,
          redistribution: false,
        },
      ],
      refused: [
        {
          variant_id: '33333333-3333-4333-8333-333333333333',
          reason: 'size_mismatch',
          message: 'm',
        },
      ],
    };
    const seen: string[] = [];
    const fetcher = ((url: string) => {
      seen.push(url);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }) as unknown as typeof fetch;
    const r = await readVariantModels(['11111111-1111-4111-8111-111111111111'], fetcher);
    expect(seen[0]).toContain(
      '/catalogue/variants/models?ids=11111111-1111-4111-8111-111111111111',
    );
    expect(r.models.size).toBe(1);
    expect(r.refused.get('33333333-3333-4333-8333-333333333333')).toBe(MODEL_COPY.sizeOff);
    const down = (() =>
      Promise.resolve(new Response('{}', { status: 500 }))) as unknown as typeof fetch;
    const none = await readVariantModels(['11111111-1111-4111-8111-111111111111'], down);
    expect(none.models.size).toBe(0);
  });
});
