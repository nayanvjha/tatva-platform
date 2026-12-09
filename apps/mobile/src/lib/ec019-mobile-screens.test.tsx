import { act, fireEvent, screen } from '@testing-library/react-native';
import {
  SUPPLIER_ENQUIRY_CONSENT_VERSION,
  type AppFeatures,
  type CatalogueCard,
  type CatalogueCategoryList,
  type CatalogueItemPage,
  type FeatureFlagId,
  type HomeProjectPeople,
  type HomeProjectSteps,
  type Me,
  type RateCard,
  type SupplierEnquiryThread,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import type * as Zod from 'zod';
import { CanvasSegments } from '@/components/boards/CanvasSegments';
import { HomeProjectScreen } from '@/components/plans/HomeProjectScreen';
import { PlanEstimate } from '@/components/plans/PlanEstimate';
import { ASK_APP, PRODUCTS_APP } from '@/components/products/copy';
import { EnquiryThreadScreen } from '@/components/products/EnquiryScreens';
import { ProductBrowseScreen } from '@/components/products/ProductBrowseScreen';
import { ProductScreen } from '@/components/products/ProductScreen';
import { ProductsHome } from '@/components/products/ProductsHome';
import type * as ApiModule from '@/lib/api';
import { baseMe, emitConnection, show } from '@/lib/testing/fixtures';
import { resetFeatures } from './features';
import { homePlan } from './plan-test-fixtures';
import { browsePath, dimensionText } from './products';

/**
 * EC-019 (TATVA-DOCS/36 Prompt 019): the phone's first stage. Products (browse, search, product
 * page, "Ask the supplier" with consent, save to a board), the plan estimate tab, and a home
 * project's people and checklist. Never a price before D-EC-0601; no cart (D-EC-12). Every name
 * is a TEST FIXTURE.
 */

type Opts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
const { ApiError } = jest.requireActual<typeof ApiModule>('@/lib/api');
jest.mock('@/lib/analytics', () => ({ track: jest.fn(), useScreenView: () => undefined }));
const mockPush = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof ReactModule>('react');
  return {
    router: { push: (...a: unknown[]) => mockPush(...a), replace: jest.fn(), back: jest.fn() },
    Redirect: () => null,
    useLocalSearchParams: () => ({}),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockAuth = {
  state: { kind: 'signed_in', me: null as unknown as Me } as
    { kind: 'signed_in'; me: Me } | { kind: 'signed_out' },
};
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});
const mockStartGated = jest.fn<void, unknown[]>();
jest.mock('@/lib/sign-in-flow', () => ({
  homeFor: () => '/',
  useSignInFlow: () => ({ browsing: true }),
  signInFlow: { startGated: (...a: unknown[]) => mockStartGated(...a) },
}));

const P1 = '00000000-0000-4000-8000-000000019001';
const P2 = '00000000-0000-4000-8000-000000019002';
const V1 = '00000000-0000-4000-8000-000000019011';
const BOARD = '00000000-0000-4000-8000-000000019021';
const ENQ = '00000000-0000-4000-8000-000000019031';
const HP = '00000000-0000-4000-8000-000000019041';
const STEP = '00000000-0000-4000-8000-000000019042';

const card = (id: string, name: string): CatalogueCard => ({
  id,
  name,
  brand: 'TEST Acme Living',
  brand_slug: 'test-acme',
  category: 'bed',
  styles: ['japandi'],
  materials: ['solid_wood'],
  colours: ['walnut'],
  cover: null,
  data_state: 'verified',
  size: {
    min_width_mm: 1620,
    max_width_mm: 1620,
    min_depth_mm: 2100,
    max_depth_mm: 2100,
    min_height_mm: 900,
    max_height_mm: 900,
  },
  size_count: 1,
});

const item = (over: Partial<CatalogueItemPage> = {}): CatalogueItemPage => ({
  card: card(P1, 'TEST Walnut panel bed'),
  description: 'A low queen bed. TEST FIXTURE.',
  gallery: [],
  variants: [
    {
      id: V1,
      code: 'q',
      label: 'TEST Queen',
      width_mm: 1620,
      depth_mm: 2100,
      height_mm: 900,
      front_access: 'none',
      size_provenance: 'supplier_stated',
      legacy_library_id: null,
      finishes: [],
    },
  ],
  availability: [
    {
      variant_id: V1,
      city: 'gurugram',
      status: 'made_to_order',
      as_of: '2026-11-02',
      source: 'TEST FIXTURE supplier sheet',
    },
  ],
  supplier: {
    name: 'TEST FIXTURE supplier',
    city: 'gurugram',
    verified_on: '2026-11-02',
    slug: 'test-supplier',
    public_url: null,
    takes_enquiries: true,
  },
  similar: [card(P2, 'TEST Oak bed')],
  related: [],
  price_display: 'not_shown',
  ...over,
});

const categories: CatalogueCategoryList = {
  categories: [
    { category: 'bed', label: 'Beds', count: 2 },
    { category: 'sofa', label: 'Sofas', count: 0 },
  ],
  total: 2,
  text_search: true,
  visual_search: 'not_set_up',
  price_display: 'not_shown',
};

const features = (on: FeatureFlagId[]): AppFeatures => ({
  flags: Object.fromEntries(on.map((id) => [id, { state: 'on', missing: [] }])),
});

type Routes = Record<string, (opts?: Opts) => Promise<unknown>>;
function serve(routes: Routes) {
  mockRequest.mockImplementation((path: string, opts?: Opts) => {
    if (path === '/app/features') return Promise.resolve(features(['catalogue', 'collections']));
    if (path === '/app/flags')
      return Promise.resolve({ canvas: false, boards: true, canvas_prefs: false, ai: false });
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const r = routes[key] ?? routes[path];
    return r ? r(opts) : new Promise(() => undefined);
  });
}
const flush = async (n = 12) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
    await Promise.resolve();
  });
  await flush();
};

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockStartGated.mockReset();
  resetFeatures();
  mockAuth.state = { kind: 'signed_in', me: baseMe };
  emitConnection(true, true);
});

afterEach(() => {
  // Nothing the phone sent or showed carries a price (D-EC-0601).
  for (const [, opts] of mockRequest.mock.calls)
    expect(JSON.stringify(opts?.body ?? {})).not.toMatch(/price|paise|₹/i);
});

describe('helpers', () => {
  it('builds the browse path from the set filters only, in a fixed order', () => {
    expect(browsePath({})).toBe('/catalogue/browse');
    expect(browsePath({ sort: 'name', q: 'walnut bed', category: 'bed', page: 2 })).toBe(
      '/catalogue/browse?q=walnut%20bed&category=bed&sort=name&page=2',
    );
    expect(browsePath({ verified_only: true, in_city: 'gurugram' })).toBe(
      '/catalogue/browse?in_city=gurugram&verified_only=true',
    );
  });

  it('writes sizes in millimetres with feet and inches beside (the web rule)', () => {
    expect(dimensionText(card(P1, 'x').size)).toBe(
      'W 1,620 mm × D 2,100 mm × H 900 mm (5 ft 4 in × 6 ft 11 in × 2 ft 11 in)',
    );
  });

  it('the Ideas tab segments list only the segments that are on, in order', () => {
    show(
      <CanvasSegments
        value="products"
        onChange={jest.fn()}
        shown={['ideas', 'products', 'boards']}
      />,
    );
    expect(
      screen
        .getAllByRole('tab')
        .map((t) => (t.props as { accessibilityLabel: string }).accessibilityLabel),
    ).toEqual(['Ideas, 1 of 3', 'Products, 2 of 3', 'Boards, 3 of 3']);
  });
});

describe('EC-P-01 Products segment', () => {
  it('shows search, the photo-search line, rooms and the categories that hold products', async () => {
    serve({ '/catalogue/categories': () => Promise.resolve(categories) });
    show(<ProductsHome />);
    await flush();
    expect(screen.getByText(PRODUCTS_APP.photoSearch)).toBeTruthy();
    expect(screen.getByLabelText(PRODUCTS_APP.searchLabel)).toBeTruthy();
    expect(screen.getByText('Beds')).toBeTruthy();
    // A category with nothing listed is not offered.
    expect(screen.queryByText('Sofas')).toBeNull();
    await press(screen.getByTestId('category-bed'));
    expect(mockPush).toHaveBeenCalledWith('/products/browse?category=bed');
    // A room chip narrows the rows to that room's categories.
    await press(screen.getByRole('radio', { name: 'Living room' }));
    expect(screen.queryByText('Beds')).toBeNull();
    expect(screen.getByText(PRODUCTS_APP.emptyCategory)).toBeTruthy();
  });

  it('an empty catalogue says why, and search off says so', async () => {
    serve({
      '/catalogue/categories': () =>
        Promise.resolve({ ...categories, total: 0, text_search: false, categories: [] }),
    });
    show(<ProductsHome />);
    await flush();
    expect(screen.getByText(PRODUCTS_APP.emptyCatalogue)).toBeTruthy();
    expect(screen.getByText(PRODUCTS_APP.searchOff)).toBeTruthy();
    expect(screen.queryByLabelText(PRODUCTS_APP.searchLabel)).toBeNull();
  });
});

describe('EC-P-02 browse', () => {
  it('lists cards with the honest price line and offers clear filters when filters empty it', async () => {
    const page = {
      data: [card(P1, 'TEST Walnut panel bed')],
      page: 1,
      total: 1,
      sort: 'name',
      facets: { brands: [], materials: [], colours: [], styles: [], categories: [] },
      price_display: 'not_shown',
    };
    serve({
      '/catalogue/browse?category=bed': () => Promise.resolve(page),
      '/catalogue/browse?category=bed&verified_only=true': () =>
        Promise.resolve({ ...page, data: [], total: 0 }),
    });
    show(<ProductBrowseScreen initialCategory="bed" />);
    await flush();
    expect(screen.getByText('TEST Walnut panel bed')).toBeTruthy();
    expect(screen.getByText(PRODUCTS_APP.price)).toBeTruthy();
    await press(screen.getByTestId(`product-tile-${P1}`));
    expect(mockPush).toHaveBeenCalledWith(`/products/${P1}`);
    await press(screen.getByRole('button', { name: PRODUCTS_APP.verifiedOnly }));
    expect(screen.getByText(PRODUCTS_APP.empty)).toBeTruthy();
    expect(screen.getByRole('button', { name: PRODUCTS_APP.clear })).toBeTruthy();
  });
});

describe('EC-P-04 product page', () => {
  it('shows the facts with their sources and never a price', async () => {
    serve({ [`/catalogue/items/${P1}`]: () => Promise.resolve(item()) });
    show(<ProductScreen id={P1} />);
    await flush();
    expect(screen.getAllByText('TEST Walnut panel bed').length).toBeGreaterThan(0);
    // On the page and on each rail card.
    expect(screen.getAllByText(PRODUCTS_APP.price).length).toBeGreaterThan(0);
    expect(screen.getByText('Supplier’s stated size, not confirmed by the maker')).toBeTruthy();
    expect(screen.getByText('Made to order in Gurugram.')).toBeTruthy();
    expect(screen.getByText(/TEST FIXTURE supplier sheet/)).toBeTruthy();
    expect(screen.getByTestId('rail-similar')).toBeTruthy();
    expect(screen.queryByTestId('rail-related')).toBeNull();
    expect(screen.queryByText(/₹|add to cart|buy now/i)).toBeNull();
  });

  it('a product that is no longer listed says so', async () => {
    serve({
      [`/catalogue/items/${P1}`]: () => Promise.reject(new ApiError('NOT_FOUND', 404, 'r')),
    });
    show(<ProductScreen id={P1} />);
    await flush();
    expect(screen.getByText(PRODUCTS_APP.gone)).toBeTruthy();
  });

  it('"Ask the supplier" needs the question and the consent, then sends with the consent version', async () => {
    const thread: SupplierEnquiryThread = {
      enquiry: {
        id: ENQ,
        status: 'open',
        product_id: P1,
        product_name: 'TEST Walnut panel bed',
        other_party: 'TEST FIXTURE supplier',
        last_message_at: '2026-11-21T06:00:00.000Z',
        unread: false,
        created_at: '2026-11-21T06:00:00.000Z',
      },
      messages: [],
      can_reply: false,
    };
    serve({
      [`/catalogue/items/${P1}`]: () => Promise.resolve(item()),
      [`POST /catalogue/items/${P1}/enquiries`]: () => Promise.resolve(thread),
    });
    show(<ProductScreen id={P1} />);
    await flush();
    await press(screen.getByTestId('product-ask'));
    await press(screen.getByTestId('ask-send'));
    expect(screen.getByText(ASK_APP.needText)).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('ask-text'), 'Does it come in teak? TEST');
    await press(screen.getByTestId('ask-send'));
    expect(screen.getByText(ASK_APP.needConsent)).toBeTruthy();
    await press(screen.getByRole('checkbox', { name: ASK_APP.consent('TEST FIXTURE supplier') }));
    await press(screen.getByTestId('ask-send'));
    const sent = mockRequest.mock.calls.find(([, o]) => o?.method === 'POST');
    expect(sent?.[0]).toBe(`/catalogue/items/${P1}/enquiries`);
    expect(sent?.[1]?.body).toMatchObject({
      body: 'Does it come in teak? TEST',
      consent: true,
      consent_version: SUPPLIER_ENQUIRY_CONSENT_VERSION,
    });
    expect(screen.getByText(ASK_APP.sent)).toBeTruthy();
  });

  it('signed out, "Ask the supplier" goes to sign-in and comes back to the product', async () => {
    mockAuth.state = { kind: 'signed_out' };
    serve({ [`/catalogue/items/${P1}`]: () => Promise.resolve(item()) });
    show(<ProductScreen id={P1} />);
    await flush();
    await press(screen.getByRole('button', { name: ASK_APP.signIn }));
    expect(mockStartGated).toHaveBeenCalledWith(ASK_APP.signInReason, `/products/${P1}`);
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
  });

  it('no "Ask the supplier" when the supplier cannot take questions', async () => {
    serve({
      [`/catalogue/items/${P1}`]: () =>
        Promise.resolve(item({ supplier: { ...item().supplier!, takes_enquiries: false } })),
    });
    show(<ProductScreen id={P1} />);
    await flush();
    expect(screen.queryByTestId('product-ask')).toBeNull();
  });

  it('"Save to a board" saves the product to the suggested board with kind product', async () => {
    const boardCard = {
      id: BOARD,
      name: 'TEST Bedroom',
      room_type: null,
      cover: null,
      cover_kind: 'empty',
      cover_swatches: [],
      thumbs: [],
      item_count: 0,
      tag: null,
      last_edited_at: '2026-11-21T06:00:00.000Z',
    };
    serve({
      [`/catalogue/items/${P1}`]: () => Promise.resolve(item()),
      '/boards?limit=50': () => Promise.resolve({ data: [boardCard], next_cursor: null }),
      [`/boards/saved-in?product_id=${P1}`]: () => Promise.resolve({ board_ids: [] }),
      '/boards/suggestion': () => Promise.resolve({ board_id: BOARD, reason: 'last_used' }),
      '/boards/limits': () =>
        Promise.resolve({
          boards: { used: 1, limit: 50 },
          items_per_board: 200,
          notes_per_board: 50,
          note_length: 500,
        }),
      [`POST /boards/${BOARD}/items`]: () =>
        Promise.resolve({
          item: {
            id: '00000000-0000-4000-8000-000000019022',
            board_id: BOARD,
            kind: 'product',
            state: 'ok',
            sort_order: 0,
            idea: null,
            note_text: null,
            swatch: null,
            snapshot: {
              title: 'TEST Walnut panel bed',
              professional_name: 'TEST Acme Living',
              placeholder_hash: null,
              w: null,
              h: null,
            },
            created_at: '2026-11-21T06:00:00.000Z',
            is_sample: false,
          },
          suggested: false,
          already_present: false,
        }),
    });
    show(<ProductScreen id={P1} />);
    await flush();
    await press(screen.getByTestId('product-save'));
    await flush(20);
    const post = mockRequest.mock.calls.find(
      ([p, o]) => o?.method === 'POST' && p === `/boards/${BOARD}/items`,
    );
    expect(post?.[1]?.body).toEqual({ kind: 'product', product_id: P1 });
  });
});

describe('EC-P-06 an enquiry thread', () => {
  it('shows who wrote each message and sends a reply', async () => {
    const thread: SupplierEnquiryThread = {
      enquiry: {
        id: ENQ,
        status: 'answered',
        product_id: P1,
        product_name: 'TEST Walnut panel bed',
        other_party: 'TEST FIXTURE supplier',
        last_message_at: '2026-11-21T07:00:00.000Z',
        unread: true,
        created_at: '2026-11-21T06:00:00.000Z',
      },
      messages: [
        {
          id: '00000000-0000-4000-8000-000000019032',
          from: 'member',
          body: 'Does it come in teak? TEST',
          created_at: '2026-11-21T06:00:00.000Z',
        },
        {
          id: '00000000-0000-4000-8000-000000019033',
          from: 'supplier',
          body: 'Yes, made to order. TEST',
          created_at: '2026-11-21T07:00:00.000Z',
        },
      ],
      can_reply: true,
    };
    serve({
      [`/me/supplier-enquiries/${ENQ}`]: () => Promise.resolve(thread),
      [`POST /me/supplier-enquiries/${ENQ}/replies`]: () => Promise.resolve(thread),
    });
    show(<EnquiryThreadScreen id={ENQ} />);
    await flush();
    expect(screen.getByLabelText('TEST FIXTURE supplier: Yes, made to order. TEST')).toBeTruthy();
    expect(screen.getByLabelText('You: Does it come in teak? TEST')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('enquiry-reply'), 'Thank you. TEST');
    await press(screen.getByTestId('enquiry-send'));
    const post = mockRequest.mock.calls.find(([, o]) => o?.method === 'POST');
    expect(post?.[1]?.body).toMatchObject({ body: 'Thank you. TEST' });
  });
});

describe('EC-C-01 the plan estimate tab', () => {
  it('with rate data not approved: quantities and the rupee line, no rupee figure', async () => {
    serve({});
    show(<PlanEstimate plan={homePlan()} rates={{ state: 'off' }} />);
    await flush();
    expect(screen.getByText('What it takes to build your home')).toBeTruthy();
    expect(screen.getByText('Rupee estimates arrive once rate data is approved')).toBeTruthy();
    expect(screen.getAllByText(/Rule-calculated quantity/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/₹/)).toBeNull();
    expect(screen.queryByTestId('estimate-band')).toBeNull();
  });

  it('a 404 from the rate list keeps the rupee line (the display is off at the server)', async () => {
    serve({
      '/rate-cards?city=gurugram': () => Promise.reject(new ApiError('NOT_FOUND', 404, 'r')),
    });
    show(<PlanEstimate plan={homePlan()} />);
    await flush();
    expect(screen.getByText('Rupee estimates arrive once rate data is approved')).toBeTruthy();
  });

  it('with a published card: ranges with their source, and no total', async () => {
    const rateCard: RateCard = {
      id: '00000000-0000-4000-8000-000000019051',
      title: 'TEST FIXTURE schedule',
      source_kind: 'public_works_schedule',
      source_name: 'TEST FIXTURE works department',
      source_url: 'https://example.test/schedule',
      edition: '2026',
      city_slug: 'gurugram',
      city_name: 'Gurugram',
      effective_date: '2026-04-01',
      review_by: '2027-03-31',
      band_method: 'TEST FIXTURE: low and high from the schedule.',
      published_at: '2026-11-01T00:00:00.000Z',
      items: [
        {
          item_code: 'FL-1',
          category: 'flooring',
          description: 'TEST flooring',
          unit: 'sq_m',
          budget_band: null,
          low_paise: 100_000,
          high_paise: 200_000,
          notes: '',
        },
      ],
    };
    serve({});
    show(
      <PlanEstimate
        plan={homePlan()}
        rates={{ state: 'ready', card: rateCard, today: '2026-11-21' }}
      />,
    );
    await flush();
    expect(screen.getAllByTestId('estimate-band').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('estimate-no-rate').length).toBeGreaterThan(0);
    expect(screen.queryByText(/total/i)).toBeNull();
  });
});

describe('EC-J-06 a home project on the phone', () => {
  const people: HomeProjectPeople = {
    project_id: HP,
    people: [
      {
        role: 'owner',
        status: 'owner',
        first_name: 'Priya',
        phone_last4: null,
        is_me: true,
        plans: [],
      },
      {
        role: 'viewer',
        status: 'invited',
        first_name: null,
        phone_last4: '4321',
        is_me: false,
        plans: [{ plan_id: '00000000-0000-4000-8000-000000019043', title: 'TEST Ground floor' }],
      },
    ],
  };
  const steps = (done: boolean): HomeProjectSteps => ({
    project_id: HP,
    items: [
      {
        id: STEP,
        title: 'TEST Ask for quotes',
        who: 'Contractor',
        due_on: null,
        done,
        done_at: done ? '2026-11-21T06:00:00.000Z' : null,
        done_by_first_name: done ? 'Priya' : null,
        created_at: '2026-11-20T06:00:00.000Z',
      },
    ],
    max: 100,
  });

  it('MVP-T18: shows the requirement list in words; the owner confirms a wish and takes it back', async () => {
    let confirmed = false;
    const wish = (on: boolean) => ({
      key: 'wish:reading',
      label: 'A sunny reading corner',
      status: on ? 'met' : 'open',
      reason: on ? 'Confirmed by Asha' : 'The plan cannot show this; a person confirms it',
      evidence: on
        ? { kind: 'person_confirmed', version: 3, by: 'Asha', at: '2026-12-09T06:00:00.000Z' }
        : null,
      assumed: false,
      confirmable: true,
      options: [],
    });
    const list = () => ({
      plan_id: '00000000-0000-4000-8000-0000000000aa',
      version: 3,
      rows: [
        {
          key: 'bedrooms',
          label: '3 bedrooms',
          status: 'met',
          reason: 'The plan has 3 bedrooms',
          evidence: { kind: 'check', check: 'bedrooms', version: 3, observed: 3 },
          assumed: false,
          confirmable: false,
          options: [],
        },
        wish(confirmed),
      ],
    });
    serve({
      [`/home-projects/${HP}/people`]: () => Promise.resolve(people),
      [`/home-projects/${HP}/steps`]: () => Promise.resolve(steps(false)),
      [`/home-projects/${HP}/requirements`]: () => Promise.resolve(list()),
      [`POST /home-projects/${HP}/requirements/confirmations`]: () => {
        confirmed = true;
        return Promise.resolve(wish(true));
      },
      [`DELETE /home-projects/${HP}/requirements/confirmations/wish%3Areading`]: () => {
        confirmed = false;
        return Promise.resolve(undefined);
      },
    });
    show(<HomeProjectScreen id={HP} name="TEST Home" />);
    await flush();
    expect(screen.getByText('What the plan delivers')).toBeTruthy();
    expect(screen.getByText('Met: 3 bedrooms. The plan has 3 bedrooms.')).toBeTruthy();
    expect(screen.getByText(/^Open: A sunny reading corner\./)).toBeTruthy();
    await press(screen.getByRole('button', { name: 'It is in the plan' }));
    const post = mockRequest.mock.calls.find(
      ([p, o]) => o?.method === 'POST' && p.endsWith('/requirements/confirmations'),
    );
    expect(post?.[1]?.body).toEqual({ key: 'wish:reading', version: 3 });
    await flush();
    expect(screen.getByText(/^Met: A sunny reading corner\./)).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Take back' }));
    expect(mockRequest.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(true);
    await flush();
    expect(screen.getByText(/^Open: A sunny reading corner\./)).toBeTruthy();
  });

  it('lists the people and lets the owner tick a step', async () => {
    serve({
      [`/home-projects/${HP}/people`]: () => Promise.resolve(people),
      [`/home-projects/${HP}/steps`]: () => Promise.resolve(steps(false)),
      [`PATCH /home-projects/${HP}/steps/${STEP}`]: () => Promise.resolve(steps(true)),
    });
    show(<HomeProjectScreen id={HP} name="TEST Home" />);
    await flush();
    expect(screen.getByText('You. Owner')).toBeTruthy();
    expect(screen.getByText('Number ending 4321. Can view. Invited, not joined yet')).toBeTruthy();
    await press(screen.getByRole('checkbox', { name: 'TEST Ask for quotes' }));
    const patch = mockRequest.mock.calls.find(([, o]) => o?.method === 'PATCH');
    expect(patch?.[1]?.body).toEqual({ done: true });
    expect(screen.getByText(/Done by Priya on/)).toBeTruthy();
  });

  it('W0.03: the professional reads the brief read-only, sees the jobs and can tick a step', async () => {
    serve({
      [`/home-projects/${HP}/people`]: () =>
        Promise.resolve({
          ...people,
          people: [
            { ...people.people[0]!, is_me: false },
            {
              role: 'professional',
              status: 'active',
              first_name: 'Ankit',
              phone_last4: null,
              is_me: true,
              plans: [],
            },
          ],
        }),
      [`/home-projects/${HP}/steps`]: () => Promise.resolve(steps(false)),
      [`/home-projects/${HP}`]: () =>
        Promise.resolve({
          id: HP,
          name: 'TEST Home',
          archived: false,
          plan_count: 1,
          updated_at: '2026-11-20T06:00:00.000Z',
          cover: null,
          brief: {
            home: 'apartment',
            plot_width_mm: 9000,
            plot_depth_mm: 12000,
            facing: null,
            bedrooms: 2,
            bathrooms: 1,
            kitchen: 'closed',
            extras: [],
            priorities: [],
            vastu: false,
          },
          requirements: null,
          design: null,
          plans: [],
        }),
      [`/home-projects/${HP}/jobs`]: () =>
        Promise.resolve({
          data: [
            {
              id: '00000000-0000-4000-8000-000000019099',
              title: 'TEST Kitchen',
              status: 'active',
              professional_name: 'Sharma Interiors',
              accepted_estimate_version: 2,
              updated_at: '2026-11-20T06:00:00.000Z',
            },
          ],
        }),
      [`PATCH /home-projects/${HP}/steps/${STEP}`]: () => Promise.resolve(steps(true)),
    });
    show(<HomeProjectScreen id={HP} />);
    await flush();
    expect(screen.getByText('Apartment · 2 bedrooms · 1 bathroom · closed kitchen')).toBeTruthy();
    expect(screen.getByText(/Read only: the owner keeps the brief up to date/)).toBeTruthy();
    expect(screen.getByText('TEST Kitchen')).toBeTruthy();
    expect(
      screen.getByText('Sharma Interiors. In progress. Estimate version 2 accepted'),
    ).toBeTruthy();
    expect(screen.getByText('You. Professional')).toBeTruthy();
    expect(screen.getByTestId('step-add')).toBeTruthy();
    await press(screen.getByRole('checkbox', { name: 'TEST Ask for quotes' }));
    expect(mockRequest.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(true);
  });

  it('W0.04: lists the approvals history in words, newest first', async () => {
    serve({
      [`/home-projects/${HP}/people`]: () => Promise.resolve(people),
      [`/home-projects/${HP}/steps`]: () => Promise.resolve(steps(false)),
      [`/home-projects/${HP}/approvals`]: () =>
        Promise.resolve({
          data: [
            {
              id: '00000000-0000-4000-8000-000000019201',
              home_project_id: HP,
              subject_kind: 'redesign',
              subject_id: '00000000-0000-4000-8000-000000019202',
              subject_version: 2,
              scope: 'design',
              decision: 'withdrawn',
              approver_name: 'Priya Kapoor',
              approver_role: 'homeowner',
              wording_version: 'redesign-approve-v1',
              content_hash: 'a'.repeat(64),
              supersedes_id: '00000000-0000-4000-8000-000000019203',
              backfilled: false,
              decided_at: '2026-11-21T06:00:00.000Z',
            },
            {
              id: '00000000-0000-4000-8000-000000019203',
              home_project_id: HP,
              subject_kind: 'execution',
              subject_id: '00000000-0000-4000-8000-000000019204',
              subject_version: 3,
              scope: 'execution',
              decision: 'approved',
              approver_name: 'Ankit Sharma',
              approver_role: 'professional',
              wording_version: 'draft-counsel-2026-11-16',
              content_hash: 'b'.repeat(64),
              supersedes_id: null,
              backfilled: false,
              decided_at: '2026-11-20T06:00:00.000Z',
            },
          ],
        }),
    });
    show(<HomeProjectScreen id={HP} />);
    await flush();
    expect(screen.getByText('Room design, version 2. Withdrawn')).toBeTruthy();
    expect(screen.getByText('Plan ready to build, version 3. Approved')).toBeTruthy();
    expect(screen.getByText(/^Ankit Sharma, Professional\./)).toBeTruthy();
  });

  it('W0.03: no jobs yet shows the empty line', async () => {
    serve({
      [`/home-projects/${HP}/people`]: () => Promise.resolve(people),
      [`/home-projects/${HP}/steps`]: () => Promise.resolve(steps(false)),
      [`/home-projects/${HP}/jobs`]: () => Promise.resolve({ data: [] }),
    });
    show(<HomeProjectScreen id={HP} />);
    await flush();
    expect(screen.getByText(/No jobs yet/)).toBeTruthy();
  });

  it('someone who is not the owner sees the checklist but cannot change it', async () => {
    serve({
      [`/home-projects/${HP}/people`]: () =>
        Promise.resolve({
          ...people,
          people: people.people.map((p) => ({ ...p, is_me: p.role !== 'owner' })),
        }),
      [`/home-projects/${HP}/steps`]: () => Promise.resolve(steps(false)),
    });
    show(<HomeProjectScreen id={HP} />);
    await flush();
    const box = screen.getByRole('checkbox', { name: 'TEST Ask for quotes' });
    expect(box.props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.queryByTestId('step-add')).toBeNull();
  });
});
