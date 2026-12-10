import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type {
  ImageStage,
  PortfolioImage,
  PortfolioProjectDetail,
  PortfolioProjectOwn,
  ProfessionalSelf,
} from '@tatva/contracts';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import PortfolioTab from '@/app/(tabs)/portfolio';
import PortfolioStep, { countLine, photoReason } from '@/app/onboarding/pro/portfolio';
import PortfolioRedirect from '@/app/pro/portfolio/index';
import { ToastProvider } from '@/components/Overlays';
import { color } from '@/theme';
import type * as ApiModule from '@/lib/api';
import { resetProjectsCache } from '@/lib/portfolio';
import { resetUploadSession } from '@/lib/portfolio-uploads';
import { routeForStep } from '@/lib/professional';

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
    back: () => undefined,
    canGoBack: () => true,
  },
  Redirect: ({ href }: { href: string }) => {
    mockReplace(href);
    return null;
  },
  useLocalSearchParams: () => ({}),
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

let mockActiveRole: 'homeowner' | 'professional' = 'professional';
jest.mock('@/lib/auth', () => ({
  useAuth: () => ({
    state: {
      kind: 'signed_in',
      me: { active_role: mockActiveRole, roles: ['homeowner', 'professional'], deletion: null },
    },
    setMe: jest.fn(),
    forget: jest.fn(() => Promise.resolve()),
  }),
}));

const { ApiError } = jest.requireActual<typeof ApiModule>('@/lib/api');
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
const CAT = { id: uuid(1), name: 'Interior Designer' };
const T0 = '2026-10-01T00:00:00.000Z';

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
      moderation_status: stage === 'ready' ? 'approved' : stage === 'held' ? 'flagged' : 'pending',
      ready: stage === 'ready',
      stage,
    },
    hidden: false,
    is_cover: n === 1 && stage === 'ready',
    thumb_url: stage === 'checking' ? null : `https://store.test/thumb-${n}`,
    display_url: stage === 'checking' ? null : `https://store.test/display-${n}`,
    ...over,
  };
  return img;
}

function detail(over: Partial<PortfolioProjectDetail> = {}): PortfolioProjectDetail {
  return {
    id: PROJECT,
    title: 'Living room, DLF Phase 3',
    description: null,
    category: CAT,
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

function own(n: number, over: Partial<PortfolioProjectOwn> = {}): PortfolioProjectOwn {
  return {
    id: uuid(0xb00 + n),
    title: `Project ${n}`,
    status: 'published',
    moderation_hidden: false,
    public: true,
    public_reason: null,
    cover_image_url: `https://store.test/cover-${n}`,
    room_type: null,
    locality: null,
    year: 2026,
    image_count: 4,
    ready_image_count: 4,
    held_image_count: 0,
    checking_image_count: 0,
    ai_edited: false,
    rights_confirmed: true,
    sort_order: n,
    first_published_at: T0,
    published_at: T0,
    created_at: `2026-10-0${n}T00:00:00.000Z`,
    updated_at: T0,
    ...over,
  };
}

const PRO = {
  id: uuid(900),
  verification_status: 'verified',
  publishing_suspended_at: null,
  own_projects: [],
} as unknown as ProfessionalSelf;

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );

type Route = (opts?: RequestOpts) => Promise<unknown>;
function serve(routes: Record<string, Route>) {
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = routes[key] ?? routes[path];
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
const BASE = '/professionals/me/portfolio-projects';
const P = `${BASE}/${PROJECT}`;
const continueButton = () => screen.getByRole('button', { name: 'Continue' });
const disabled = (el: ReturnType<typeof screen.getByRole>) =>
  !!(el.props as { accessibilityState?: { disabled?: boolean } }).accessibilityState?.disabled;
const picked = (n: number) => ({
  uri: `file:///photo-${n}.jpg`,
  width: 4000,
  height: 3000,
  mimeType: 'image/jpeg',
  fileSize: 2_000_000,
});

beforeEach(() => {
  resetUploadSession();
  resetProjectsCache();
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockDispatch.mockReset();
  mockActiveRole = 'professional';
  upload().uploadFile.mockReset();
  upload().pickImages.mockReset();
  upload().pickImage.mockReset();
  goOnline();
});

/* -------------------------------------------------------------------------------------------- */
/* P-05                                                                                           */
/* -------------------------------------------------------------------------------------------- */

describe('P-05 First portfolio project', () => {
  it('rules: the count line and the photo reason (F18)', () => {
    expect(countLine(0, false)).toBe('0 of 3 photos ready');
    expect(countLine(2, false)).toBe('2 of 3 photos ready');
    expect(countLine(3, false)).toBe('3 photos ready. You can add up to 20.');
    expect(countLine(20, true)).toBe('20 photos ready.');
    expect(photoReason(3, 0)).toBe('Add 3 more photos to continue');
    expect(photoReason(1, 0)).toBe('Add 1 more photo to continue');
    expect(photoReason(1, 3)).toBe('1 more photo is still uploading');
    expect(photoReason(2, 2)).toBe('2 more photos are still uploading');
  });

  it('onboarding order P-04, P-05, P-06, P-07: each step resumes on its own screen (D-P7-23)', () => {
    expect(routeForStep('P-05')).toBe('/onboarding/pro/portfolio');
    expect(routeForStep('P-06')).toBe('/onboarding/pro/verification');
    expect(routeForStep('P-07')).toBe('/onboarding/pro/preview');
  });

  it('empty, first time: the step frame, three placeholders, the name reason, nothing created', async () => {
    serve({ [BASE]: ok({ data: [] }) });
    show(<PortfolioStep />);
    expect(await screen.findByText('Show your work')).toBeTruthy();
    expect(screen.getByLabelText('Step 5 of 7: Your work')).toBeTruthy();
    expect(
      screen.getByText('Add at least 3 photos from one project. You can add more projects later.'),
    ).toBeTruthy();
    expect(screen.getByText('Project name')).toBeTruthy();
    expect(screen.getByText('3 to 80 characters')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeTruthy();
    for (const n of [1, 2, 3]) expect(screen.getByText(`Photo ${n}`)).toBeTruthy();
    expect(screen.getByText('0 of 3 photos ready')).toBeTruthy();
    const box = screen.getByRole('checkbox', {
      name: 'I have the right to publish these photos, and anyone shown in them agreed.',
    });
    expect(
      (box.props as { accessibilityState: { checked: boolean } }).accessibilityState.checked,
    ).toBe(false);
    expect(screen.getByText('Location data is removed from every photo.')).toBeTruthy();
    expect(screen.queryByText("[Placeholder: this wording is counsel's.]")).toBeNull();
    expect(screen.getByText('Name your project to continue')).toBeTruthy();
    expect(disabled(continueButton())).toBe(true);
    expect(calls(`POST ${BASE}`)).toHaveLength(0);
  });

  it('MVP-T27: "Photo tips" opens the upload help in plain words, and sends nothing', async () => {
    serve({ [BASE]: ok({ data: [] }) });
    show(<PortfolioStep />);
    expect(await screen.findByText('Show your work')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-photo-tips-list')).toBeNull();
    const before = mockRequest.mock.calls.length;
    fireEvent.press(screen.getByRole('button', { name: 'Photo tips' }));
    expect(await screen.findByText('Photos that work well')).toBeTruthy();
    expect(screen.getByText(/Start with at least 3 photos from one project\./)).toBeTruthy();
    expect(screen.getByText(/A project can have up to 20 photos\./)).toBeTruthy();
    expect(screen.getByText(/appear on your profile after they are checked\./)).toBeTruthy();
    expect(mockRequest.mock.calls.length).toBe(before);
  });

  it('a valid name: the photo reason, and the draft is created once on blur with its key', async () => {
    serve({ [BASE]: ok({ data: [] }), [`POST ${BASE}`]: ok(detail()), [P]: ok(detail()) });
    show(<PortfolioStep />);
    const field = await screen.findByLabelText('Project name');
    fireEvent.changeText(field, 'Mk');
    await act(async () => {
      fireEvent(field, 'blur');
      await Promise.resolve();
    });
    expect(screen.getByText('Give the project a name of 3 to 80 characters.')).toBeTruthy();
    expect(calls(`POST ${BASE}`)).toHaveLength(0);
    fireEvent.changeText(field, 'Living room, DLF');
    expect(screen.getByText('Add 3 more photos to continue')).toBeTruthy();
    expect(screen.getByText('16/80')).toBeTruthy();
    await act(async () => {
      fireEvent(field, 'blur');
      await Promise.resolve();
    });
    await waitFor(() => expect(calls(`POST ${BASE}`)).toHaveLength(1));
    const [, opts] = calls(`POST ${BASE}`)[0]!;
    expect(opts?.body).toEqual({ title: 'Living room, DLF' });
    expect(opts?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(opts?.screenId).toBe('P-05');
    await act(async () => {
      fireEvent(field, 'blur');
      await Promise.resolve();
    });
    expect(calls(`POST ${BASE}`)).toHaveLength(1);
  });

  it('loading a saved draft shows the reason "Loading your project"', async () => {
    serve({ [BASE]: () => new Promise(() => undefined) });
    show(<PortfolioStep />);
    expect(await screen.findAllByText('Loading your project')).toBeTruthy();
    expect(disabled(continueButton())).toBe(true);
  });

  it('returning: the oldest project, its name, tick and photos are restored; Continue is on', async () => {
    const long = 'Full home interiors for a 4 BHK builder floor with terrace garden, Sushant Lok 1';
    serve({
      [BASE]: ok({
        data: [
          own(3, { id: uuid(0xc3), created_at: '2026-10-05T00:00:00.000Z' }),
          own(1, { id: PROJECT, created_at: '2026-10-02T00:00:00.000Z' }),
        ],
      }),
      [P]: ok(
        detail({
          title: long,
          rights_confirmed: true,
          images: [1, 2, 3, 4].map((n) => image(n, 'ready')),
        }),
      ),
    });
    show(<PortfolioStep />);
    expect(await screen.findByDisplayValue(long)).toBeTruthy();
    expect(screen.getByText('80/80')).toBeTruthy();
    expect(screen.getByText('4 photos ready. You can add up to 20.')).toBeTruthy();
    expect(screen.getByLabelText(`${long}, photo 1 of 4, cover`)).toBeTruthy();
    expect(mockRequest.mock.calls.some(([p]) => p === `${BASE}/${uuid(0xc3)}`)).toBe(false);
    expect(disabled(continueButton())).toBe(false);
  });

  it('photos still being checked: Continue is on; a refusal for photos only continues to P-06', async () => {
    const images = [image(1, 'ready'), image(2, 'waiting_for_review'), image(3, 'checking')];
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images })),
      [`PATCH ${P}`]: (o) =>
        (o?.body as { status?: string }).status
          ? fail('CANNOT_PUBLISH', 422, { reasons: ['IMAGES_NOT_READY'] })()
          : Promise.resolve(detail({ images, rights_confirmed: true })),
      'PATCH /professionals/me': ok({ professional: PRO, review_required: false }),
    });
    show(<PortfolioStep />);
    expect(await screen.findByText('1 of 3 photos ready')).toBeTruthy();
    expect(screen.getAllByText('Checking photo')).toHaveLength(2);
    expect(
      await screen.findByText('Confirm you have the right to publish these photos'),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('checkbox'));
      await Promise.resolve();
    });
    expect(disabled(continueButton())).toBe(false);
    await press('Continue');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/verification'));
    const patches = calls(`PATCH ${P}`).map(([, o]) => o?.body);
    expect(patches).toContainEqual({ rights_confirmed: true });
    expect(patches[patches.length - 1]).toEqual({ status: 'published' });
    expect(calls('PATCH /professionals/me')[0]![1]?.body).toEqual({ onboarding_step: 'P-06' });
  });

  it('Continue publishes when photos are ready, then saves P-06 and opens P-06', async () => {
    const images = [1, 2, 3].map((n) => image(n, 'ready'));
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images, rights_confirmed: true })),
      [`PATCH ${P}`]: ok(detail({ images, rights_confirmed: true, status: 'published' })),
      'PATCH /professionals/me': ok({ professional: PRO, review_required: false }),
    });
    show(<PortfolioStep />);
    expect(await screen.findByText('3 photos ready. You can add up to 20.')).toBeTruthy();
    await press('Continue');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/verification'));
    expect(calls(`PATCH ${P}`).map(([, o]) => o?.body)).toEqual([{ status: 'published' }]);
  });

  it('any other refusal lists every reason and stays', async () => {
    const images = [1, 2, 3].map((n) => image(n, 'ready'));
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images, rights_confirmed: true })),
      [`PATCH ${P}`]: fail('CANNOT_PUBLISH', 422, {
        reasons: ['TITLE_INVALID', 'RIGHTS_NOT_CONFIRMED'],
      }),
    });
    show(<PortfolioStep />);
    await screen.findByText('3 photos ready. You can add up to 20.');
    await press('Continue');
    expect(await screen.findByText("This project can't be published yet")).toBeTruthy();
    expect(
      screen.getByText(
        'Confirm you have the right to publish these photos.\nGive the project a name of 3 to 80 characters.',
      ),
    ).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('a held photo: dimmed tile, the note, and it does not count toward the 3', async () => {
    const images = [image(1, 'ready'), image(2, 'ready'), image(3, 'held')];
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images, rights_confirmed: true })),
    });
    show(<PortfolioStep />);
    expect(await screen.findByText('2 of 3 photos ready')).toBeTruthy();
    expect(screen.getAllByText('Held for review').length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText(
        "Our team will check this photo. It doesn't count toward your 3; add another to continue now.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Add 1 more photo to continue')).toBeTruthy();
  });

  it('20 photos: the Add tile is off with the limit line', async () => {
    const images = Array.from({ length: 20 }, (_, i) => image(i + 1, 'ready'));
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images, rights_confirmed: true })),
    });
    show(<PortfolioStep />);
    expect(await screen.findByText('20 photos ready.')).toBeTruthy();
    expect(screen.getByText('A project can have up to 20 photos.')).toBeTruthy();
    expect(disabled(screen.getByRole('button', { name: 'Add photos' }))).toBe(true);
  });

  it('offline: Add is off with "Connect to the internet to upload."', async () => {
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images: [image(1, 'ready')] })),
    });
    show(<PortfolioStep />);
    await screen.findByText('1 of 3 photos ready');
    goOffline();
    expect(await screen.findByText('Connect to the internet to upload.')).toBeTruthy();
    expect(disabled(screen.getByRole('button', { name: 'Add photos' }))).toBe(true);
    expect(screen.getByText('Add 2 more photos to continue')).toBeTruthy();
  });

  it('the source sheet, uploads in flight with their reason, and the leave dialog', async () => {
    upload().uploadFile.mockImplementation(() => new Promise(() => undefined));
    upload().pickImages.mockResolvedValue({
      picked: [picked(1), picked(2), picked(3)],
      dropped: 0,
    });
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images: [image(1, 'ready'), image(2, 'ready')] })),
    });
    show(<PortfolioStep />);
    await screen.findByText('2 of 3 photos ready');
    await press('Add photos');
    expect(screen.getByText('Choose from photos')).toBeTruthy();
    expect(screen.getByText('Pick up to 18')).toBeTruthy();
    expect(screen.getByText('Take a photo')).toBeTruthy();
    expect(
      screen.getByText(
        'You can choose several photos at once. Location data is removed from every photo.',
      ),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('Choose from photos'));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText('1 more photo is still uploading')).toBeTruthy());
    expect(upload().pickImages).toHaveBeenCalledWith(18);
    // Back with transfers running asks first; Stay keeps the screen.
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

  it('too large and wrong type are refused on the phone; a failed upload keeps its place', async () => {
    const { NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
    upload().uploadFile.mockRejectedValue(new NetworkError('r', false));
    upload().pickImages.mockResolvedValue({
      picked: [
        { ...picked(1), fileSize: 20_000_000 },
        { ...picked(2), mimeType: 'image/gif' },
        picked(3),
      ],
      dropped: 0,
    });
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images: [image(1, 'ready')] })),
    });
    show(<PortfolioStep />);
    await screen.findByText('1 of 3 photos ready');
    await press('Add photos');
    await act(async () => {
      fireEvent.press(screen.getByText('Choose from photos'));
      await Promise.resolve();
    });
    expect(await screen.findByText('This file is larger than 15 MB.')).toBeTruthy();
    expect(
      screen.getByText("This file type can't be used. Choose a JPEG, PNG, HEIC or WebP photo."),
    ).toBeTruthy();
    expect(await screen.findByText('Upload failed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again, photo 4' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove photo 4' })).toBeTruthy();
    expect(screen.getByText("One photo didn't upload")).toBeTruthy();
    expect(
      screen.getByText('The connection dropped partway through. Your other photos are saved.'),
    ).toBeTruthy();
    expect(screen.getByText('Add 2 more photos to continue')).toBeTruthy();
    await press('Remove photo 2');
    expect(screen.queryByText('This file is larger than 15 MB.')).toBeNull();
  });

  it('too many uploads this hour: Add is off with the server minutes', async () => {
    upload().uploadFile.mockRejectedValue(
      new ApiError('RATE_LIMITED', 429, 'r', { retry_after_s: 1440 }),
    );
    upload().pickImages.mockResolvedValue({ picked: [picked(1)], dropped: 0 });
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images: [image(1, 'ready'), image(2, 'ready')] })),
    });
    show(<PortfolioStep />);
    await screen.findByText('2 of 3 photos ready');
    await press('Add photos');
    await act(async () => {
      fireEvent.press(screen.getByText('Choose from photos'));
      await Promise.resolve();
    });
    expect(
      await screen.findByText(
        "You've uploaded many photos in the last hour. You can add more in 24 minutes.",
      ),
    ).toBeTruthy();
    expect(disabled(screen.getByRole('button', { name: 'Add photos' }))).toBe(true);
  });

  it('camera denied: the notice with Open settings and Choose from photos', async () => {
    upload().pickImage.mockResolvedValue('denied');
    serve({ [BASE]: ok({ data: [] }) });
    show(<PortfolioStep />);
    await screen.findByText('0 of 3 photos ready');
    await press('Add photos');
    await act(async () => {
      fireEvent.press(screen.getByText('Take a photo'));
      await Promise.resolve();
    });
    expect(await screen.findByText("Tatva can't use the camera.")).toBeTruthy();
    expect(
      screen.getByText('Allow camera access in Settings, or choose from your photos instead.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open settings' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose from photos' })).toBeTruthy();
  });

  it('photo library unavailable: the fallback notice offers the camera', async () => {
    upload().pickImages.mockRejectedValue(new Error('restricted'));
    serve({ [BASE]: ok({ data: [] }) });
    show(<PortfolioStep />);
    await screen.findByText('0 of 3 photos ready');
    await press('Add photos');
    await act(async () => {
      fireEvent.press(screen.getByText('Choose from photos'));
      await Promise.resolve();
    });
    expect(await screen.findByText("Tatva can't open your photos.")).toBeTruthy();
    expect(
      screen.getByText('Allow photo access in Settings, or take a photo instead.'),
    ).toBeTruthy();
  });

  it('a photo chosen before the name waits to attach until the name is valid', async () => {
    upload().pickImages.mockResolvedValue({ picked: [picked(1)], dropped: 0 });
    upload().uploadFile.mockResolvedValue({
      fileId: uuid(0x3001),
      prepared: { uri: 'x', size: 1000, sha256: 's1', mime: 'image/jpeg' },
      status: { file_id: uuid(0x3001), scan_status: 'pending', moderation_status: 'pending' },
    });
    serve({
      [BASE]: ok({ data: [] }),
      [`POST ${BASE}`]: ok(detail({ title: 'Kitchen, Sushant Lok' })),
      [P]: ok(detail({ title: 'Kitchen, Sushant Lok' })),
      [`POST ${P}/images`]: ok(image(1, 'checking', { file_id: uuid(0x3001) })),
    });
    show(<PortfolioStep />);
    await screen.findByText('0 of 3 photos ready');
    await press('Add photos');
    await act(async () => {
      fireEvent.press(screen.getByText('Choose from photos'));
      await Promise.resolve();
    });
    await act(async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    expect(calls(`POST ${BASE}`)).toHaveLength(0);
    expect(calls(`POST ${P}/images`)).toHaveLength(0);
    fireEvent.changeText(screen.getByLabelText('Project name'), 'Kitchen, Sushant Lok');
    await waitFor(() => expect(calls(`POST ${P}/images`)).toHaveLength(1));
    expect(calls(`POST ${BASE}`)).toHaveLength(1);
    expect(calls(`POST ${P}/images`)[0]![1]?.body).toEqual({ file_id: uuid(0x3001) });
  });

  it('tile actions: Set as cover and Remove with the dialog', async () => {
    const images = [image(1, 'ready'), image(2, 'ready'), image(3, 'ready')];
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images })),
      [`PATCH ${P}`]: ok(detail({ images })),
      [`DELETE ${P}/images/${uuid(0x1002)}`]: ok(undefined),
    });
    show(<PortfolioStep />);
    await screen.findByText('3 photos ready. You can add up to 20.');
    await press('More options for photo 2');
    expect(screen.getByText('Photo 2 of 3')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('Set as cover'));
      await Promise.resolve();
    });
    expect(calls(`PATCH ${P}`)[0]![1]?.body).toEqual({ cover_image_id: uuid(0x1002) });
    await press('More options for photo 2');
    await act(async () => {
      fireEvent.press(screen.getByText('Remove'));
      await Promise.resolve();
    });
    expect(screen.getByText('Remove this photo?')).toBeTruthy();
    expect(screen.getByText('It will be deleted from the project.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep' })).toBeTruthy();
    await press('Remove');
    await waitFor(() => expect(calls(`DELETE ${P}/images/${uuid(0x1002)}`)).toHaveLength(1));
    await waitFor(() => expect(screen.getByText('2 of 3 photos ready')).toBeTruthy());
  });

  it('a photo not accepted leaves the grid with the Toast', async () => {
    serve({
      [BASE]: ok({ data: [own(1, { id: PROJECT })] }),
      [P]: ok(detail({ images: [image(1, 'ready'), image(2, 'blocked')] })),
      [`DELETE ${P}/images/${uuid(0x1002)}`]: ok(undefined),
    });
    show(<PortfolioStep />);
    expect(
      await screen.findByText('This file could not be accepted. Choose a different photo.'),
    ).toBeTruthy();
    await waitFor(() => expect(calls(`DELETE ${P}/images/${uuid(0x1002)}`)).toHaveLength(1));
  });

  it('active role is homeowner: the role card', async () => {
    mockActiveRole = 'homeowner';
    serve({ [BASE]: ok({ data: [] }) });
    show(<PortfolioStep />);
    expect(await screen.findByText("You're using Tatva as a homeowner.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Switch to professional' })).toBeTruthy();
  });

  it('could not load the draft: Try again reads again', async () => {
    let n = 0;
    serve({
      [BASE]: () => (n++ === 0 ? fail('INTERNAL', 500)() : Promise.resolve({ data: [] })),
    });
    show(<PortfolioStep />);
    expect(await screen.findByText("We couldn't load your project")).toBeTruthy();
    await press('Try again');
    expect(await screen.findByText('0 of 3 photos ready')).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------------------------- */
/* P-13                                                                                           */
/* -------------------------------------------------------------------------------------------- */

const SIX = [
  own(1, {
    title: 'Modular kitchen, Sector 56',
    room_type: 'kitchen',
    locality: { id: uuid(0x501), name: 'Sector 56' },
    image_count: 8,
    held_image_count: 1,
  }),
  own(2, { title: 'Living room, DLF Phase 3', locality: { id: uuid(0x502), name: 'DLF Phase 3' } }),
  own(3, {
    title: '3 BHK builder floor, Sushant Lok',
    status: 'draft',
    public: false,
    public_reason: 'draft',
    image_count: 12,
  }),
  own(4, {
    title: 'Wardrobes, Golf Course Road',
    status: 'hidden',
    public: false,
    public_reason: 'hidden',
    image_count: 5,
    year: 2025,
  }),
  own(5, {
    title: 'Master bedroom, Sector 54',
    status: 'held_for_review',
    public: false,
    public_reason: 'held_for_review',
    image_count: 6,
  }),
  own(6, {
    title: 'Villa lobby, Nirvana Country',
    status: 'hidden',
    moderation_hidden: true,
    public: false,
    public_reason: 'removed_by_tatva',
    image_count: 7,
  }),
];

function serveTab(list: PortfolioProjectOwn[], pro: Partial<ProfessionalSelf> = {}, extra = {}) {
  serve({
    [BASE]: ok({ data: list }),
    '/professionals/me': ok({ ...PRO, ...pro }),
    ...extra,
  });
}

describe('P-13 Portfolio manager', () => {
  it('/pro/portfolio opens the Portfolio tab', () => {
    show(<PortfolioRedirect />);
    expect(mockReplace).toHaveBeenCalledWith('/portfolio');
  });

  it('empty: one quiet line and one Add project', async () => {
    serveTab([]);
    show(<PortfolioTab />);
    expect(await screen.findByText('Show your best work')).toBeTruthy();
    expect(screen.getByText('Add your first project.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Add project' })).toHaveLength(1);
  });

  it('loading: the list area is busy with card skeletons', async () => {
    serve({ [BASE]: () => new Promise(() => undefined), '/professionals/me': ok(PRO) });
    show(<PortfolioTab />);
    expect(screen.getByLabelText('Loading your projects')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
  });

  it('could not load: the error state, and Try again reads again', async () => {
    let n = 0;
    serve({
      [BASE]: () => (n++ === 0 ? fail('INTERNAL', 500)() : Promise.resolve({ data: [own(1)] })),
      '/professionals/me': ok(PRO),
    });
    show(<PortfolioTab />);
    expect(await screen.findByText("We couldn't load your projects")).toBeTruthy();
    await press('Try again');
    expect(await screen.findByText('Project 1')).toBeTruthy();
  });

  it('six projects: every owner status, the counts, the held and removed lines, and the filter', async () => {
    serveTab(SIX);
    show(<PortfolioTab />);
    expect(await screen.findByText('Modular kitchen, Sector 56')).toBeTruthy();
    expect(screen.getByText('Kitchen · Sector 56 · 2026')).toBeTruthy();
    expect(screen.getByText('8 photos · 1 photo held for review')).toBeTruthy();
    expect(
      screen.getByText("Our team is checking a photo in this project. We'll notify you."),
    ).toBeTruthy();
    expect(screen.getByText('Photo held for review')).toBeTruthy();
    expect(screen.getByText('Removed by Tatva.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Contact support' })).toBeTruthy();
    for (const label of ['All', 'Published', 'Drafts', 'Hidden', 'Needs attention'])
      expect(screen.getByRole('radio', { name: label })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Wardrobes, Golf Course Road, Hidden, 5 photos' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Villa lobby, Nirvana Country, Removed, 7 photos' }),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('radio', { name: 'Needs attention' }));
    expect(screen.queryByText('Modular kitchen, Sector 56')).toBeNull();
    expect(screen.getByText('Master bedroom, Sector 54')).toBeTruthy();
    expect(screen.getByText('Villa lobby, Nirvana Country')).toBeTruthy();
    fireEvent.press(screen.getByRole('radio', { name: 'Drafts' }));
    expect(screen.getByText('3 BHK builder floor, Sushant Lok')).toBeTruthy();
    expect(screen.queryByText('Master bedroom, Sector 54')).toBeNull();
    expect(screen.getByRole('button', { name: 'Preview profile' })).toBeTruthy();
  });

  it('filter with no match: the line and Show all', async () => {
    serveTab(SIX.filter((p) => p.status !== 'hidden').concat([own(7), own(8)]));
    show(<PortfolioTab />);
    await screen.findByText('Modular kitchen, Sector 56');
    fireEvent.press(screen.getByRole('radio', { name: 'Hidden' }));
    expect(screen.getByText('No projects with this status.')).toBeTruthy();
    await press('Show all');
    expect(screen.getByText('Modular kitchen, Sector 56')).toBeTruthy();
  });

  it('not verified yet, under 6 projects: the line, the pill, no filter', async () => {
    serveTab(
      [own(2, { title: 'Living room, DLF Phase 3', public: false, public_reason: 'not_verified' })],
      { verification_status: 'pending' },
    );
    show(<PortfolioTab />);
    expect(
      await screen.findByText("Published projects go public when you're verified."),
    ).toBeTruthy();
    expect(screen.getByText('Published (not public yet)')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'All' })).toBeNull();
    // The header verification chip opens P-11 (D-P7-21).
    const chip = screen.getByRole('button', {
      name: 'Verification: In review. Opens verification status',
    });
    fireEvent.press(chip);
    expect(mockPush).toHaveBeenCalledWith('/pro/verification');
  });

  it('verified after the first session: no chip, the wordmark alone (D-P7-22)', async () => {
    serveTab(
      [own(1)],
      {},
      {
        '/professionals/me/dashboard': ok({
          chip: { state: 'verified', first_session_after_decision: false },
        }),
      },
    );
    show(<PortfolioTab />);
    expect(await screen.findByText('Portfolio')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Verification: / })).toBeNull();
  });

  it('verification suspended and publishing paused: the account notices', async () => {
    serveTab([own(1)], { verification_status: 'suspended', publishing_suspended_at: T0 });
    show(<PortfolioTab />);
    expect(
      await screen.findByText(
        'Your profile is hidden from homeowners while your verification is suspended.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Publishing is paused on your account. Contact support.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Contact support' })).toBeTruthy();
  });

  it('waiting for review: "{n} photos · {m} being checked"', async () => {
    serveTab([own(1, { status: 'draft', public: false, checking_image_count: 2 })]);
    show(<PortfolioTab />);
    expect(await screen.findByText('4 photos · 2 being checked')).toBeTruthy();
  });

  it('a project with no photo: "No photos yet"', async () => {
    serveTab([own(1, { status: 'draft', image_count: 0, cover_image_url: null })]);
    show(<PortfolioTab />);
    expect(await screen.findByText('No photos yet')).toBeTruthy();
    expect(screen.getByText('0 photos')).toBeTruthy();
  });

  it.each([
    [0, ['Edit', 'Hide from profile', 'Delete']],
    [2, ['Edit', 'Delete']],
    [3, ['Edit', 'Show on profile', 'Delete']],
    [4, ['Edit', 'Delete']],
    [5, ['View', 'Delete']],
  ])('overflow rows per status (project %i)', async (i, rows) => {
    serveTab(SIX);
    show(<PortfolioTab />);
    const p = SIX[i]!;
    await screen.findByText(p.title);
    await press(`More actions for ${p.title}`);
    for (const r of rows) expect(screen.getByText(r)).toBeTruthy();
    for (const r of ['Edit', 'View', 'Hide from profile', 'Show on profile'].filter(
      (x) => !rows.includes(x),
    ))
      expect(screen.queryByText(r)).toBeNull();
  });

  it('Edit and the card open P-14', async () => {
    serveTab([own(1)]);
    show(<PortfolioTab />);
    await screen.findByText('Project 1');
    fireEvent.press(screen.getByRole('button', { name: 'Project 1, Published, 4 photos' }));
    expect(mockPush).toHaveBeenCalledWith(`/pro/portfolio/${uuid(0xb01)}`);
  });

  it('hiding the only published project asks first; then the toast', async () => {
    const p = own(1, { title: 'Modular kitchen, Sector 56' });
    serveTab(
      [p, own(2, { status: 'draft', public: false })],
      {},
      {
        [`PATCH ${BASE}/${p.id}`]: ok(detail({ id: p.id, status: 'hidden' })),
      },
    );
    show(<PortfolioTab />);
    await screen.findByText(p.title);
    await press(`More actions for ${p.title}`);
    await act(async () => {
      fireEvent.press(screen.getByText('Hide from profile'));
      await Promise.resolve();
    });
    expect(screen.getByText('Hide your only published project?')).toBeTruthy();
    expect(screen.getByText('Your profile will have no work to show homeowners.')).toBeTruthy();
    await press('Hide anyway');
    expect(
      await screen.findByText("Hidden. Homeowners can't see 'Modular kitchen, Sector 56' now."),
    ).toBeTruthy();
    expect(calls(`PATCH ${BASE}/${p.id}`)[0]![1]?.body).toEqual({ status: 'hidden' });
    // The list is read again after the change.
    await waitFor(() => expect(calls(`GET ${BASE}`).length).toBeGreaterThanOrEqual(2));
  });

  it('hiding one of several is instant; a failure keeps the status and offers Try again', async () => {
    const p = own(1, { title: 'Modular kitchen, Sector 56' });
    serveTab([p, own(2)], {}, { [`PATCH ${BASE}/${p.id}`]: fail('INTERNAL', 500) });
    show(<PortfolioTab />);
    await screen.findByText(p.title);
    await press(`More actions for ${p.title}`);
    await act(async () => {
      fireEvent.press(screen.getByText('Hide from profile'));
      await Promise.resolve();
    });
    expect(screen.queryByText('Hide your only published project?')).toBeNull();
    expect(
      await screen.findByText("We couldn't update 'Modular kitchen, Sector 56'. Try again."),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Modular kitchen, Sector 56, Published, 4 photos' }),
    ).toBeTruthy();
  });

  it('show on profile: the toast, and the card reads Published', async () => {
    const p = own(4, { title: 'Wardrobes, Golf Course Road', status: 'hidden', public: false });
    serveTab(
      [p],
      {},
      {
        [`PATCH ${BASE}/${p.id}`]: ok(
          detail({ id: p.id, status: 'published', public: true, public_reason: null }),
        ),
      },
    );
    show(<PortfolioTab />);
    await screen.findByText(p.title);
    await press(`More actions for ${p.title}`);
    await act(async () => {
      fireEvent.press(screen.getByText('Show on profile'));
      await Promise.resolve();
    });
    expect(
      await screen.findByText("'Wardrobes, Golf Course Road' is on your profile."),
    ).toBeTruthy();
    expect(calls(`PATCH ${BASE}/${p.id}`)[0]![1]?.body).toEqual({ status: 'published' });
  });

  it('show refused: the dialog with the reason, Edit project and Close', async () => {
    const p = own(4, { title: 'Wardrobes, Golf Course Road', status: 'hidden', public: false });
    serveTab(
      [p],
      {},
      {
        [`PATCH ${BASE}/${p.id}`]: fail('CANNOT_PUBLISH', 422, {
          reasons: ['RIGHTS_NOT_CONFIRMED'],
        }),
      },
    );
    show(<PortfolioTab />);
    await screen.findByText(p.title);
    await press(`More actions for ${p.title}`);
    await act(async () => {
      fireEvent.press(screen.getByText('Show on profile'));
      await Promise.resolve();
    });
    expect(await screen.findByText("This project can't be shown yet")).toBeTruthy();
    expect(screen.getByText('Confirm you have the right to publish these photos.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    await press('Edit project');
    expect(mockPush).toHaveBeenCalledWith(`/pro/portfolio/${p.id}`);
  });

  it('delete: the dialog names the project; Keep is the way out; success removes the card', async () => {
    const p = own(4, { title: 'Wardrobes, Golf Course Road', status: 'hidden', public: false });
    serveTab([p, own(2)], {}, { [`DELETE ${BASE}/${p.id}`]: ok(undefined) });
    show(<PortfolioTab />);
    await screen.findByText(p.title);
    await press(`More actions for ${p.title}`);
    await act(async () => {
      fireEvent.press(screen.getByText('Delete'));
      await Promise.resolve();
    });
    expect(screen.getByText("Delete 'Wardrobes, Golf Course Road'?")).toBeTruthy();
    expect(
      screen.getByText(
        "It will be removed from your profile and its photos deleted. You can't undo this.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep' })).toBeTruthy();
    await press('Delete project');
    expect(await screen.findByText('Project deleted.')).toBeTruthy();
    expect(screen.queryByText(p.title)).toBeNull();
  });

  it('delete failed: the danger banner inside the dialog, no second dialog', async () => {
    const p = own(1, { title: 'Modular kitchen, Sector 56' });
    serveTab([p], {}, { [`DELETE ${BASE}/${p.id}`]: fail('INTERNAL', 500) });
    show(<PortfolioTab />);
    await screen.findByText(p.title);
    await press(`More actions for ${p.title}`);
    await act(async () => {
      fireEvent.press(screen.getByText('Delete'));
      await Promise.resolve();
    });
    await press('Delete project');
    expect(await screen.findByText("We couldn't delete this project")).toBeTruthy();
    expect(screen.getByText('Try again.')).toBeTruthy();
    expect(screen.getByText("Delete 'Modular kitchen, Sector 56'?")).toBeTruthy();
  });

  it('offline: the reason line, Add project and every overflow are off', async () => {
    serveTab([own(1), own(2)]);
    show(<PortfolioTab />);
    await screen.findByText('Project 1');
    goOffline();
    expect(await screen.findByText('Connect to the internet to make changes.')).toBeTruthy();
    expect(disabled(screen.getByRole('button', { name: 'Add project' }))).toBe(true);
    expect(disabled(screen.getByRole('button', { name: 'More actions for Project 1' }))).toBe(true);
  });

  it('Add project is the one filled primary in the header, with the plus icon', async () => {
    serveTab([own(1)]);
    show(<PortfolioTab />);
    await screen.findByText('Project 1');
    const add = screen.getByRole('button', { name: 'Add project' });
    expect(add).toHaveStyle({ backgroundColor: color.actionPrimary });
    // The plus icon sits before the label (the registry Icon renders an svg host element).
    expect(
      add.findAll((n) => n.props.color === color.textOnAction && n.props.name === 'add').length,
    ).toBeGreaterThan(0);
  });

  it('Add project: the name sheet, the short-name error, then the Draft opens in P-14', async () => {
    serveTab([own(1)], {}, { [`POST ${BASE}`]: ok(detail({ id: uuid(0xd1) })) });
    show(<PortfolioTab />);
    await screen.findByText('Project 1');
    await press('Add project');
    expect(screen.getByText('Name your project')).toBeTruthy();
    expect(screen.getByText('0/80')).toBeTruthy();
    const sheet = screen.getByLabelText('Project name');
    fireEvent.changeText(sheet, 'Mk');
    fireEvent(sheet, 'blur');
    expect(screen.getByText('Give the project a name of 3 to 80 characters.')).toBeTruthy();
    const cont = screen.getByRole('button', { name: 'Continue' });
    expect(disabled(cont)).toBe(true);
    fireEvent.changeText(sheet, 'Guest bathroom, Sector 57');
    await press('Continue');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`/pro/portfolio/${uuid(0xd1)}`));
    const [, opts] = calls(`POST ${BASE}`)[0]!;
    expect(opts?.body).toEqual({ title: 'Guest bathroom, Sector 57' });
    expect(opts?.screenId).toBe('P-13');
    expect(opts?.idempotencyKey).toBeTruthy();
  });

  it('active role is homeowner: the role card', async () => {
    mockActiveRole = 'homeowner';
    serveTab([]);
    show(<PortfolioTab />);
    expect(await screen.findByText("You're using Tatva as a homeowner.")).toBeTruthy();
    expect(screen.getByText('Switch to your professional profile to continue.')).toBeTruthy();
  });
});
