import type { CatalogueBrowseResult, CatalogueCard } from '@tatva/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { browsePath, filtersFrom, productsHref } from '@/lib/web-products';
import { WEB_PRODUCTS_COPY as C } from './copy';
import { dimensionText, ProductGrid } from './ProductCard';
import { ProductFiltersPanel, ProductResults, ProductSearchForm } from './ProductList';
import { parseRecent, RECENT_KEY, remember } from './RecentlyViewed';

const card: CatalogueCard = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'TEST Walnut panel bed',
  brand: 'TEST Acme Living',
  brand_slug: 'test-acme',
  category: 'bed',
  styles: ['japandi'],
  materials: ['solid_wood'],
  colours: ['walnut'],
  cover: {
    image: {
      file_id: 'f',
      url: 'https://x/t',
      width: 400,
      height: 300,
      alt: 'TEST walnut bed from the front',
    },
    credit: 'Photo: TEST FIXTURE supplier',
  },
  data_state: 'verified',
  size: {
    min_width_mm: 1620,
    max_width_mm: 1920,
    min_depth_mm: 2100,
    max_depth_mm: 2100,
    min_height_mm: 900,
    max_height_mm: 900,
  },
  size_count: 2,
};

const result = (over: Partial<CatalogueBrowseResult> = {}): CatalogueBrowseResult => ({
  data: [card],
  page: 1,
  total: 1,
  sort: 'name',
  facets: {
    brands: [{ value: 'test-acme', label: 'TEST Acme Living', count: 1 }],
    materials: [{ value: 'solid_wood', label: 'Solid wood', count: 1 }],
    colours: [],
    styles: [],
    categories: [{ value: 'bed', label: 'Beds', count: 1 }],
  },
  price_display: 'not_shown',
  ...over,
});

describe('EC-006 web product cards', () => {
  it('show the photo with its credit, brand, tags, data state, size and the price line', () => {
    const out = renderToStaticMarkup(<ProductGrid cards={[card]} />);
    expect(out).toContain('href="/products/item/00000000-0000-4000-8000-000000000001"');
    expect(out).toContain('alt="TEST walnut bed from the front"');
    expect(out).toContain('Photo: TEST FIXTURE supplier');
    expect(out).toContain('TEST Acme Living · Beds');
    expect(out).toContain('Solid wood, Walnut');
    expect(out).toContain('Verified');
    expect(out).toContain('2 sizes');
    expect(out).toContain(C.price);
    expect(out).not.toMatch(/₹|add to cart|buy now|checkout/i);
  });

  it('a card without a photo says so instead of a broken image', () => {
    const out = renderToStaticMarkup(<ProductGrid cards={[{ ...card, cover: null }]} />);
    expect(out).toContain(C.noPhoto);
    expect(out).not.toContain('<img');
  });

  it('dimension line: millimetres with feet and inches, and ranges across sizes', () => {
    expect(dimensionText(card.size)).toBe(
      'W 1,620 mm to 1,920 mm × D 2,100 mm × H 900 mm (5 ft 4 in to 6 ft 4 in × 6 ft 11 in × 2 ft 11 in)',
    );
  });
});

describe('EC-006 web filters and addresses', () => {
  it('keeps only valid filters from the address, one by one', () => {
    expect(
      filtersFrom({
        q: 'walnut bed',
        material: 'solid_wood',
        colour: 'chartreuse',
        sort: 'price',
        page: '2',
        verified_only: 'true',
        category: 'bed',
      }),
    ).toEqual({ q: 'walnut bed', material: 'solid_wood', page: 2, verified_only: true });
    expect(filtersFrom({ min_width_mm: '2000', max_width_mm: '1000' })).toEqual({
      min_width_mm: 2000,
    });
  });

  it('builds page and API addresses', () => {
    expect(productsHref('/products/bed', { brand: 'test-acme', page: 1 })).toBe(
      '/products/bed?brand=test-acme',
    );
    expect(productsHref('/products/search', { q: 'sofa', page: 3 })).toBe(
      '/products/search?q=sofa&page=3',
    );
    expect(browsePath({ category: 'bed', verified_only: true })).toBe(
      '/catalogue/browse?category=bed&verified_only=true',
    );
  });

  it('facet links toggle one choice per group and show counts', () => {
    const out = renderToStaticMarkup(
      <ProductFiltersPanel
        base="/products/bed"
        filters={{ brand: 'test-acme' }}
        result={result()}
        searching={false}
      />,
    );
    expect(out).toContain('aria-current="true"');
    expect(out).toContain('href="/products/bed"');
    expect(out).toContain('href="/products/bed?brand=test-acme&amp;material=solid_wood"');
    expect(out).not.toContain('Best match');
    expect(out).not.toMatch(/price/i);
  });

  it('empty results show the empty state with a way back, never an error', () => {
    const filtered = renderToStaticMarkup(
      <ProductResults
        base="/products/bed"
        filters={{ colour: 'grey' }}
        result={result({ data: [], total: 0 })}
        emptyText={C.emptyCategory}
      />,
    );
    expect(filtered).toContain(C.empty);
    expect(filtered).toContain(C.clear);
    const plain = renderToStaticMarkup(
      <ProductResults
        base="/products/bed"
        filters={{}}
        result={result({ data: [], total: 0 })}
        emptyText={C.emptyCategory}
      />,
    );
    expect(plain).toContain('written permission');
  });

  it('search form posts to the search page, or says search is not available', () => {
    expect(renderToStaticMarkup(<ProductSearchForm on q="sofa" />)).toContain(
      'action="/products/search"',
    );
    expect(renderToStaticMarkup(<ProductSearchForm on={false} />)).toContain(C.searchOff);
  });
});

describe('EC-006 recently viewed (this browser only)', () => {
  it('remembers the latest eight, newest first, and survives bad storage', () => {
    const data = new Map<string, string>();
    const store = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    for (let i = 0; i < 10; i++)
      remember(store, {
        id: `00000000-0000-4000-8000-00000000000${i}`,
        name: `TEST ${i}`,
        brand: 'TEST',
      });
    const list = parseRecent(data.get(RECENT_KEY));
    expect(list).toHaveLength(8);
    expect(list[0]!.name).toBe('TEST 9');
    expect(parseRecent('not json')).toEqual([]);
    expect(parseRecent('[{"id":"x"}]')).toEqual([]);
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => remember(broken, { id: card.id, name: 'x', brand: 'y' })).not.toThrow();
  });
});
