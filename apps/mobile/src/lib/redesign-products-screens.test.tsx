import { act, fireEvent, screen } from '@testing-library/react-native';
import type { CatalogueCard, RedesignProducts, RedesignShortlist } from '@tatva/contracts';
import { DesignProducts } from '@/components/ai/RedesignProducts';
import { RoomRedesign } from '@/components/ai/RoomRedesign';
import type * as ApiModule from '@/lib/api';
import { resetFeatures } from '@/lib/features';
import { show } from '@/lib/testing/fixtures';

// EC-010 product-aware redesign (spec EC-R-05b shortlist, EC-R-09 products in this design).
// Tests live outside src/app so expo-router never treats them as routes.

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));
jest.mock('@/lib/session/store', () => ({
  sessionStore: { get: () => Promise.resolve('token') },
}));

const SET = '00000000-0000-4000-8000-0000000000c9';
const RUN = '00000000-0000-4000-8000-0000000000a9';
const SOFA = '00000000-0000-4000-8000-00000000050a';
const SOFA2 = '00000000-0000-4000-8000-00000000050b';

const card = (id: string, name: string, category: CatalogueCard['category']): CatalogueCard => ({
  id,
  name,
  brand: 'TEST Maker',
  brand_slug: 'test-maker',
  category,
  styles: [],
  materials: [],
  colours: [],
  cover: {
    image: { file_id: id, url: `https://img.test/${id}`, width: 800, height: 600, alt: name },
    credit: null,
  },
  data_state: 'verified',
  size: {
    min_width_mm: 2000,
    max_width_mm: 2000,
    min_depth_mm: 900,
    max_depth_mm: 900,
    min_height_mm: 800,
    max_height_mm: 800,
  },
  size_count: 1,
});

const shortlist: RedesignShortlist = {
  room: 'living',
  room_needed: false,
  categories: [
    {
      category: 'sofa',
      label: 'Sofas',
      products: [
        { card: card(SOFA, 'TEST Velvet sofa', 'sofa'), reasons: ['style'], usable_in_image: true },
        { card: card(SOFA2, 'TEST Linen sofa', 'sofa'), reasons: [], usable_in_image: false },
      ],
      without_product: 'approximation',
    },
    { category: 'rug', label: 'Rugs', products: [], without_product: 'approximation' },
  ],
  max_products: 3,
  price_display: 'not_shown',
};

function serve(over: Record<string, (opts?: RequestOpts) => Promise<unknown>> = {}) {
  mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = Object.keys(over).find((k) => key === k || key.startsWith(k));
    if (hit) return over[hit]!(opts);
    if (key === 'GET /app/features') {
      return Promise.resolve({
        flags: {
          ai_redesign: { state: 'on', missing: [] },
          product_matching: { state: 'on', missing: [] },
        },
      });
    }
    if (key === 'GET /taxonomy/styles') return Promise.resolve({ data: [] });
    if (key.startsWith('GET /rooms/redesigns/shortlist')) return Promise.resolve(shortlist);
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}
const flush = async (n = 10) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};
const calls = (method: string, prefix: string) =>
  mockRequest.mock.calls.filter(
    ([p, o]) => (o?.method ?? 'GET') === method && p.startsWith(prefix),
  );

beforeEach(() => {
  mockRequest.mockReset();
  resetFeatures();
});

describe('EC-R-05b products to use (EC-010)', () => {
  it('lists real products for the room, says what has none, and sends the chosen ones', async () => {
    serve({
      // The start itself is covered in redesign-screens; here only its body matters.
      'POST /rooms/redesigns': () => Promise.reject(new Error('stop')),
    });
    show(<RoomRedesign setId={SET} />);
    await flush(20);
    expect(calls('GET', '/rooms/redesigns/shortlist')[0]![0]).toContain(`set_id=${SET}`);
    expect(screen.getByText('TEST Velvet sofa')).toBeTruthy();
    expect(screen.getByText('Matches the style')).toBeTruthy();
    expect(
      screen.getByText(
        "Its photo can't be changed by Tatva AI, so it will show as a similar product.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'No rugs on Tatva yet. Tatva AI will draw one, labelled "Tatva AI approximation".',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/₹|Price:/)).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByRole('checkbox', { name: 'Use TEST Velvet sofa' }));
      await Promise.resolve();
    });
    expect(screen.getByRole('checkbox', { name: 'Remove TEST Velvet sofa' })).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Make 3 designs' }));
      await Promise.resolve();
    });
    await flush();
    expect(calls('POST', '/rooms/redesigns')[0]![1]!.body).toMatchObject({
      set_id: SET,
      product_ids: [SOFA],
    });
  });
});

describe('EC-R-09 products in this design (EC-010)', () => {
  it('shows the four labels in words, real products only on exact and similar, and no total', async () => {
    const data: RedesignProducts = {
      run_id: RUN,
      room: 'living',
      lines: [
        {
          label: 'exact',
          category: 'sofa',
          category_label: 'Sofas',
          product: card(SOFA, 'TEST Velvet sofa', 'sofa'),
          note: "This product's own photo was used to make the design.",
        },
        {
          label: 'similar',
          category: 'sofa',
          category_label: 'Sofas',
          product: card(SOFA2, 'TEST Linen sofa', 'sofa'),
          note: 'Looks similar, not the same item',
        },
        {
          label: 'approximation',
          category: 'rug',
          category_label: 'Rugs',
          product: null,
          note: 'Drawn by Tatva AI. Not a real product.',
        },
        {
          label: 'concept',
          category: 'kitchen_base',
          category_label: 'Kitchen base units',
          product: null,
          note: 'Made to order. Ask a professional to make this.',
        },
      ],
      priced_lines: 0,
      unpriced_lines: 2,
      total: null,
      price_display: 'not_shown',
      no_longer_listed: 1,
    };
    serve({ [`GET /rooms/redesigns/${RUN}/products`]: () => Promise.resolve(data) });
    show(<DesignProducts runId={RUN} />);
    await flush();
    for (const word of [
      'Exact product',
      'Similar product',
      'Tatva AI approximation',
      'Custom concept',
    ])
      expect(screen.getByText(word)).toBeTruthy();
    expect(screen.getByText('Looks similar, not the same item')).toBeTruthy();
    expect(screen.getByText('Drawn by Tatva AI. Not a real product.')).toBeTruthy();
    expect(screen.getAllByText('Price not shown on Tatva yet')).toHaveLength(2);
    expect(
      screen.getByText(
        'Prices are not shown on Tatva yet, so there is no total. 2 products have no price.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('1 product is no longer listed.')).toBeTruthy();
    expect(screen.queryByText(/₹/)).toBeNull();
  });
});
