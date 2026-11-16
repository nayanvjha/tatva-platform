// @vitest-environment jsdom
import type { CatalogueProduct, PlanScene } from '@tatva/contracts';
import {
  applyPlanCommand,
  applyPlanCommands,
  catalogueEntry,
  createBlankPlan,
  FURNITURE_BADGES,
  type PlanCommand,
} from '@tatva/design';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readRealProducts, REAL_PRODUCTS_COPY, resetRealProducts } from '@/lib/catalogue';
import { FurnishPreviewList } from './ChangePreview';
import { FurnitureFlag } from './furniture-flag';
import { FurniturePanel } from './FurniturePanels';
import { FurniturePicker } from './FurniturePicker';
import { FURNISH_CHOICE_KEY, resetFurnishChoice } from './real-products';

/** BF-092: Real products in the picker, the own item, the furnish choice and one badge each. */

const BED: CatalogueProduct = {
  id: '9a7f0c1e-2b3d-4e5f-8a9b-0c1d2e3f4a5b',
  maker: 'Example Maker',
  maker_slug: 'example-maker',
  name: 'Panel bed',
  slug: 'panel-bed',
  category: 'bed',
  styles: [],
  demo: false,
  variants: [
    {
      id: '3b0d8c6e-6f4f-4d6b-9d55-1d6e2b9f0a11',
      code: 'q',
      label: 'Queen',
      width_mm: 1_620,
      depth_mm: 2_100,
      height_mm: 900,
      front_access: 'none',
      size_provenance: 'manufacturer_confirmed',
      legacy_library_id: null,
      finishes: [],
    },
  ],
};
const SOFA: CatalogueProduct = {
  ...BED,
  id: '9a7f0c1e-2b3d-4e5f-8a9b-0c1d2e3f4a5c',
  name: 'Wide sofa',
  slug: 'wide-sofa',
  category: 'sofa',
  variants: [{ ...BED.variants[0]!, id: '3b0d8c6e-6f4f-4d6b-9d55-1d6e2b9f0a12', width_mm: 9_000 }],
};

function bedroom(): PlanScene {
  return applyPlanCommand(createBlankPlan('Catalogue'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_600,
    name: 'Bedroom 1',
    room_type: 'bedroom',
  });
}

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
const list = (data: CatalogueProduct[]) => ({ data, page: 1, total: data.length });

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  resetRealProducts();
  resetFurnishChoice();
  window.localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
});
const mount = async (el: ReactElement) => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root!.render(<FurnitureFlag.Provider value>{el}</FurnitureFlag.Provider>);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};
const text = () => host!.textContent ?? '';
const q = (sel: string) => host!.querySelector(sel);

describe('Real products in the picker (DS-034 in Simple mode)', () => {
  it('lists verified products under Generic pieces with the product line, the maker line and one badge', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply(200, list([BED]))),
    );
    const ran: PlanCommand[] = [];
    const plan = bedroom();
    await mount(
      <FurniturePicker
        plan={plan}
        roomId={plan.rooms[0]!.id}
        units="metric"
        run={(c) => ran.push(...(Array.isArray(c) ? c : [c]))}
        onClose={() => {}}
      />,
    );
    const generic = q('[data-testid="generic-pieces"]')!;
    const real = q('[data-testid="real-products"]')!;
    expect(generic.compareDocumentPosition(real) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(real.textContent).toContain('Real products');
    const row = q(`[data-testid="real-product-${BED.variants[0]!.id}"]`)!;
    expect(row.textContent).toContain('Example Maker Panel bed, 1,620 mm x 2,100 mm x 900 mm');
    expect(row.textContent).toContain('Size confirmed by the maker');
    expect(row.querySelectorAll('[class*="furnBadge"]')).toHaveLength(1);
    expect(row.textContent).toContain(FURNITURE_BADGES.verified);
    // Every generic row has exactly one badge too.
    for (const b of generic.querySelectorAll('button'))
      expect(b.querySelectorAll('[class*="furnBadge"]')).toHaveLength(1);
    // No price anywhere.
    expect(text()).not.toMatch(/₹|\bRs\b|INR|price/i);
    act(() => (row as HTMLElement).click());
    expect(ran).toHaveLength(1);
    expect(ran[0]).toMatchObject({ type: 'add_furniture', catalogue: { verified: true } });
    const after = applyPlanCommands(plan, ran);
    expect(after.furniture[0]!.size.source).toBe('catalogue_listed');
  });

  it('filters by kind and by fits-this-room only', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply(200, list([BED, SOFA]))),
    );
    const plan = bedroom();
    await mount(
      <FurniturePicker
        plan={plan}
        roomId={plan.rooms[0]!.id}
        units="metric"
        run={() => {}}
        onClose={() => {}}
      />,
    );
    const selects = [
      ...host!.querySelectorAll('[data-testid="real-products"] select'),
    ] as HTMLSelectElement[];
    expect(selects).toHaveLength(2);
    expect(q(`[data-testid="real-product-${SOFA.variants[0]!.id}"]`)).toBeTruthy();
    act(() => {
      selects[1]!.value = 'fits';
      selects[1]!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(q(`[data-testid="real-product-${SOFA.variants[0]!.id}"]`)).toBeNull();
    expect(q(`[data-testid="real-product-${BED.variants[0]!.id}"]`)).toBeTruthy();
  });

  it('says so when the catalogue is off or has no verified product, and when it fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply(404, { error: { code: 'NOT_FOUND' } })),
    );
    const plan = bedroom();
    await mount(
      <FurniturePicker
        plan={plan}
        roomId={plan.rooms[0]!.id}
        units="metric"
        run={() => {}}
        onClose={() => {}}
      />,
    );
    expect(q('[data-testid="real-products-none"]')?.textContent).toBe(REAL_PRODUCTS_COPY.none);
    expect(q('[data-testid="furniture-item-bed_double"]')).toBeTruthy();
    expect((await readRealProducts(() => reply(500, {}) as never)).state).toBe('error');
    expect((await readRealProducts(() => Promise.reject(new Error('offline')))).state).toBe(
      'error',
    );
    const demo = {
      ...BED,
      variants: [{ ...BED.variants[0]!, size_provenance: 'demo_template' as const }],
    };
    expect((await readRealProducts(() => reply(200, list([demo])) as never)).state).toBe('none');
  });

  it('adds the person own item with the size they typed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply(404, {})),
    );
    const ran: PlanCommand[] = [];
    const plan = bedroom();
    await mount(
      <FurniturePicker
        plan={plan}
        roomId={plan.rooms[0]!.id}
        units="metric"
        run={(c) => ran.push(...(Array.isArray(c) ? c : [c]))}
        onClose={() => {}}
      />,
    );
    act(() => (q('[data-testid="own-item-open"]') as HTMLElement).click());
    const inputs = [
      ...host!.querySelectorAll('[data-testid="own-item"] input'),
    ] as HTMLInputElement[];
    // React tracks the value set through the prototype setter (as a person typing).
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
    const type = (el: HTMLInputElement, v: string) =>
      act(() => {
        proto.set?.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    type(inputs[0]!, 'My old chest');
    type(inputs[1]!, '80');
    type(inputs[2]!, '45');
    type(inputs[3]!, '90');
    act(() => (q('[data-testid="own-item-add"]') as HTMLElement).click());
    expect(ran[0]).toMatchObject({
      type: 'add_furniture',
      own: { label: 'My old chest', width_mm: 800, depth_mm: 450, height_mm: 900 },
    });
    const after = applyPlanCommands(plan, ran);
    act(() => root!.unmount());
    host!.remove();
    await mount(
      <FurniturePanel
        plan={after}
        id={after.furniture[0]!.id}
        units="metric"
        findings={[]}
        run={() => {}}
        onDone={() => {}}
      />,
    );
    expect(q('[data-testid="furniture-badge"]')?.textContent).toBe(FURNITURE_BADGES.own);
  });

  it('keeps the furnish choice on this device', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply(404, {})),
    );
    const plan = bedroom();
    await mount(
      <FurniturePicker
        plan={plan}
        roomId={plan.rooms[0]!.id}
        units="metric"
        run={() => {}}
        onClose={() => {}}
      />,
    );
    const fs = q('[data-testid="furnish-choice"]')!;
    expect(fs.textContent).toContain('Use real products where you can');
    expect(fs.textContent).toContain('Use generic pieces only');
    const radios = fs.querySelectorAll('input');
    expect((radios[1] as HTMLInputElement).checked).toBe(true);
    act(() => (radios[0] as HTMLElement).click());
    expect(window.localStorage.getItem(FURNISH_CHOICE_KEY)).toBe('real');
  });
});

describe('badges in a preview (D-BF-0922)', () => {
  it('shows each kind badge once under the piece lines', async () => {
    await mount(
      <FurnishPreviewList
        pieces={[
          'Bed line',
          FURNITURE_BADGES.verified,
          FURNITURE_BADGES.generic,
          FURNITURE_BADGES.verified,
        ]}
      />,
    );
    expect(text().split(FURNITURE_BADGES.verified)).toHaveLength(2);
    expect(text()).toContain(FURNITURE_BADGES.generic);
    expect(catalogueEntry(BED, BED.variants[0]!).verified).toBe(true);
  });
});
