import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type {
  ImageStage,
  PortfolioImage,
  PortfolioProjectDetail,
  ProfessionalSelf,
} from '@tatva/contracts';
import { portfolioProjectLink } from '@tatva/core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import { AccessibilityInfo, Image } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ProjectEditor, {
  firstStep,
  formChanges,
  formFrom,
  moveOrder,
  photoStepReason,
} from '@/app/pro/portfolio/[projectId]';
import { ToastProvider } from '@/components/Overlays';
import { canNudge, cropFor, nudgeCrop } from '@/components/pro/CropSheet';
import type * as ApiModule from '@/lib/api';
import { resetProjectsCache } from '@/lib/portfolio';
import { resetUploadSession } from '@/lib/portfolio-uploads';

// Tests live outside src/app so expo-router never treats them as routes.
jest.mock('@/lib/upload', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@/lib/upload');
  return { ...actual, uploadFile: jest.fn(), pickImages: jest.fn(), pickImage: jest.fn() };
});
jest.mock('expo-image-manipulator', () => ({ SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: {} }));
jest.mock('expo-file-system', () => ({ UploadType: { MULTIPART: 1 }, File: class {} }));
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
jest.mock('expo-image-picker', () => ({
  getCameraPermissionsAsync: jest.fn(() => Promise.resolve({ granted: false })),
}));

type RequestOpts = {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
  screenId?: string;
};
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, []>();
let mockParams: Record<string, string> = {};
let mockBeforeRemove: ((e: unknown) => void) | null = null;
const mockDispatch = jest.fn();
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => {
      mockPush(...a);
    },
    replace: (...a: unknown[]) => {
      mockReplace(...a);
    },
    back: () => {
      mockBack();
    },
    canGoBack: () => true,
  },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
  useNavigation: () => ({
    addListener: (_name: string, cb: (e: unknown) => void) => {
      mockBeforeRemove = cb;
      return () => {
        mockBeforeRemove = null;
      };
    },
    dispatch: mockDispatch,
  }),
}));

const mockForget = jest.fn(() => Promise.resolve());
jest.mock('@/lib/auth', () => ({
  useAuth: () => ({
    state: {
      kind: 'signed_in',
      me: { active_role: 'professional', roles: ['homeowner', 'professional'], deletion: null },
    },
    setMe: jest.fn(),
    forget: mockForget,
  }),
}));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
const upload = () =>
  jest.requireMock<{ uploadFile: jest.Mock; pickImages: jest.Mock; pickImage: jest.Mock }>(
    '@/lib/upload',
  );
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
const goOffline = () =>
  act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
const goOnline = () =>
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const PROJECT = uuid(0xa1);
const T0 = '2026-10-01T00:00:00.000Z';
const TITLE = 'Modular kitchen, Sector 56';
const DESC =
  'Handleless modular kitchen for a 3 BHK apartment, with a breakfast counter and tall storage.';
const tag = (n: number, name: string) => ({ id: uuid(n), name });
const DESIGNER = {
  id: uuid(1),
  slug: 'designer',
  name: 'Interior Designer',
  description: null,
  sort_order: 1,
  requires_registration: null,
  version: 1,
};
const svc = (n: number, name: string, category = DESIGNER.id) => ({
  id: uuid(0x50 + n),
  category_id: category,
  slug: `s${n}`,
  name,
  sort_order: n,
});
const SERVICES = [svc(1, 'Modular kitchens'), svc(2, 'Full-home interiors'), svc(3, 'Wardrobes')];
const loc = (n: number, name: string) => ({
  id: uuid(0x70 + n),
  slug: `l${n}`,
  name,
  zone: null,
  sort_order: n,
});
const LOCALITIES = [
  loc(1, 'Sector 5'),
  loc(2, 'Sector 54'),
  loc(3, 'Sector 56'),
  loc(4, 'Sector 57'),
];

function image(n: number, stage: ImageStage = 'ready', over: Partial<PortfolioImage> = {}) {
  const img: PortfolioImage = {
    id: uuid(0x1000 + n),
    file_id: uuid(0x2000 + n),
    caption: null,
    crop: null,
    pair: null,
    sort_order: n,
    file_state: {
      scan_status: stage === 'checking' ? 'pending' : stage === 'blocked' ? 'blocked' : 'clean',
      moderation_status:
        stage === 'ready'
          ? 'approved'
          : stage === 'held'
            ? 'flagged'
            : stage === 'removed'
              ? 'removed'
              : 'pending',
      ready: stage === 'ready',
      stage,
    },
    hidden: false,
    is_cover: n === 1 && stage === 'ready',
    thumb_url: stage === 'checking' || stage === 'removed' ? null : `https://store.test/thumb-${n}`,
    display_url:
      stage === 'checking' || stage === 'removed' ? null : `https://store.test/display-${n}`,
    ...over,
  };
  return img;
}
const five = () => [1, 2, 3, 4, 5].map((n) => image(n));

function detail(over: Partial<PortfolioProjectDetail> = {}): PortfolioProjectDetail {
  return {
    id: PROJECT,
    title: TITLE,
    description: null,
    category: tag(1, 'Interior Designer'),
    category_held: true,
    services: [],
    room_type: null,
    locality: null,
    year: null,
    ai_edited: false,
    rights_confirmed: false,
    status: 'draft',
    moderation_hidden: false,
    public: false,
    public_reason: 'draft',
    cover_image_id: null,
    images: [],
    publishable: false,
    unmet_reasons: ['NO_IMAGE'],
    first_published_at: null,
    published_at: null,
    created_at: T0,
    updated_at: T0,
    ...over,
  };
}
const full = (over: Partial<PortfolioProjectDetail> = {}) =>
  detail({
    description: DESC,
    services: [tag(0x51, 'Modular kitchens')],
    room_type: 'kitchen',
    locality: tag(0x73, 'Sector 56'),
    year: 2026,
    rights_confirmed: true,
    images: five(),
    cover_image_id: uuid(0x1001),
    ...over,
  });

const PRO = {
  id: uuid(900),
  display_name: 'Arjun Khanna',
  business_name: 'Arjun Khanna Interiors',
  cover_image_url: null,
  categories: [DESIGNER],
  services: SERVICES,
  verification_status: 'verified',
  publishing_suspended_at: null,
  own_projects: [],
} as unknown as ProfessionalSelf;

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: ReactElement = <ProjectEditor />) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );

type Route = (opts?: RequestOpts) => Promise<unknown>;
function serve(routes: Record<string, Route>, pro: ProfessionalSelf = PRO) {
  const all: Record<string, Route> = {
    '/professionals/me': ok(pro),
    '/locations': ok({ data: LOCALITIES }),
    ...routes,
  };
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = all[key] ?? all[path];
    return hit ? hit(opts) : Promise.reject(new Error(`unexpected ${key}`));
  });
}
const ok = (v: unknown) => () => Promise.resolve(v);
const fail =
  (code: string, status: number, details: Record<string, unknown> = {}) =>
  () =>
    Promise.reject(new ApiError(code as never, status, 'r', details));
const calls = (key: string) =>
  mockRequest.mock.calls.filter(([p, o]) => `${o?.method ?? 'GET'} ${p}` === key);
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
};
const pressText = async (text: string) => {
  await act(async () => {
    fireEvent.press(screen.getByText(text));
    await Promise.resolve();
  });
};
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
const BASE = '/professionals/me/portfolio-projects';
const P = `${BASE}/${PROJECT}`;
const disabled = (el: ReturnType<typeof screen.getByRole>) =>
  !!(el.props as { accessibilityState?: { disabled?: boolean } }).accessibilityState?.disabled;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tab = (name: string) => screen.getByRole('tab', { name });
const picked = (n: number) => ({
  uri: `file:///photo-${n}.jpg`,
  width: 4000,
  height: 3000,
  mimeType: 'image/jpeg',
  fileSize: 2_000_000,
});
const open = async (p: PortfolioProjectDetail, routes: Record<string, Route> = {}, pro = PRO) => {
  serve({ [P]: ok(p), ...routes }, pro);
  show();
  await screen.findAllByText(p.title);
  await settle();
};

beforeEach(() => {
  jest
    .spyOn(Image, 'getSize')
    .mockImplementation((_uri: string, ok?: (w: number, h: number) => void) => {
      ok?.(4000, 3000);
    });
  resetUploadSession();
  resetProjectsCache();
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockDispatch.mockReset();
  mockForget.mockClear();
  mockParams = { projectId: PROJECT };
  upload().uploadFile.mockReset();
  upload().pickImages.mockReset();
  upload().pickImage.mockReset();
  goOnline();
});

/* -------------------------------------------------------------------------------------------- */
/* Rules                                                                                          */
/* -------------------------------------------------------------------------------------------- */

describe('P-14 rules', () => {
  it('first step: ?step= wins, a draft opens on Photos, anything else on Details', () => {
    expect(firstStep({ status: 'draft' })).toBe(1);
    expect(firstStep({ status: 'published' })).toBe(3);
    expect(firstStep({ status: 'hidden' })).toBe(3);
    expect(firstStep({ status: 'held_for_review' })).toBe(3);
    expect(firstStep({ status: 'draft' }, '4')).toBe(4);
    expect(firstStep({ status: 'published' }, 'x')).toBe(3);
  });

  it('the Photos reason: one photo checking, waiting or ready lets Next on', () => {
    expect(photoStepReason([], 0)).toBe('Add 1 photo to continue');
    expect(photoStepReason([], 2)).toBe('1 more photo is still uploading');
    expect(photoStepReason([image(1, 'held')], 0)).toBe(
      'Add at least one photo that has finished checking.',
    );
    for (const s of ['checking', 'waiting_for_review', 'ready'] as const)
      expect(photoStepReason([image(1, s)], 0)).toBeNull();
  });

  it('moving by one place, never past the ends', () => {
    expect(moveOrder(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveOrder(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(moveOrder(['a', 'b'], 'a', -1)).toBeNull();
    expect(moveOrder(['a', 'b'], 'b', 1)).toBeNull();
  });

  it('form changes: only changed, valid fields are sent; invalid ones stay as errors', () => {
    const base = formFrom(full());
    expect(formChanges(base, base)).toEqual({ body: {}, errors: {}, count: 0 });
    const r = formChanges(
      { ...base, title: 'Mk', year: null, description: '', rights: false },
      base,
    );
    expect(r.body).toEqual({ year: null, description: null, rights_confirmed: false });
    expect(r.errors).toEqual({ title: 'Give the project a name of 3 to 80 characters.' });
    expect(r.count).toBe(4);
    const long = formChanges({ ...base, description: 'x'.repeat(601) }, base);
    expect(long.body).toEqual({});
    expect(long.errors.description).toBe('Use 600 characters or fewer.');
    const gone = formFrom(full({ category_held: false }));
    expect(gone.category_id).toBeNull();
    expect(formChanges(gone, gone).errors.category_id).toBe(
      'Choose a category. The earlier one is no longer on your profile.',
    );
  });

  it('crop: the largest rectangle of the shape, centred, nudged within the photo', () => {
    const c = cropFor('1:1', 4 / 3);
    expect(c).toEqual({ x: 0.125, y: 0, w: 0.75, h: 1, aspect: '1:1' });
    expect(cropFor('4:3', 4 / 3)).toEqual({ x: 0, y: 0, w: 1, h: 1, aspect: '4:3' });
    expect(cropFor('4:3', 1)).toEqual({ x: 0, y: 0.125, w: 1, h: 0.75, aspect: '4:3' });
    expect(nudgeCrop(c, 'left').x).toBe(0.075);
    expect(nudgeCrop(nudgeCrop(nudgeCrop(c, 'left'), 'left'), 'left').x).toBe(0);
    expect(nudgeCrop(c, 'up')).toEqual(c);
    expect(canNudge(c, 'up')).toBe(false);
    expect(canNudge(c, 'right')).toBe(true);
    const r = nudgeCrop(nudgeCrop(nudgeCrop(c, 'right'), 'right'), 'right');
    expect(r.x + r.w).toBeLessThanOrEqual(1);
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Header, loading, not available, removed                                                        */
/* -------------------------------------------------------------------------------------------- */

describe('P-14 frame', () => {
  it('loading an existing project: real tabs, the skeleton grid, Next and Save draft off', () => {
    serve({ [P]: () => new Promise(() => undefined) });
    show();
    expect(screen.getByLabelText('Step 1 of 4: Photos')).toBeTruthy();
    for (const t of ['Photos', 'Arrange', 'Details', 'Preview']) expect(tab(t)).toBeTruthy();
    expect(screen.getByLabelText('Loading the project')).toBeTruthy();
    expect(screen.getByLabelText('Loading photos')).toBeTruthy();
    expect(disabled(button('Next'))).toBe(true);
    expect(disabled(button('Save draft'))).toBe(true);
  });

  it('not available: the 404 frame and Back to portfolio', async () => {
    serve({ [P]: fail('NOT_FOUND', 404) });
    show();
    expect(await screen.findByText("This project isn't available")).toBeTruthy();
    expect(screen.getByText('It may have been deleted.')).toBeTruthy();
    await press('Back to portfolio');
    expect(mockReplace).toHaveBeenCalledWith('/portfolio');
  });

  it('could not load: the error state and Try again reads again', async () => {
    let n = 0;
    serve({
      [P]: () =>
        n++ === 0 ? Promise.reject(new NetworkError('r', false)) : Promise.resolve(detail()),
    });
    show();
    expect(await screen.findByText("We couldn't load this project")).toBeTruthy();
    await press('Try again');
    expect(await screen.findByText(TITLE)).toBeTruthy();
  });

  it('removed by Tatva: read only, the banner without the reason, Contact support, Delete', async () => {
    await open(
      full({ status: 'hidden', moderation_hidden: true, title: 'Villa lobby, Nirvana Country' }),
    );
    expect(screen.getByText('Removed')).toBeTruthy();
    expect(screen.getByText('Removed by Tatva.')).toBeTruthy();
    expect(screen.queryByText(/Reason:/)).toBeNull();
    expect(screen.getByText("Tatva hid this project. It can't be published again.")).toBeTruthy();
    expect(button('Contact support')).toBeTruthy();
    expect(screen.getByText('5 photos')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('button', { name: /More options for photo/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /More actions for/ })).toBeNull();
    expect(screen.getByDisplayValue('Villa lobby, Nirvana Country').props.editable).toBe(false);
    expect(screen.getByDisplayValue('Sector 56').props.editable).toBe(false);
    serve({ [P]: ok(detail()), [`DELETE ${P}`]: ok(undefined) });
    await press('Delete project');
    expect(screen.getByText("Delete 'Villa lobby, Nirvana Country'?")).toBeTruthy();
  });

  it('the NTF-14 and NTF-33 deep link resolves to this route and opens the project', async () => {
    const link = portfolioProjectLink(PROJECT);
    expect(link).toBe(`/pro/portfolio/${PROJECT}`);
    const file = join(__dirname, '..', 'app', 'pro', 'portfolio', '[projectId].tsx');
    expect(existsSync(file)).toBe(true);
    mockParams = { projectId: link.split('/').pop()! };
    await open(full({ status: 'published', public: true, public_reason: null }));
    expect(calls(`GET ${P}`).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByLabelText('Step 3 of 4: Details')).toBeTruthy();
  });

  it('no project id: the not available frame', async () => {
    mockParams = {};
    serve({});
    show();
    expect(await screen.findByText("This project isn't available")).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Step 1 Photos                                                                                  */
/* -------------------------------------------------------------------------------------------- */

describe('P-14 step 1 Photos', () => {
  it('new project: the Draft pill, step text, tabs, intro, 0 of 20 and the reason', async () => {
    await open(detail({ title: 'Guest bathroom, Sector 57' }));
    expect(screen.getByText('Draft')).toBeTruthy();
    expect(screen.getByLabelText('Step 1 of 4: Photos')).toBeTruthy();
    expect(screen.getByText('0 of 20')).toBeTruthy();
    expect(
      screen.getByText(
        'Add photos from this project. Start with your best one; it becomes the cover.',
      ),
    ).toBeTruthy();
    expect(button('Add photos')).toBeTruthy();
    expect(screen.getByText('Add 1 photo to continue')).toBeTruthy();
    expect(disabled(button('Next'))).toBe(true);
    expect(button('Save draft')).toBeTruthy();
    expect(button('More actions for Guest bathroom, Sector 57')).toBeTruthy();
    expect(screen.getByText('Location data is removed from every photo.')).toBeTruthy();
    expect(screen.queryByText('Publish')).toBeNull();
  });

  it('default: five photos, the cover tag, Next on, Next goes to Arrange', async () => {
    await open(full());
    expect(screen.getByText('5 of 20')).toBeTruthy();
    expect(screen.getByText('Cover')).toBeTruthy();
    expect(disabled(button('Next'))).toBe(false);
    await press('Next');
    expect(screen.getByLabelText('Step 2 of 4: Arrange')).toBeTruthy();
    expect(calls(`PATCH ${P}`)).toHaveLength(0);
  });

  it('every tab opens its step directly', async () => {
    await open(full());
    act(() => void fireEvent.press(tab('Preview')));
    expect(screen.getByLabelText('Step 4 of 4: Preview')).toBeTruthy();
    act(() => void fireEvent.press(tab('Details')));
    expect(screen.getByLabelText('Step 3 of 4: Details')).toBeTruthy();
  });

  it('source sheet: the two rows, the free places, the note; uploading, queued and checking tiles', async () => {
    upload().uploadFile.mockImplementation(() => new Promise(() => undefined));
    upload().pickImages.mockResolvedValue({
      picked: [picked(1), picked(2), picked(3), picked(4)],
      dropped: 0,
    });
    await open(full({ images: [image(1), image(2, 'waiting_for_review')] }));
    await press('Add photos');
    expect(screen.getByText('Choose from photos')).toBeTruthy();
    expect(screen.getByText('Pick up to 18')).toBeTruthy();
    expect(screen.getByText('Take a photo')).toBeTruthy();
    expect(
      screen.getByText(
        'You can choose several photos at once. Location data is removed from every photo.',
      ),
    ).toBeTruthy();
    await pressText('Choose from photos');
    await settle();
    expect(upload().pickImages).toHaveBeenCalledWith(18);
    expect(await screen.findByText('Queued')).toBeTruthy();
    expect(screen.getAllByText('Checking photo').length).toBeGreaterThanOrEqual(1);
    // The count moves only for attached photos.
    expect(screen.getByText('2 of 20')).toBeTruthy();
    expect(disabled(button('Next'))).toBe(false);
  });

  it('waiting for staff review: the Checking tile and the grid line', async () => {
    await open(
      full({
        status: 'published',
        public: true,
        images: [image(1), image(2, 'waiting_for_review')],
      }),
    );
    act(() => void fireEvent.press(tab('Photos')));
    expect(screen.getByText('Published')).toBeTruthy();
    expect(screen.getByText('Checking photo')).toBeTruthy();
    expect(
      screen.getByText('New photos appear on your profile after they are checked.'),
    ).toBeTruthy();
  });

  it('upload failed keeps its place with Try again and Remove; too large has Remove only', async () => {
    upload().uploadFile.mockRejectedValue(new NetworkError('r', false));
    upload().pickImages.mockResolvedValue({
      picked: [picked(1), { ...picked(2), fileSize: 20_000_000 }],
      dropped: 0,
    });
    await open(full());
    await press('Add photos');
    await pressText('Choose from photos');
    expect(await screen.findByText('Upload failed')).toBeTruthy();
    expect(button('Try again, photo 6')).toBeTruthy();
    expect(button('Remove photo 6')).toBeTruthy();
    expect(screen.getByText('This file is larger than 15 MB.')).toBeTruthy();
    expect(button('Remove photo 7')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again, photo 7' })).toBeNull();
    expect(screen.getByText("One photo didn't upload")).toBeTruthy();
    expect(button('Try all again')).toBeTruthy();
  });

  it('connection lost: Upload stopped, Add off with its reason, Save draft off; after reconnect Try all again', async () => {
    upload().uploadFile.mockImplementation(() => new Promise(() => undefined));
    upload().pickImages.mockResolvedValue({ picked: [picked(1), picked(2)], dropped: 0 });
    await open(full({ images: [image(1), image(2)] }));
    await press('Add photos');
    await pressText('Choose from photos');
    await settle();
    goOffline();
    expect((await screen.findAllByText('Upload stopped')).length).toBe(2);
    expect(screen.getByText('Connect to the internet to upload.')).toBeTruthy();
    expect(disabled(button('Add photos'))).toBe(true);
    expect(disabled(button('Save draft'))).toBe(true);
    // Next still moves between steps; nothing is sent.
    await press('Next');
    expect(screen.getByLabelText('Step 2 of 4: Arrange')).toBeTruthy();
    act(() => void fireEvent.press(tab('Photos')));
    goOnline();
    expect(await screen.findByText("2 photos didn't upload")).toBeTruthy();
    expect(
      screen.getByText('The connection dropped partway through. Your other photos are saved.'),
    ).toBeTruthy();
    await press('Try all again');
    await waitFor(() => expect(screen.queryByText('Upload stopped')).toBeNull());
  });

  it('20 of 20: Add is off with the P-14 limit line', async () => {
    await open(full({ images: Array.from({ length: 20 }, (_, i) => image(i + 1)) }));
    expect(screen.getByText('20 of 20')).toBeTruthy();
    expect(
      screen.getByText('A project can have up to 20 photos. Remove one to add another.'),
    ).toBeTruthy();
    expect(disabled(button('Add photos'))).toBe(true);
  });

  it('rate limit: the banner with the server minutes, Add off, photos still usable', async () => {
    upload().uploadFile.mockRejectedValue(
      new ApiError('RATE_LIMITED', 429, 'r', { retry_after_s: 1440 }),
    );
    upload().pickImages.mockResolvedValue({ picked: [picked(1)], dropped: 0 });
    await open(full({ title: 'Villa interiors, Golf Course Road' }));
    await press('Add photos');
    await pressText('Choose from photos');
    expect(await screen.findByText("You've uploaded many photos in the last hour.")).toBeTruthy();
    expect(screen.getByText('You can add more in 24 minutes.')).toBeTruthy();
    expect(disabled(button('Add photos'))).toBe(true);
    expect(disabled(button('Next'))).toBe(false);
  });

  it('the source sheet stays open under the picker and closes when it returns (D-P6-112)', async () => {
    let finish: (v: null) => void = () => {};
    upload().pickImages.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await open(full({ title: 'Villa interiors, Golf Course Road' }));
    await press('Add photos');
    await pressText('Choose from photos');
    expect(upload().pickImages).toHaveBeenCalled();
    const note =
      'You can choose several photos at once. Location data is removed from every photo.';
    expect(screen.getByText(note)).toBeTruthy();
    // Resolve inside an async act so the pick's continuation runs, and give the sheet's close
    // more than the default second: under load on CI it flaked (phase 2.8).
    await act(async () => {
      finish(null);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByText(note)).toBeNull(), { timeout: 5000 });
  });

  it('publishing paused on the account: Add off with the reason', async () => {
    await open(full({ images: [image(1), image(2), image(3)] }), {}, {
      ...PRO,
      publishing_suspended_at: T0,
    } satisfies Partial<ProfessionalSelf>);
    expect(
      await screen.findByText('Publishing is paused on your account. Contact support.'),
    ).toBeTruthy();
    expect(disabled(button('Add photos'))).toBe(true);
  });

  it('camera denied: the notice; the library path still works', async () => {
    upload().pickImage.mockResolvedValue('denied');
    await open(full({ images: [image(1), image(2)] }));
    await press('Add photos');
    await pressText('Take a photo');
    expect(await screen.findByText("Tatva can't use the camera.")).toBeTruthy();
    expect(
      screen.getByText('Allow camera access in Settings, or choose from your photos instead.'),
    ).toBeTruthy();
    expect(button('Open settings')).toBeTruthy();
    expect(button('Choose from photos')).toBeTruthy();
  });

  it('photo library unavailable: the fallback notice offers the camera', async () => {
    upload().pickImages.mockRejectedValue(new Error('restricted'));
    await open(full());
    await press('Add photos');
    await pressText('Choose from photos');
    expect(await screen.findByText("Tatva can't open your photos.")).toBeTruthy();
    expect(button('Take a photo')).toBeTruthy();
  });

  it('one photo held: dimmed tile, the caption, the project stays Published', async () => {
    await open(
      full({ status: 'published', public: true, images: [image(1), image(2), image(3, 'held')] }),
    );
    act(() => void fireEvent.press(tab('Photos')));
    expect(screen.getByText('Published')).toBeTruthy();
    expect(screen.getByText('Held for review')).toBeTruthy();
    expect(
      screen.getByText('Our team will check this photo. It stays off your profile until then.'),
    ).toBeTruthy();
    expect(button('Save changes')).toBeTruthy();
  });

  it('a photo removed by Tatva: the placeholder tile and Remove with the dialog', async () => {
    await open(
      full({ status: 'published', public: true, images: [image(1), image(2, 'removed')] }),
      {
        [`DELETE ${P}/images/${uuid(0x1002)}`]: ok(undefined),
      },
    );
    act(() => void fireEvent.press(tab('Photos')));
    expect(screen.getByText('Removed by Tatva')).toBeTruthy();
    await press('Remove photo 2');
    expect(screen.getByText('Remove this photo?')).toBeTruthy();
    expect(screen.getByText('It will be deleted from the project.')).toBeTruthy();
    await press('Remove');
    await waitFor(() => expect(screen.queryByText('Removed by Tatva')).toBeNull());
    expect(calls(`DELETE ${P}/images/${uuid(0x1002)}`)).toHaveLength(1);
  });

  it('leaving with transfers running asks first: Stay keeps the screen, Leave goes', async () => {
    upload().uploadFile.mockImplementation(() => new Promise(() => undefined));
    upload().pickImages.mockResolvedValue({ picked: [picked(1)], dropped: 0 });
    await open(full());
    await press('Add photos');
    await pressText('Choose from photos');
    await settle();
    const e = { preventDefault: jest.fn(), data: { action: { type: 'GO_BACK' } } };
    act(() => mockBeforeRemove?.(e));
    expect(e.preventDefault).toHaveBeenCalled();
    expect(screen.getByText('Uploads in progress will stop')).toBeTruthy();
    expect(screen.getByText('Photos that finished uploading are saved.')).toBeTruthy();
    await press('Stay');
    expect(mockDispatch).not.toHaveBeenCalled();
    act(() => mockBeforeRemove?.(e));
    await press('Leave');
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'GO_BACK' });
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Step 2 Arrange                                                                                 */
/* -------------------------------------------------------------------------------------------- */

describe('P-14 step 2 Arrange', () => {
  const openArrange = async (p = full(), routes: Record<string, Route> = {}) => {
    mockParams = { projectId: PROJECT, step: '2' };
    await open(p, routes);
  };

  it('default: heading, count, helper, the cover tag and a More options per photo', async () => {
    await openArrange();
    expect(screen.getByLabelText('Step 2 of 4: Arrange')).toBeTruthy();
    expect(screen.getByText('5 photos')).toBeTruthy();
    expect(
      screen.getByText(
        'Tap a photo to set the cover, add a caption, move it, crop it or remove it.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Cover')).toBeTruthy();
    for (const n of [1, 2, 3, 4, 5]) expect(button(`More options for photo ${n}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add photos' })).toBeNull();
  });

  it('a photo waiting for review can still be arranged', async () => {
    await openArrange(full({ images: [image(1), image(2, 'waiting_for_review')] }));
    expect(button('More options for photo 2')).toBeTruthy();
  });

  it('photo actions: the sheet rows; Move later reorders, announces and saves the order', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await openArrange(full(), { [`PATCH ${P}/images/order`]: ok(undefined) });
    await press('More options for photo 2');
    expect(screen.getByText('Photo 2 of 5')).toBeTruthy();
    for (const r of [
      'Set as cover',
      'Edit caption',
      'Move earlier',
      'Move later',
      'Crop',
      'Remove',
    ])
      expect(screen.getByText(r)).toBeTruthy();
    await pressText('Move later');
    await settle();
    const [, opts] = calls(`PATCH ${P}/images/order`)[0]!;
    expect(opts?.body).toEqual({
      image_ids: [1, 3, 2, 4, 5].map((n) => uuid(0x1000 + n)),
    });
    expect(announce).toHaveBeenCalledWith('Moved to position 3 of 5');
    announce.mockRestore();
  });

  it('first photo: no Move earlier, no Set as cover on the cover', async () => {
    await openArrange();
    await press('More options for photo 1');
    expect(screen.queryByText('Move earlier')).toBeNull();
    expect(screen.queryByText('Set as cover')).toBeNull();
    expect(screen.getByText('Move later')).toBeTruthy();
  });

  it('order not saved: the toast, and the grid reloads the saved order', async () => {
    await openArrange(full(), { [`PATCH ${P}/images/order`]: fail('ORDER_MISMATCH', 409) });
    const reads = calls(`GET ${P}`).length;
    await press('More options for photo 2');
    await pressText('Move earlier');
    expect(await screen.findByText("We couldn't save the new order. Try again.")).toBeTruthy();
    await waitFor(() => expect(calls(`GET ${P}`).length).toBe(reads + 1));
  });

  it('set as cover sends the cover', async () => {
    await openArrange(full(), { [`PATCH ${P}`]: ok(full({ cover_image_id: uuid(0x1003) })) });
    await press('More options for photo 3');
    await pressText('Set as cover');
    await settle();
    expect(calls(`PATCH ${P}`)[0]![1]?.body).toEqual({ cover_image_id: uuid(0x1003) });
  });

  it('caption: the sheet with its helper and counter; Save caption sends it', async () => {
    const cap = 'Breakfast counter in quartz with two pendant lights';
    await openArrange(full(), {
      [`PATCH ${P}/images/${uuid(0x1002)}`]: ok({ images: [image(2, 'ready', { caption: cap })] }),
    });
    await press('More options for photo 2');
    await pressText('Edit caption');
    expect(screen.getByText('Caption for photo 2')).toBeTruthy();
    expect(
      screen.getByText('Captions help people using screen readers and show under the photo.'),
    ).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText(/Describe this photo/), cap);
    expect(screen.getByText('51/300')).toBeTruthy();
    await press('Save caption');
    await settle();
    expect(calls(`PATCH ${P}/images/${uuid(0x1002)}`)[0]![1]?.body).toEqual({ caption: cap });
    // Without a caption the photo is named by the title; with one, by the caption.
    expect(screen.getByLabelText(cap)).toBeTruthy();
  });

  it('crop: two shapes, four nudges, the note; Save crop sends a 1:1 crop', async () => {
    await openArrange(full(), {
      [`PATCH ${P}/images/${uuid(0x1002)}`]: ok({ images: [image(2)] }),
    });
    await press('More options for photo 2');
    await pressText('Crop');
    expect(screen.getByText('Crop photo 2')).toBeTruthy();
    expect(screen.getByText('The original photo is always kept.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: '4:3' })).toBeTruthy();
    for (const n of ['Move crop left', 'Move crop up', 'Move crop down', 'Move crop right'])
      expect(button(n)).toBeTruthy();
    act(() => void fireEvent.press(screen.getByRole('radio', { name: '1:1' })));
    await press('Move crop left');
    await press('Save crop');
    await settle();
    expect(calls(`PATCH ${P}/images/${uuid(0x1002)}`)[0]![1]?.body).toEqual({
      crop: { x: 0.075, y: 0, w: 0.75, h: 1, aspect: '1:1' },
    });
  });

  it('no photos: Add photos first with Go to Photos, Next off with the reason', async () => {
    await openArrange(detail({ title: 'Guest bathroom, Sector 57' }));
    expect(screen.getByText('Add photos first.')).toBeTruthy();
    expect(screen.getByText('Add 1 photo to continue')).toBeTruthy();
    await press('Go to Photos');
    expect(screen.getByLabelText('Step 1 of 4: Photos')).toBeTruthy();
  });

  it('the last photo homeowners can see: two ways forward; Hide project removes it with the move', async () => {
    await openArrange(
      full({ status: 'published', public: true, images: [image(1), image(2, 'held')] }),
      { [`DELETE ${P}/images/${uuid(0x1001)}?then_status=hidden`]: ok(undefined) },
    );
    await press('More options for photo 1');
    await pressText('Remove');
    expect(screen.getByText('This is the last photo homeowners can see')).toBeTruthy();
    expect(screen.getByText('Hide the project or save it as a draft to remove it.')).toBeTruthy();
    expect(button('Save as draft')).toBeTruthy();
    expect(button('Cancel')).toBeTruthy();
    await press('Hide project');
    await settle();
    expect(calls(`DELETE ${P}/images/${uuid(0x1001)}?then_status=hidden`)).toHaveLength(1);
  });

  it('a server refusal of the last photo opens the same dialog', async () => {
    await openArrange(full({ status: 'published', public: true, images: [image(1), image(2)] }), {
      [`DELETE ${P}/images/${uuid(0x1002)}`]: fail('CANNOT_PUBLISH', 422, {
        reasons: ['IMAGES_NOT_READY'],
      }),
    });
    await press('More options for photo 2');
    await pressText('Remove');
    await press('Remove');
    expect(await screen.findByText('This is the last photo homeowners can see')).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Step 3 Details                                                                                 */
/* -------------------------------------------------------------------------------------------- */

describe('P-14 step 3 Details', () => {
  const openDetails = async (p = full(), routes: Record<string, Route> = {}) => {
    mockParams = { projectId: PROJECT, step: '3' };
    await open(p, routes);
  };

  it('default: every field with its value, services from the category, the rights box', async () => {
    await openDetails(full({ title: TITLE }));
    expect(screen.getByLabelText('Step 3 of 4: Details')).toBeTruthy();
    expect(screen.getByDisplayValue(TITLE)).toBeTruthy();
    expect(screen.getByText('26/80')).toBeTruthy();
    expect(button('Category: Interior Designer')).toBeTruthy();
    for (const s of ['Modular kitchens', 'Full-home interiors', 'Wardrobes'])
      expect(button(s)).toBeTruthy();
    expect(button('Modular kitchens').props.accessibilityState).toMatchObject({ selected: true });
    expect(button('Room type: Kitchen')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Locality: Sector 56' })).toBeTruthy();
    expect(button('Year: 2026')).toBeTruthy();
    expect(screen.getByDisplayValue(DESC)).toBeTruthy();
    expect(screen.getByText('92/600')).toBeTruthy();
    expect(
      screen.getByRole('checkbox', {
        name: 'I have the right to publish these photos, and anyone shown in them agreed.',
      }),
    ).toBeTruthy();
    expect(screen.queryByText("[Placeholder: this wording is counsel's.]")).toBeNull();
    expect(button('Next')).toBeTruthy();
    expect(button('Save draft')).toBeTruthy();
  });

  it('services are absent when the owner has none in the category', async () => {
    mockParams = { projectId: PROJECT, step: '3' };
    await open(full({ services: [] }), {}, {
      ...PRO,
      services: [],
    } satisfies Partial<ProfessionalSelf>);
    expect(screen.getByDisplayValue(TITLE)).toBeTruthy();
    expect(screen.queryByText('Services')).toBeNull();
  });

  it('name invalid: the inline error on blur; Next still saves the other fields and moves on', async () => {
    await openDetails(full(), { [`PATCH ${P}`]: ok(full({ year: 2025 })) });
    const field = screen.getByDisplayValue(TITLE);
    fireEvent.changeText(field, 'Mk');
    await act(async () => {
      fireEvent(field, 'blur');
      await Promise.resolve();
    });
    expect(screen.getByText('Give the project a name of 3 to 80 characters.')).toBeTruthy();
    expect(screen.getByText('2/80')).toBeTruthy();
    await press('Year: 2026');
    act(() => {
      fireEvent.press(screen.getByRole('radio', { name: '2025' }));
    });
    await press('Next');
    await settle();
    expect(calls(`PATCH ${P}`)[0]![1]?.body).toEqual({ year: 2025 });
    expect(screen.getByLabelText('Step 4 of 4: Preview')).toBeTruthy();
  });

  it('category no longer held: Choose with the error; the description counter turns danger past 600', async () => {
    await openDetails(full({ category_held: false, description: 'x'.repeat(600) }));
    expect(button('Category: Choose')).toBeTruthy();
    expect(
      screen.getByText('Choose a category. The earlier one is no longer on your profile.'),
    ).toBeTruthy();
    fireEvent.changeText(screen.getByDisplayValue('x'.repeat(600)), 'x'.repeat(612));
    expect(screen.getByText('612/600')).toBeTruthy();
  });

  it('locality: the searchable list of Gurugram localities; the choice is saved with Save draft', async () => {
    await openDetails(full(), {
      [`PATCH ${P}`]: ok(full({ locality: tag(0x74, 'Sector 57') })),
    });
    await screen.findByRole('button', { name: 'Locality: Sector 56' });
    await press('Locality: Sector 56');
    expect(screen.getByRole('radio', { name: 'Sector 54' })).toBeTruthy();
    act(() => void fireEvent.press(screen.getByRole('radio', { name: 'Sector 57' })));
    await press('Save draft');
    await settle();
    expect(calls(`PATCH ${P}`)[0]![1]?.body).toEqual({ locality_id: uuid(0x74) });
    expect(await screen.findByText('Draft saved.')).toBeTruthy();
    expect(mockBack).toHaveBeenCalled();
  });

  it('a server field error is shown inline and keeps the screen', async () => {
    await openDetails(full(), {
      [`PATCH ${P}`]: fail('VALIDATION_FAILED', 400, { fields: [{ path: 'year', rule: 'max' }] }),
    });
    await press('Year: 2026');
    act(() => {
      fireEvent.press(screen.getByRole('radio', { name: '2025' }));
    });
    await press('Save draft');
    expect(await screen.findByText('Choose a year from 1980 to this year.')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('published, editing: opens on Details with Save changes only; saving returns without a toast', async () => {
    mockParams = { projectId: PROJECT };
    await open(full({ status: 'published', public: true, public_reason: null }), {
      [`PATCH ${P}`]: ok(full({ status: 'published', title: 'Modular kitchen, Sector 57' })),
    });
    expect(screen.getByText('Published')).toBeTruthy();
    expect(screen.getByLabelText('Step 3 of 4: Details')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    fireEvent.changeText(screen.getByDisplayValue(TITLE), 'Modular kitchen, Sector 57');
    await press('Save changes');
    await settle();
    expect(calls(`PATCH ${P}`)[0]![1]?.body).toEqual({ title: 'Modular kitchen, Sector 57' });
    expect(mockBack).toHaveBeenCalled();
    expect(screen.queryByText('Draft saved.')).toBeNull();
  });

  it('leaving with changes asks first: Keep editing stays, Discard goes', async () => {
    await openDetails();
    fireEvent.changeText(screen.getByDisplayValue(TITLE), 'Modular kitchen, Sector 5');
    const e = { preventDefault: jest.fn(), data: { action: { type: 'GO_BACK' } } };
    act(() => mockBeforeRemove?.(e));
    expect(e.preventDefault).toHaveBeenCalled();
    expect(screen.getByText('Discard your changes?')).toBeTruthy();
    expect(screen.getByText("You changed 1 field. It hasn't been saved.")).toBeTruthy();
    await press('Keep editing');
    expect(mockDispatch).not.toHaveBeenCalled();
    act(() => mockBeforeRemove?.(e));
    await press('Discard');
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'GO_BACK' });
  });

  it('session expired on save: signed out and sent to sign in', async () => {
    await openDetails(full(), { [`PATCH ${P}`]: fail('UNAUTHENTICATED', 401) });
    fireEvent.changeText(screen.getByDisplayValue(TITLE), 'Modular kitchen, Sector 5');
    await press('Save draft');
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/sign-in'));
    expect(mockForget).toHaveBeenCalled();
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Step 4 Preview and publish                                                                     */
/* -------------------------------------------------------------------------------------------- */

describe('P-14 step 4 Preview', () => {
  const openPreview = async (
    p = full(),
    routes: Record<string, Route> = {},
    pro: ProfessionalSelf = PRO,
  ) => {
    mockParams = { projectId: PROJECT, step: '4' };
    await open(p, routes, pro);
  };

  it('verified: what homeowners see, approved photos only, the badge, Publish only here', async () => {
    await openPreview(
      full({
        images: [image(1), image(2, 'held'), image(3, 'ready', { caption: 'Quartz counter' })],
      }),
    );
    expect(screen.getByText('Preview: this is what homeowners see')).toBeTruthy();
    expect(screen.queryByText("Only you can see this until you're verified.")).toBeNull();
    expect(screen.getAllByText(TITLE).length).toBeGreaterThanOrEqual(2);
    expect(await screen.findByText('Kitchen · Sector 56 · 2026')).toBeTruthy();
    expect(screen.getByText('Arjun Khanna Interiors')).toBeTruthy();
    expect(screen.getByText('Verified')).toBeTruthy();
    expect(screen.getByText(DESC)).toBeTruthy();
    expect(screen.getByText('Modular kitchens')).toBeTruthy();
    expect(button(`${TITLE}, photo 1 of 2`)).toBeTruthy();
    expect(button('Quartz counter')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /photo \d of 3/ })).toBeNull();
    expect(button('Publish')).toBeTruthy();
    expect(button('Back to edit')).toBeTruthy();
    expect(button('Save draft')).toBeTruthy();
  });

  it('not verified: the only-you line and no badge', async () => {
    await openPreview(full(), {}, {
      ...PRO,
      verification_status: 'pending',
    } satisfies Partial<ProfessionalSelf>);
    expect(await screen.findByText("Only you can see this until you're verified.")).toBeTruthy();
    expect(screen.queryByText('Verified')).toBeNull();
  });

  it('no photo has finished checking: the waiting line instead of photos', async () => {
    await openPreview(full({ images: [image(1, 'waiting_for_review')] }));
    expect(
      screen.getByText('New photos appear on your profile after they are checked.'),
    ).toBeTruthy();
  });

  it('publish: fields first, then the status alone; live toast and back to P-13', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    await openPreview(full(), {
      [`PATCH ${P}`]: (opts) =>
        (opts?.body as { status?: string }).status
          ? new Promise((r) => {
              resolve = r;
            })
          : Promise.resolve(full({ title: 'Modular kitchen, Sector 56' })),
    });
    await press('Back to edit');
    fireEvent.changeText(screen.getByDisplayValue(TITLE), TITLE);
    act(() => void fireEvent.press(tab('Preview')));
    await press('Publish');
    expect(screen.getByText('Publishing')).toBeTruthy();
    await act(async () => {
      resolve(full({ status: 'published', public: true, public_reason: null }));
      await Promise.resolve();
    });
    await settle();
    const bodies = calls(`PATCH ${P}`).map(([, o]) => o?.body);
    expect(bodies).toEqual([{ status: 'published' }]);
    expect(
      await screen.findByText("Live. Homeowners can see 'Modular kitchen, Sector 56' now."),
    ).toBeTruthy();
    expect(mockBack).toHaveBeenCalled();
  });

  it('publish with a changed field sends the field, then the status', async () => {
    await openPreview(full(), {
      [`PATCH ${P}`]: (opts) =>
        Promise.resolve(
          (opts?.body as { status?: string }).status
            ? full({ status: 'published', public: false, public_reason: 'not_verified' })
            : full({ year: 2025 }),
        ),
    });
    act(() => void fireEvent.press(tab('Details')));
    await press('Year: 2026');
    act(() => {
      fireEvent.press(screen.getByRole('radio', { name: '2025' }));
    });
    act(() => void fireEvent.press(tab('Preview')));
    await press('Publish');
    await settle();
    expect(calls(`PATCH ${P}`).map(([, o]) => o?.body)).toEqual([
      { year: 2025 },
      { status: 'published' },
    ]);
    expect(await screen.findByText("Saved. It will go live when you're verified.")).toBeTruthy();
  });

  it('a photo flagged at publish: the held toast', async () => {
    await openPreview(full(), {
      [`PATCH ${P}`]: ok(
        full({ status: 'published', public: true, images: [image(1), image(2, 'held')] }),
      ),
    });
    await press('Publish');
    expect(
      await screen.findByText(
        "Held for review. Our team is checking a photo. The rest of the project is saved; we'll notify you.",
      ),
    ).toBeTruthy();
  });

  it('publish blocked: every reason with Fix, Close; Fix opens the right step', async () => {
    await openPreview(full({ rights_confirmed: false }), {
      [`PATCH ${P}`]: fail('CANNOT_PUBLISH', 422, {
        reasons: ['TITLE_INVALID', 'IMAGES_NOT_READY', 'RIGHTS_NOT_CONFIRMED'],
      }),
    });
    await press('Publish');
    expect(await screen.findByText("This project can't be published yet")).toBeTruthy();
    expect(screen.getByText('Fix these and publish again.')).toBeTruthy();
    const rows = [
      'Add at least one photo that has finished checking.',
      'Confirm you have the right to publish these photos.',
      'Give the project a name of 3 to 80 characters.',
    ];
    for (const r of rows) {
      expect(screen.getByText(r)).toBeTruthy();
      expect(button(`Fix: ${r}`)).toBeTruthy();
    }
    expect(button('Close')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    await press(`Fix: ${rows[1]}`);
    expect(screen.getByLabelText('Step 3 of 4: Details')).toBeTruthy();
  });

  it('publish failed: the banner, the project stays a Draft, Publish is the retry', async () => {
    await openPreview(full(), {
      [`PATCH ${P}`]: () => Promise.reject(new NetworkError('r', false)),
    });
    await press('Publish');
    expect(await screen.findByText("We couldn't publish")).toBeTruthy();
    expect(screen.getByText('Your project is saved as a draft. Try again.')).toBeTruthy();
    expect(screen.getByText('Draft')).toBeTruthy();
    expect(button('Publish')).toBeTruthy();
  });

  it('offline: Publish off with its reason; Save draft off', async () => {
    await openPreview();
    goOffline();
    expect(await screen.findByText('Connect to the internet to publish.')).toBeTruthy();
    expect(disabled(button('Publish'))).toBe(true);
    expect(disabled(button('Save draft'))).toBe(true);
  });

  it('hidden: Show on profile and Back to edit; showing re-runs the rules and toasts', async () => {
    await openPreview(full({ status: 'hidden', public_reason: 'hidden' }), {
      [`PATCH ${P}`]: ok(full({ status: 'published', public: true })),
    });
    expect(screen.getByText('Hidden')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
    expect(button('Back to edit')).toBeTruthy();
    await press('Show on profile');
    expect(await screen.findByText(`'${TITLE}' is on your profile.`)).toBeTruthy();
  });

  it('held for review: the banner, no Publish, the overflow has only Delete project', async () => {
    await openPreview(
      full({
        status: 'held_for_review',
        title: 'Master bedroom, Sector 54',
        images: [image(1, 'held'), image(2), image(3)],
      }),
    );
    expect(screen.getAllByText('Held for review').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(
        'This project is being reviewed by Tatva. You can still edit it or delete it.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(button('Save changes')).toBeTruthy();
    await press('More actions for Master bedroom, Sector 54');
    expect(screen.getByText('Delete project')).toBeTruthy();
    expect(screen.queryByText('Hide from profile')).toBeNull();
    expect(screen.queryByText('Show on profile')).toBeNull();
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Overflow, hide, delete                                                                         */
/* -------------------------------------------------------------------------------------------- */

describe('P-14 overflow', () => {
  it('draft: Delete project only', async () => {
    await open(full());
    await press(`More actions for ${TITLE}`);
    expect(screen.getByText('Delete project')).toBeTruthy();
    expect(screen.queryByText('Hide from profile')).toBeNull();
  });

  it('published: Hide from profile and Delete project; hiding toasts and the pill reads Hidden', async () => {
    await open(full({ status: 'published', public: true }), {
      [`PATCH ${P}`]: ok(full({ status: 'hidden', public_reason: 'hidden' })),
    });
    await press(`More actions for ${TITLE}`);
    expect(screen.getByText('Delete project')).toBeTruthy();
    await pressText('Hide from profile');
    expect(await screen.findByText(`Hidden. Homeowners can't see '${TITLE}' now.`)).toBeTruthy();
    expect(calls(`PATCH ${P}`)[0]![1]?.body).toEqual({ status: 'hidden' });
    expect(screen.getByText('Hidden')).toBeTruthy();
  });

  it('hidden: Show on profile and Delete project', async () => {
    await open(full({ status: 'hidden', title: 'Wardrobes, Golf Course Road' }));
    await press('More actions for Wardrobes, Golf Course Road');
    expect(screen.getByText('Show on profile')).toBeTruthy();
    expect(screen.getByText('Delete project')).toBeTruthy();
  });

  it('delete: the dialog names the project; success toasts and returns; failure shows the banner', async () => {
    let n = 0;
    await open(full({ status: 'published', public: true }), {
      [`DELETE ${P}`]: () =>
        n++ === 0 ? Promise.reject(new NetworkError('r', false)) : Promise.resolve(undefined),
    });
    await press(`More actions for ${TITLE}`);
    await pressText('Delete project');
    expect(screen.getByText(`Delete '${TITLE}'?`)).toBeTruthy();
    expect(
      screen.getByText(
        "It will be removed from your profile and its photos deleted. You can't undo this.",
      ),
    ).toBeTruthy();
    expect(button('Keep')).toBeTruthy();
    await press('Delete project');
    expect(await screen.findByText("We couldn't delete this project")).toBeTruthy();
    await press('Delete project');
    expect(await screen.findByText('Project deleted.')).toBeTruthy();
    expect(mockBack).toHaveBeenCalled();
  });
});
