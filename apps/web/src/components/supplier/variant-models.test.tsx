// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VariantModelUpload } from './VariantModels';

/**
 * Scenario 2 W0.06: the supplier's 3D upload control. It shows the slot's state in the spec words
 * (Uploading, Checking the model, Ready, Rejected), the measured size when ready and the rejection
 * reasons as text. Every name is a TEST FIXTURE.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = '00000000-0000-4000-8000-000000000601';
const V = '00000000-0000-4000-8000-000000000602';
const PERM = '00000000-0000-4000-8000-000000000603';
const limits = {
  max_bytes: 15_728_640,
  max_triangles: 100_000,
  max_textures: 8,
  max_texture_px: 2048,
};
const asset = (state: 'checking' | 'ready' | 'rejected', extra: object = {}) => ({
  id: '00000000-0000-4000-8000-000000000604',
  variant_id: V,
  slot: 'model_glb' as const,
  state,
  reasons: [],
  bbox_mm: null,
  polygon_count: null,
  updated_at: '2026-11-29T10:00:00.000Z',
  ...extra,
});
const variant = (model_glb: ReturnType<typeof asset> | null) => ({
  id: V,
  code: 'q-1600',
  label: 'TEST FIXTURE queen',
  model_glb,
});
const permissions = [
  { id: PERM, source_name: 'TEST FIXTURE sheet', granted_on: '2026-11-01', expires_on: null },
];

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('VariantModelUpload', () => {
  it('offers an upload with the permission and the caps when the slot is empty', () => {
    act(() =>
      root.render(
        <VariantModelUpload
          productId={P}
          variant={variant(null)}
          permissions={permissions}
          limits={limits}
        />,
      ),
    );
    expect(host.textContent).toContain('No 3D model yet');
    expect(host.textContent).toContain('TEST FIXTURE sheet, given 2026-11-01');
    expect(host.textContent).toContain('At most 1,00,000 triangles');
    expect(host.querySelector('input[type="file"]')?.getAttribute('accept')).toContain('.glb');
  });

  it('shows Ready with the measured size in millimetres', () => {
    const ready = asset('ready', {
      bbox_mm: { width_mm: 1620, depth_mm: 2100, height_mm: 900 },
      polygon_count: 12,
    });
    act(() =>
      root.render(
        <VariantModelUpload
          productId={P}
          variant={variant(ready)}
          permissions={permissions}
          limits={limits}
        />,
      ),
    );
    expect(host.textContent).toContain('Ready');
    expect(host.textContent).toContain('1,620 x 2,100 x 900 mm, 12 triangles');
    expect(host.querySelector('input[type="file"]')).toBeNull();
  });

  it('shows Rejected with each reason as text, and allows a new upload', () => {
    const rejected = asset('rejected', {
      reasons: [
        {
          code: 'too_many_triangles',
          message: '4,12,000 triangles; the limit is 1,00,000.',
          measured: 412_000,
          limit: 100_000,
        },
      ],
    });
    act(() =>
      root.render(
        <VariantModelUpload
          productId={P}
          variant={variant(rejected)}
          permissions={permissions}
          limits={limits}
        />,
      ),
    );
    expect(host.textContent).toContain('Rejected');
    expect(host.querySelector('[aria-label="Why the model was rejected"]')?.textContent).toBe(
      '4,12,000 triangles; the limit is 1,00,000.',
    );
    expect(host.querySelector('input[type="file"]')).not.toBeNull();
  });

  it('asks again while the model is being checked, then shows the answer', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(asset('ready', { polygon_count: 12 })), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    act(() =>
      root.render(
        <VariantModelUpload
          productId={P}
          variant={variant(asset('checking'))}
          permissions={permissions}
          limits={limits}
          fetcher={fetcher as unknown as typeof fetch}
        />,
      ),
    );
    expect(host.textContent).toContain('Checking the model');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String((fetcher.mock.calls[0] as unknown[])[0])).toContain(
      `/supplier/products/${P}/variants/${V}/assets/model_glb`,
    );
    expect(host.textContent).toContain('Ready');
  });
});
