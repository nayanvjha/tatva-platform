import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { VerificationRequirementsDetail, VerificationStatusView } from '@tatva/contracts';
import * as SecureStore from 'expo-secure-store';
import { Keyboard } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import VerificationStep from '@/app/onboarding/pro/verification';
import VerificationDocuments from '@/app/pro/verification/documents';
import VerificationStatus from '@/app/pro/verification/index';
import { ToastProvider } from '@/components/Overlays';
import { resetGuidance } from '@/components/verification/DocumentsScreen';
import type * as ApiModule from '@/lib/api';
import type * as UploadModule from '@/lib/upload';
import { DRAFT_TTL_MS, resetVerificationCache } from '@/lib/verification';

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

// The pipeline's native parts are replaced: the screen's rules are under test.
const mockUploadFile = jest.fn();
const mockPoll = jest.fn();
const mockPick = jest.fn();
jest.mock('@/lib/upload', () => {
  const actual = jest.requireActual<typeof UploadModule>('@/lib/upload');
  return {
    ...actual,
    uploadFile: (...a: unknown[]) => mockUploadFile(...a) as unknown,
    pollUntilSettled: (...a: unknown[]) => mockPoll(...a) as unknown,
    pickImage: (...a: unknown[]) => mockPick(...a) as unknown,
  };
});
jest.mock('expo-image-manipulator', () => ({ SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: {} }));
jest.mock('expo-file-system', () => ({ UploadType: { MULTIPART: 1 }, File: class {} }));
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
jest.mock('expo-image-picker', () => ({}));

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, []>();
let mockParams: Record<string, string> = {};
let mockBeforeRemove:
  ((e: { preventDefault: () => void; data: { action: unknown } }) => void) | null = null;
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
    addListener: (_: string, cb: typeof mockBeforeRemove) => {
      mockBeforeRemove = cb;
      return () => undefined;
    },
    dispatch: jest.fn(),
  }),
}));

let mockActiveRole: 'homeowner' | 'professional' = 'professional';
const mockForget = jest.fn(() => Promise.resolve());
jest.mock('@/lib/auth', () => ({
  useAuth: () => ({
    state: {
      kind: 'signed_in',
      me: {
        id: '00000000-0000-4000-8000-000000000001',
        active_role: mockActiveRole,
        roles: ['homeowner', 'professional'],
        status: 'active',
        deletion: null,
      },
    },
    setMe: jest.fn(),
    forget: mockForget,
  }),
}));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
const apiError = (code: string, status: number, details: Record<string, unknown> = {}) =>
  Promise.reject(new ApiError(code as never, status, 'r', details));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWNER = '00000000-0000-4000-8000-000000000001';

const REQ: VerificationRequirementsDetail = {
  version: 'fd1-default-1',
  is_placeholder: true,
  slots: [
    {
      slot: 'photo_id',
      required: 'always',
      required_for_me: true,
      documents: [{ doc_type: 'gov_photo_id', accepts_id_number: false, id_number_rule: null }],
    },
    {
      slot: 'business_proof',
      required: 'when_business_name',
      required_for_me: true,
      documents: [
        { doc_type: 'gst_certificate', accepts_id_number: true, id_number_rule: 'gstin' },
        { doc_type: 'trade_licence', accepts_id_number: true, id_number_rule: 'trade_licence' },
        { doc_type: 'udyam_registration', accepts_id_number: true, id_number_rule: 'udyam' },
      ],
    },
  ],
  mime_allowed: ['image/jpeg', 'image/png', 'image/webp'],
  max_photos_per_document: 2,
  references: { required: 2 },
  first_project: { required: true, min_attached_photos: 3 },
  coa: { required_for_category_ids: [], required_for_me: false, number_on_profile: false },
};

const BASE_STATUS: VerificationStatusView = {
  verification_status: 'not_started',
  verified_at: null,
  coa_checked_at: null,
  current_case: null,
  proposed_change: null,
  revocation: null,
  last_rejection: null,
  history: [],
  facts: { verified_at: null, checked_doc_types: [], coa_checked_at: null },
};

// 04:30 UTC is 10:00 in India: Thu 1 Oct, Fri 2 Oct, Sat 3 Oct 2026.
const THU = '2026-10-01T04:30:00.000Z';
const FRI = '2026-10-02T04:30:00.000Z';
const SAT = '2026-10-03T04:30:00.000Z';

const doc = (
  n: number,
  over: Partial<NonNullable<VerificationStatusView['current_case']>['documents'][number]> = {},
) => ({
  id: id(500 + n),
  slot: n === 1 ? 'photo_id' : 'business_proof',
  doc_type: n === 1 ? ('gov_photo_id' as const) : ('gst_certificate' as const),
  status: 'pending' as const,
  reason_code: null,
  note: null,
  decided_at: null,
  has_back: false,
  file_id: id(600 + n),
  replaced_at: null,
  ...over,
});
const ref = (index: number, over: Record<string, unknown> = {}) => ({
  index,
  name: index === 0 ? 'Anita Mehra' : 'Vikram Sethi',
  relation: 'Client, kitchen and wardrobes',
  status: 'pending' as const,
  needs_replacement: false,
  ...over,
});
const caseOf = (over: Partial<NonNullable<VerificationStatusView['current_case']>> = {}) => ({
  id: id(400),
  kind: 'initial' as const,
  status: 'pending' as const,
  submitted_at: THU,
  decided_at: null,
  decision_reason_code: null,
  decision_note: null,
  documents: [doc(1), doc(2)],
  references: [ref(0), ref(1)],
  ...over,
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: React.ReactElement) =>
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
    if (hit) return hit(opts);
    if (/^\/files\/[^/]+$/.test(path) && opts?.method === 'DELETE')
      return Promise.resolve(undefined);
    if (/^\/files\/[^/]+\/status$/.test(path)) {
      return Promise.resolve({
        file_id: path.split('/')[2],
        purpose: 'verification',
        scan_status: 'clean',
        moderation_status: 'not_applicable',
        exif_stripped: true,
        ready: true,
        width: 4000,
        height: 3000,
      });
    }
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}
const ok = (v: unknown) => () => Promise.resolve(v);
const standard = (status: VerificationStatusView = BASE_STATUS, req = REQ) => ({
  'GET /verification/requirements': ok(req),
  'GET /professionals/me/verification': ok(status),
});

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
};
const press = async (name: string | RegExp, index = 0) => {
  await act(async () => {
    fireEvent.press(screen.getAllByRole('button', { name })[index]!);
    await Promise.resolve();
  });
  await flush();
};
const picked = (over: Record<string, unknown> = {}) => ({
  uri: 'file:///photo.jpg',
  width: 4000,
  height: 3000,
  mimeType: 'image/jpeg',
  fileSize: 2_000_000,
  ...over,
});
let fileCounter = 0;
function uploadsSucceed(phase: string = 'ready') {
  mockUploadFile.mockImplementation(
    (
      _p: unknown,
      purpose: string,
      opts: { onPhase?: (p: string) => void; onCreated?: (id: string) => void },
    ) => {
      expect(purpose).toBe('verification');
      fileCounter += 1;
      const fileId = id(700 + fileCounter);
      opts.onPhase?.('uploading');
      opts.onCreated?.(fileId);
      return Promise.resolve({ fileId, prepared: { size: 1_887_437 }, status: {} });
    },
  );
  mockPoll.mockResolvedValue(phase);
}
const slot = (name: string) => within(screen.getByTestId(`slot-${name}`));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };

/** Adds a photo to a slot from the library. */
async function addFromLibrary(slotName: string, button = 'Upload') {
  mockPick.mockResolvedValueOnce(picked());
  await act(async () => {
    fireEvent.press(slot(slotName).getByRole('button', { name: button }));
    await Promise.resolve();
  });
  await press('Choose from photos');
}

async function fillReferences(phones = ['9810100001', '9810100002']) {
  const names = screen.getAllByLabelText('Name');
  const mobiles = screen.getAllByLabelText(/^Mobile number/);
  const relations = screen.getAllByLabelText('How do they know your work?');
  for (let i = 0; i < 2; i += 1) {
    fireEvent.changeText(names[i]!, i === 0 ? 'Anita Mehra' : 'Vikram Sethi');
    fireEvent.changeText(mobiles[i]!, phones[i]!);
    fireEvent(mobiles[i]!, 'blur');
    fireEvent.changeText(relations[i]!, 'Client, kitchen and wardrobes');
  }
  await flush();
}

async function readyForm() {
  await addFromLibrary('Government photo ID');
  fireEvent.press(screen.getByRole('radio', { name: 'GST certificate' }));
  await addFromLibrary('Business proof');
  fireEvent.changeText(screen.getByLabelText('GSTIN'), '06abcde1234f1z5');
  await fillReferences();
}

beforeEach(async () => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockUploadFile.mockReset();
  mockPoll.mockReset();
  mockPick.mockReset();
  mockParams = {};
  mockActiveRole = 'professional';
  mockBeforeRemove = null;
  fileCounter = 0;
  resetGuidance();
  resetVerificationCache();
  await SecureStore.deleteItemAsync('tatva.pro.p06-draft');
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
});

describe('P-06 verification documents', () => {
  // The first case in this file pays the cold render of P-06 (its sheets, kit and copy); on a loaded
  // CI runner that alone passed the 20 s default (CI run 41479504297), so it gets 60 s.
  it('default, onboarding step 6 of 7: privacy first, two slots, references, the disabled reason', async () => {
    serve(standard());
    show(<VerificationStep />);
    expect(await screen.findByText('Government photo ID')).toBeTruthy();
    expect(screen.getByLabelText('Step 6 of 7: Verification')).toBeTruthy();
    expect(screen.getByText('Get verified')).toBeTruthy();
    expect(
      screen.getByText(
        'Only verified professionals appear in search and can receive enquiries. We usually review within 24 hours.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Your documents are stored privately. Only Tatva's verification team can open them, and every view is recorded.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('They are never shown on your profile.')).toBeTruthy();
    expect(slot('Government photo ID').getByText('Not added')).toBeTruthy();
    expect(slot('Business proof').getByText('Not added')).toBeTruthy();
    expect(screen.getByText('Confirms you are who you say you are.')).toBeTruthy();
    expect(screen.getByText('Confirms your business is registered.')).toBeTruthy();
    expect(
      screen.getByText(
        'If you use Aadhaar, upload a masked copy that shows only the last 4 digits.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Which document?')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Udyam registration' })).toBeTruthy();
    expect(screen.getByText('Choose the document first.')).toBeTruthy();
    const proofUpload = slot('Business proof').getByRole('button', { name: 'Upload' });
    expect(proofUpload.props.accessibilityState).toMatchObject({ disabled: true });
    expect(
      screen.getByText('We may call your references to confirm your work. Please let them know.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Reference 1')).toBeTruthy();
    expect(screen.getByLabelText('Reference 2')).toBeTruthy();
    expect(screen.getByText('Add both documents and 2 references to submit.')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Submit for review' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(screen.getByRole('button', { name: 'Finish later' })).toBeTruthy();
    expect(
      screen.getByText("Files you've uploaded are kept for 24 hours on this phone."),
    ).toBeTruthy();
  }, 60_000);

  it('default, pushed from P-10: the plain title and no step bar', async () => {
    serve(standard());
    show(<VerificationDocuments />);
    expect(await screen.findByText('Government photo ID')).toBeTruthy();
    expect(screen.getByText('Verification')).toBeTruthy();
    expect(screen.queryByLabelText('Step 6 of 7: Verification')).toBeNull();
  });

  it('loading: the privacy statement is real while the requirements load', () => {
    jest.useFakeTimers();
    mockRequest.mockImplementation(() => new Promise(() => undefined));
    show(<VerificationDocuments />);
    act(() => jest.advanceTimersByTime(400));
    expect(screen.getByLabelText('Loading requirements')).toBeTruthy();
    expect(screen.getByText('Loading what is needed.')).toBeTruthy();
    expect(screen.getByText('They are never shown on your profile.')).toBeTruthy();
    jest.useRealTimers();
  });

  it('requirements failed: what failed and Try again', async () => {
    serve({
      'GET /verification/requirements': () => Promise.reject(new NetworkError('r', false)),
      'GET /professionals/me/verification': ok(BASE_STATUS),
    });
    show(<VerificationDocuments />);
    expect(await screen.findByText("We couldn't load what is needed.")).toBeTruthy();
    serve(standard());
    await press('Try again');
    expect(await screen.findByText('Government photo ID')).toBeTruthy();
  });

  it('source sheet, library, uploading at full size, then Ready with Replace and Remove', async () => {
    serve(standard());
    let finish: (v: unknown) => void = () => undefined;
    mockUploadFile.mockImplementation(
      (
        _p: unknown,
        _purpose: string,
        opts: {
          onPhase?: (p: string) => void;
          onProgress?: (n: number) => void;
          onCreated?: (i: string) => void;
          fullSize?: boolean;
        },
      ) => {
        expect(opts.fullSize).toBe(true);
        opts.onPhase?.('uploading');
        opts.onCreated?.(id(701));
        opts.onProgress?.(0.42);
        return new Promise((r) => {
          finish = r;
        });
      },
    );
    mockPoll.mockResolvedValue('ready');
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await act(async () => {
      fireEvent.press(slot('Government photo ID').getByRole('button', { name: 'Upload' }));
      await Promise.resolve();
    });
    expect(screen.getByText('Add your photo ID')).toBeTruthy();
    expect(
      screen.getByText(
        'A clear photo of the whole document, all four corners in view. JPEG, PNG, HEIC or WebP under 15 MB.',
      ),
    ).toBeTruthy();
    mockPick.mockResolvedValueOnce(picked());
    await press('Choose from photos');
    expect(mockPick).toHaveBeenCalledWith('library');
    expect(slot('Government photo ID').getAllByText('Uploading 42%').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    await act(async () => {
      finish({ fileId: id(701), prepared: { size: 1_887_437 }, status: {} });
      await Promise.resolve();
    });
    await flush();
    expect(slot('Government photo ID').getByText('Ready')).toBeTruthy();
    expect(screen.getByText('Photo ID, 1 photo')).toBeTruthy();
    expect(screen.getByText(/Ready to submit/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add another photo' })).toBeTruthy();
    expect(
      screen.queryByText(
        'If you use Aadhaar, upload a masked copy that shows only the last 4 digits.',
      ),
    ).toBeNull();
    expect(screen.getByText('Add the business proof and 2 references to submit.')).toBeTruthy();
  });

  it('the first "Take a photo" shows the guidance (photo ID line), then camera denied inside the slot', async () => {
    serve(standard());
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await act(async () => {
      fireEvent.press(slot('Government photo ID').getByRole('button', { name: 'Upload' }));
      await Promise.resolve();
    });
    await press('Take a photo');
    expect(screen.getByText('Take a clear photo')).toBeTruthy();
    expect(screen.getByText('Place the document on a flat, plain surface.')).toBeTruthy();
    expect(
      screen.getByText(
        'If you use Aadhaar, upload a masked Aadhaar that shows only the last 4 digits.',
      ),
    ).toBeTruthy();
    mockPick.mockResolvedValueOnce('denied');
    await press('Open camera');
    expect(mockPick).toHaveBeenCalledWith('camera');
    expect(screen.getByText('Camera access is off')).toBeTruthy();
    expect(
      screen.getByText(
        'Allow camera access in settings to take a photo, or choose a photo you already have.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open settings' })).toBeTruthy();
  });

  it('after capture the review sheet asks "Can you read everything?"; Use this photo uploads it', async () => {
    serve(standard());
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await act(async () => {
      fireEvent.press(slot('Government photo ID').getByRole('button', { name: 'Upload' }));
      await Promise.resolve();
    });
    await press('Take a photo');
    mockPick.mockResolvedValueOnce(picked());
    await press('Open camera');
    expect(screen.getByText('Can you read everything?')).toBeTruthy();
    expect(screen.getByText('All four corners visible. No blur or glare.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retake' })).toBeTruthy();
    await press('Use this photo');
    expect(slot('Government photo ID').getByText('Ready')).toBeTruthy();
  });

  it('file type or size refused on the phone: nothing is sent', async () => {
    serve(standard());
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    mockPick.mockResolvedValueOnce(picked({ mimeType: 'image/gif' }));
    await act(async () => {
      fireEvent.press(slot('Government photo ID').getByRole('button', { name: 'Upload' }));
      await Promise.resolve();
    });
    await press('Choose from photos');
    expect(screen.getByText('Choose a photo (JPEG, PNG, HEIC or WebP) under 15 MB.')).toBeTruthy();
    expect(mockUploadFile).not.toHaveBeenCalled();
  });

  it('upload failed keeps "Not added" and offers Try again; not accepted offers Upload another', async () => {
    serve(standard());
    mockUploadFile.mockRejectedValueOnce(new NetworkError('r', false));
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await addFromLibrary('Government photo ID');
    expect(screen.getByText('Upload failed')).toBeTruthy();
    expect(slot('Government photo ID').getByText('Not added')).toBeTruthy();
    uploadsSucceed('blocked');
    await press('Try again');
    expect(slot('Government photo ID').getByText('Not accepted')).toBeTruthy();
    expect(
      screen.getByText('This file could not be accepted. Take a clear photo of the document.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload another' })).toBeTruthy();
  });

  it('business proof: the kind first, then the number field by rule, upper case, format and Aadhaar refusal', async () => {
    serve(standard());
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    fireEvent.press(screen.getByRole('radio', { name: 'Udyam registration' }));
    expect(screen.getByLabelText('Udyam registration number')).toBeTruthy();
    expect(screen.queryByText('Choose the document first.')).toBeNull();
    fireEvent.press(screen.getByRole('radio', { name: 'GST certificate' }));
    const field = screen.getByLabelText('GSTIN');
    expect(screen.getByText('Stored encrypted. Never shown on your profile.')).toBeTruthy();
    fireEvent.changeText(field, '06abcde1234');
    expect(screen.getByLabelText('GSTIN').props.value).toBe('06ABCDE1234');
    fireEvent(screen.getByLabelText('GSTIN'), 'blur');
    expect(screen.getByText('Check the number format.')).toBeTruthy();
    expect(screen.getByText('Check the GSTIN to submit.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('GSTIN'), '1234 5678 9012');
    fireEvent(screen.getByLabelText('GSTIN'), 'blur');
    expect(
      screen.getByText("An Aadhaar number can't be used here. Enter the number on this document."),
    ).toBeTruthy();
    expect(screen.getByLabelText('GSTIN').props.value).toBe('');
  });

  it('references: validated on blur, the reason names the reference numbers', async () => {
    serve(standard());
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await fillReferences(['98101', '9810100002']);
    expect(screen.getByText('Enter a 10-digit Indian mobile number.')).toBeTruthy();
    expect(screen.getByText('Fix the reference numbers to submit.')).toBeTruthy();
    const mobiles = screen.getAllByLabelText(/^Mobile number/);
    fireEvent.changeText(mobiles[0]!, '9810100002');
    fireEvent(mobiles[0]!, 'blur');
    fireEvent(mobiles[1]!, 'blur');
    expect(screen.getByText('Give two different references.')).toBeTruthy();
  });

  it('keyboard open on a reference field hides the action bar', async () => {
    const listeners: Record<string, () => void> = {};
    const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation((event, cb) => {
      listeners[event] = () => cb({} as never);
      return { remove: () => undefined } as never;
    });
    serve(standard());
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeTruthy();
    act(() => listeners.keyboardDidShow?.());
    expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
    act(() => listeners.keyboardDidHide?.());
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeTruthy();
    spy.mockRestore();
  });

  it('ready to submit: onboarding sends the case, saves P-07 and continues to P-07 with the toast', async () => {
    serve({
      ...standard(),
      'POST /professionals/me/verification': ok({
        ...BASE_STATUS,
        verification_status: 'pending',
        current_case: caseOf(),
      }),
      'PATCH /professionals/me': ok({ professional: {}, review_required: false }),
    });
    uploadsSucceed();
    show(<VerificationStep />);
    await screen.findByText('Government photo ID');
    await readyForm();
    expect(screen.queryByText(/to submit\.$/)).toBeNull();
    const submit = screen.getByRole('button', { name: 'Submit for review' });
    expect(submit.props.accessibilityState).toMatchObject({ disabled: false });
    await press('Submit for review');
    await flush();
    const post = mockRequest.mock.calls.find(
      ([p, o]) => p === '/professionals/me/verification' && o?.method === 'POST',
    );
    expect(post?.[1]?.idempotencyKey).toEqual(expect.any(String));
    expect(post?.[1]?.body).toEqual({
      documents: [
        { slot: 'photo_id', doc_type: 'gov_photo_id', file_id: id(701) },
        {
          slot: 'business_proof',
          doc_type: 'gst_certificate',
          file_id: id(702),
          id_number: '06ABCDE1234F1Z5',
        },
      ],
      references: [
        { name: 'Anita Mehra', phone: '+919810100001', relation: 'Client, kitchen and wardrobes' },
        { name: 'Vikram Sethi', phone: '+919810100002', relation: 'Client, kitchen and wardrobes' },
      ],
    });
    const patch = mockRequest.mock.calls.find(
      ([p, o]) => p === '/professionals/me' && o?.method === 'PATCH',
    );
    expect(patch?.[1]?.body).toEqual({ onboarding_step: 'P-07' });
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/preview');
    expect(screen.getByText('Submitted. We usually review within 24 hours.')).toBeTruthy();
    expect(await SecureStore.getItemAsync('tatva.pro.p06-draft')).toBeNull();
  });

  it('success outside onboarding replaces P-06 with P-11', async () => {
    serve({
      ...standard(),
      'POST /professionals/me/verification': ok({
        ...BASE_STATUS,
        verification_status: 'pending',
        current_case: caseOf(),
      }),
    });
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await readyForm();
    await press('Submit for review');
    expect(mockReplace).toHaveBeenCalledWith('/pro/verification');
  });

  it('submit failed: files and typing stay, the primary reads Try again and resends the same key', async () => {
    let calls = 0;
    serve({
      ...standard(),
      'POST /professionals/me/verification': () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new NetworkError('r', true))
          : Promise.resolve({
              ...BASE_STATUS,
              verification_status: 'pending',
              current_case: caseOf(),
            });
      },
    });
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await readyForm();
    await press('Submit for review');
    expect(
      screen.getByText("We couldn't send your documents. Nothing was submitted. Try again."),
    ).toBeTruthy();
    expect(screen.getAllByLabelText('Name')[0]!.props.value).toBe('Anita Mehra');
    await press('Try again');
    const keys = mockRequest.mock.calls
      .filter(([p, o]) => p === '/professionals/me/verification' && o?.method === 'POST')
      .map(([, o]) => o?.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('too many attempts: the minutes from the server, nothing lost', async () => {
    serve({
      ...standard(),
      'POST /professionals/me/verification': () =>
        apiError('RATE_LIMITED', 429, { retry_after_s: 840 }),
    });
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await readyForm();
    await press('Submit for review');
    expect(screen.getByText('Too many attempts. Try again in 14 minutes.')).toBeTruthy();
    expect(screen.getByText('You can submit again in 14 minutes.')).toBeTruthy();
  });

  it('the server refuses the own number; the field says so', async () => {
    serve({
      ...standard(),
      'POST /professionals/me/verification': () =>
        apiError('VALIDATION_FAILED', 400, {
          fields: [{ path: 'references.1.phone', rule: 'own_number' }],
        }),
    });
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await readyForm();
    await press('Submit for review');
    expect(screen.getByText("A reference can't be your own number.")).toBeTruthy();
    expect(screen.getByText('Fix the reference numbers to submit.')).toBeTruthy();
  });

  it('missing at submit: the summary names each gap and the rows are outlined', async () => {
    serve({
      ...standard(),
      'POST /professionals/me/verification': () =>
        apiError('MISSING_DOCUMENTS', 422, {
          slots: ['business_proof'],
          references_missing: 1,
          first_project: false,
        }),
    });
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await readyForm();
    await press('Submit for review');
    expect(
      screen.getByText('Add these before you submit: Business proof, Reference 2.'),
    ).toBeTruthy();
    expect(screen.getByText('2 things are missing.')).toBeTruthy();
  });

  it('offline: uploads and Submit off with one reason, typed references kept', async () => {
    serve(standard());
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    fireEvent.changeText(screen.getAllByLabelText('Name')[0]!, 'Anita Mehra');
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    expect(screen.getByText('Connect to the internet to upload documents.')).toBeTruthy();
    expect(
      slot('Government photo ID').getByRole('button', { name: 'Upload' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(screen.getAllByLabelText('Name')[0]!.props.value).toBe('Anita Mehra');
  });

  it('draft restored on the same phone within 24 hours: files return as Ready, nothing typed', async () => {
    await SecureStore.setItemAsync(
      'tatva.pro.p06-draft',
      JSON.stringify({
        owner: OWNER,
        savedAt: Date.now() - 60_000,
        slots: {
          photo_id: { docType: 'gov_photo_id', photos: [{ fileId: id(801), size: 1_000_000 }] },
          business_proof: {
            docType: 'gst_certificate',
            photos: [{ fileId: id(802), size: 1_000_000 }],
          },
        },
      }),
    );
    serve(standard());
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await flush();
    expect(slot('Government photo ID').getByText('Ready')).toBeTruthy();
    expect(slot('Business proof').getByText('Ready')).toBeTruthy();
    expect(screen.getByText('Add the GSTIN and 2 references to submit.')).toBeTruthy();
    expect(screen.getAllByLabelText('Name')[0]!.props.value).toBe('');
  });

  it('draft expired after 24 hours: the slots say the upload expired', async () => {
    await SecureStore.setItemAsync(
      'tatva.pro.p06-draft',
      JSON.stringify({
        owner: OWNER,
        savedAt: Date.now() - DRAFT_TTL_MS - 1,
        slots: { photo_id: { docType: 'gov_photo_id', photos: [{ fileId: id(801), size: 1 }] } },
      }),
    );
    serve(standard());
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await flush();
    expect(
      slot('Government photo ID').getByText('This upload expired. Upload again.'),
    ).toBeTruthy();
    expect(slot('Government photo ID').getByText('Not added')).toBeTruthy();
  });

  it('case already in review: read-only, Sent dates, the number never shown back, one way out', async () => {
    serve(standard({ ...BASE_STATUS, verification_status: 'pending', current_case: caseOf() }));
    show(<VerificationDocuments />);
    expect(await screen.findByText('Your documents are already with our team.')).toBeTruthy();
    expect(screen.getAllByText('Sent Thu 1 Oct 2026')).toHaveLength(2);
    expect(screen.getAllByText('In review')).toHaveLength(2);
    expect(screen.getByLabelText('GSTIN').props.value).toBe('Saved. Not shown again.');
    expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload' })).toBeNull();
    await press('View status');
    expect(mockPush).toHaveBeenCalledWith('/pro/verification');
  });

  it('nothing to resubmit: accepted rows are locked', async () => {
    mockParams = { mode: 'resubmit' };
    serve(
      standard({
        ...BASE_STATUS,
        verification_status: 'verified',
        current_case: caseOf({
          status: 'verified',
          documents: [doc(1, { status: 'accepted' }), doc(2, { status: 'accepted' })],
        }),
      }),
    );
    show(<VerificationDocuments />);
    expect(await screen.findByText('There is nothing to resubmit right now.')).toBeTruthy();
    expect(screen.getByText('We need a bit more')).toBeTruthy();
    expect(screen.getByText('Business proof: GST certificate')).toBeTruthy();
    expect(screen.getAllByText('Accepted')).toHaveLength(2);
  });

  it('onboarding with a case already decided or open: Continue saves P-07 and opens P-07 (D-P7-126)', async () => {
    serve({
      ...standard({
        ...BASE_STATUS,
        verification_status: 'verified',
        current_case: caseOf({
          status: 'verified',
          documents: [doc(1, { status: 'accepted' }), doc(2, { status: 'accepted' })],
        }),
      }),
      'PATCH /professionals/me': ok({ professional: {}, review_required: false }),
    });
    show(<VerificationStep />);
    expect(await screen.findByText('There is nothing to resubmit right now.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
    await press('Continue');
    await flush();
    const patch = mockRequest.mock.calls.find(
      ([p, o]) => p === '/professionals/me' && o?.method === 'PATCH',
    );
    expect(patch?.[1]?.body).toEqual({ onboarding_step: 'P-07' });
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/preview');
  });

  it('onboarding with a case in review: the read-only frame offers Continue too', async () => {
    serve(standard({ ...BASE_STATUS, verification_status: 'pending', current_case: caseOf() }));
    show(<VerificationStep />);
    expect(await screen.findByText('Your documents are already with our team.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
  });

  it('resubmit mode: only flagged items open, with reason and note; Send for review sends only them', async () => {
    const note = 'The lower half of the certificate is cut off. Please include the full page.';
    serve({
      ...standard({
        ...BASE_STATUS,
        verification_status: 'needs_more',
        current_case: caseOf({
          status: 'needs_more',
          decided_at: FRI,
          documents: [
            doc(1, { status: 'accepted', decided_at: FRI }),
            doc(2, {
              status: 'needs_more',
              reason_code: 'document_unreadable',
              note,
              decided_at: FRI,
            }),
          ],
          references: [
            ref(0, { status: 'confirmed' }),
            ref(1, { status: 'unreachable', needs_replacement: true, name: null }),
          ],
        }),
      }),
      'POST /professionals/me/verification/documents': ok({
        ...BASE_STATUS,
        verification_status: 'pending',
      }),
    });
    uploadsSucceed();
    show(<VerificationDocuments />);
    expect(await screen.findByText('We need a bit more')).toBeTruthy();
    expect(
      screen.getByText('Send only what was asked for. Everything already accepted stays as it is.'),
    ).toBeTruthy();
    expect(slot('Business proof: GST certificate').getByText('Needs a new copy')).toBeTruthy();
    expect(
      screen.getByText(
        'We could not read this document. Upload a clear photo showing all four corners.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(`"${note}"`)).toBeTruthy();
    expect(slot('Government photo ID').getByText('Accepted')).toBeTruthy();
    expect(slot('Reference 1').getByText('Accepted')).toBeTruthy();
    expect(
      screen.getByText(
        'We could not reach one of your references. Check the number or give another reference.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Anita Mehra')).toBeNull();
    expect(screen.getByText('Add the new copy and the reference to send.')).toBeTruthy();
    await addFromLibrary('Business proof: GST certificate', 'Upload again');
    fireEvent.changeText(screen.getByLabelText('GSTIN'), '06ABCDE1234F1Z5');
    fireEvent.changeText(screen.getByLabelText('Name'), 'Rohit Bansal');
    fireEvent.changeText(screen.getByLabelText(/^Mobile number/), '9810100003');
    fireEvent.changeText(
      screen.getByLabelText('How do they know your work?'),
      'Client, villa in Sector 54',
    );
    await flush();
    await press('Send for review');
    const post = mockRequest.mock.calls.find(
      ([p]) => p === '/professionals/me/verification/documents',
    );
    expect(post?.[1]?.body).toEqual({
      documents: [
        { replaces_document_id: id(502), file_id: id(701), id_number: '06ABCDE1234F1Z5' },
      ],
      references: [
        {
          replaces_index: 1,
          name: 'Rohit Bansal',
          phone: '+919810100003',
          relation: 'Client, villa in Sector 54',
        },
      ],
    });
    expect(mockReplace).toHaveBeenCalledWith('/pro/verification');
    expect(screen.getByText('Sent for review')).toBeTruthy();
  });

  it('submit again after Not approved: empty slots and the last reason', async () => {
    serve(
      standard({
        ...BASE_STATUS,
        verification_status: 'rejected',
        current_case: caseOf({
          status: 'rejected',
          decided_at: SAT,
          decision_reason_code: 'document_mismatch',
        }),
      }),
    );
    show(<VerificationDocuments />);
    expect(
      await screen.findByText(
        "Last time we couldn't verify you: the details on this document do not match your profile.",
      ),
    ).toBeTruthy();
    expect(slot('Government photo ID').getByText('Not added')).toBeTruthy();
    expect(screen.getAllByLabelText('Name')[0]!.props.value).toBe('');
  });

  it('three-slot variant: a third requirement is one more panel', async () => {
    serve(
      standard(BASE_STATUS, {
        ...REQ,
        slots: [
          ...REQ.slots,
          {
            slot: 'work_address_proof',
            required: 'always',
            required_for_me: true,
            documents: [
              { doc_type: 'gov_photo_id', accepts_id_number: false, id_number_rule: null },
            ],
          },
        ],
      }),
    );
    show(<VerificationDocuments />);
    expect(await screen.findByText('Work address proof')).toBeTruthy();
    expect(screen.getByText('Add 3 documents and 2 references to submit.')).toBeTruthy();
  });

  it('architect: the registration number row, added or missing with the link to P-12', async () => {
    serve(
      standard(BASE_STATUS, {
        ...REQ,
        coa: { required_for_category_ids: [id(4)], required_for_me: true, number_on_profile: true },
      }),
    );
    const view = show(<VerificationDocuments />);
    expect(await screen.findByText('Council of Architecture registration number')).toBeTruthy();
    expect(screen.getByText('Added')).toBeTruthy();
    await press('Edit Council of Architecture registration number');
    expect(mockPush).toHaveBeenCalledWith('/pro/profile');
    view.unmount();
    serve(
      standard(BASE_STATUS, {
        ...REQ,
        coa: {
          required_for_category_ids: [id(4)],
          required_for_me: true,
          number_on_profile: false,
        },
      }),
    );
    show(<VerificationDocuments />);
    expect(
      await screen.findByText('Add your Council of Architecture registration number.'),
    ).toBeTruthy();
    expect(screen.getByText('It is part of your profile, so it is added there.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add it in your profile' })).toBeTruthy();
    expect(screen.getByText('Add your registration number to submit.')).toBeTruthy();
  });

  it('remove document asks first, Cancel takes the focus; Remove photo deletes the file', async () => {
    serve(standard());
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await addFromLibrary('Government photo ID');
    await press('Remove');
    expect(screen.getByText('Remove this photo?')).toBeTruthy();
    expect(
      screen.getByText(
        'Your photo ID will be removed from this phone and from Tatva. You can upload another at any time.',
      ),
    ).toBeTruthy();
    await press('Remove photo');
    expect(mockRequest).toHaveBeenCalledWith(
      `/files/${id(701)}`,
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(slot('Government photo ID').getByText('Not added')).toBeTruthy();
  });

  it('changing the document kind after upload asks first', async () => {
    serve(standard());
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    fireEvent.press(screen.getByRole('radio', { name: 'GST certificate' }));
    await addFromLibrary('Business proof');
    fireEvent.press(screen.getByRole('radio', { name: 'Udyam registration' }));
    expect(screen.getByText('Replace the GST certificate?')).toBeTruthy();
    expect(
      screen.getByText(
        'Choosing Udyam registration removes the photo and number you added for the GST certificate.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep GST certificate' })).toBeTruthy();
    await press('Replace', screen.getAllByRole('button', { name: 'Replace' }).length - 1);
    expect(screen.getByLabelText('Udyam registration number')).toBeTruthy();
    expect(slot('Business proof').getByText('Not added')).toBeTruthy();
  });

  it('leaving while uploading asks first; Leave continues to P-07 in onboarding', async () => {
    serve(standard());
    mockUploadFile.mockImplementation(
      (_p: unknown, _x: string, o: { onPhase?: (p: string) => void }) => {
        o.onPhase?.('uploading');
        return new Promise(() => undefined);
      },
    );
    show(<VerificationStep />);
    await screen.findByText('Government photo ID');
    await addFromLibrary('Government photo ID');
    // Back with an upload running asks first.
    const e = { preventDefault: jest.fn(), data: { action: {} } };
    act(() => mockBeforeRemove?.(e));
    expect(e.preventDefault).toHaveBeenCalled();
    await press('Stay and finish');
    await press('Finish later');
    expect(screen.getByText('Uploads in progress will stop')).toBeTruthy();
    expect(
      screen.getByText(
        'One file is still uploading. If you leave now you will need to upload it again.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stay and finish' })).toBeTruthy();
    await press('Leave');
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/preview');
  });

  it("owner's own view: the thumbnail opens the photo with the privacy caption", async () => {
    serve(standard());
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await addFromLibrary('Government photo ID');
    await press('Open Photo ID, 1 photo');
    expect(screen.getByText("Only you and Tatva's verification team can open this.")).toBeTruthy();
  });

  it('active role is homeowner: the switch card instead of the screen', async () => {
    mockActiveRole = 'homeowner';
    serve(standard());
    show(<VerificationDocuments />);
    expect(await screen.findByText('This is part of your professional space')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Switch to professional' })).toBeTruthy();
    expect(screen.queryByText('Government photo ID')).toBeNull();
  });
});

describe('P-11 verification status', () => {
  const statusRoutes = (view: VerificationStatusView, pro: Record<string, unknown> = {}) => ({
    'GET /professionals/me/verification': ok(view),
    'GET /verification/requirements': ok(REQ),
    'GET /professionals/me': ok({ pending_changes: {}, ...pro }),
  });

  it('not started: the empty state with one action', async () => {
    serve(statusRoutes(BASE_STATUS));
    show(<VerificationStatus />);
    expect(await screen.findByText("You haven't submitted documents yet.")).toBeTruthy();
    expect(
      screen.getByText('Homeowners can only find and message verified professionals.'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Your documents are stored privately. Only Tatva's verification team can open them.",
      ),
    ).toBeTruthy();
    await press('Submit documents');
    expect(mockPush).toHaveBeenCalledWith('/pro/verification/documents');
  });

  it('in review: one calm statement, every item In review, the history and no action', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'pending',
        current_case: caseOf(),
        history: [{ kind: 'submitted', at: THU }],
      }),
    );
    show(<VerificationStatus />);
    expect(await screen.findByText("We're checking your documents.")).toBeTruthy();
    expect(
      screen.getByText("We usually review within 24 hours. We'll notify you when it's done."),
    ).toBeTruthy();
    expect(screen.getByText('Submitted Thu 1 Oct 2026')).toBeTruthy();
    expect(screen.getByText('What you sent')).toBeTruthy();
    expect(screen.getByText('Business proof: GST certificate')).toBeTruthy();
    expect(screen.getAllByText('In review').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText('2 references added')).toBeTruthy();
    expect(screen.getByLabelText('Submitted, Thu 1 Oct 2026, done')).toBeTruthy();
    expect(
      screen.getByLabelText('In review, We usually review within 24 hours., current'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Contact support' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Upload again' })).toBeNull();
  });

  it('arrived after resubmitting: back to In review, the history keeps both steps', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'pending',
        current_case: caseOf(),
        history: [
          { kind: 'submitted', at: THU },
          { kind: 'needs_more', at: FRI },
          { kind: 'resubmitted', at: FRI },
        ],
      }),
    );
    show(<VerificationStatus />);
    expect(await screen.findByText('Sent for review Fri 2 Oct 2026')).toBeTruthy();
    expect(screen.getByLabelText('Needs more from you, Fri 2 Oct 2026, done')).toBeTruthy();
    expect(screen.getByLabelText('Sent for review, Fri 2 Oct 2026, done')).toBeTruthy();
  });

  it('needs more, one item: reason and note first, accepted items after, Upload again opens resubmit', async () => {
    const note = 'The lower half of the certificate is cut off. Please include the full page.';
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'needs_more',
        current_case: caseOf({
          status: 'needs_more',
          decided_at: FRI,
          documents: [
            doc(1, { status: 'accepted', decided_at: FRI }),
            doc(2, {
              status: 'needs_more',
              reason_code: 'document_unreadable',
              note,
              decided_at: FRI,
            }),
          ],
          references: [ref(0, { status: 'confirmed' }), ref(1, { status: 'confirmed' })],
        }),
        history: [
          { kind: 'submitted', at: THU },
          { kind: 'needs_more', at: FRI },
        ],
      }),
    );
    show(<VerificationStatus />);
    expect(await screen.findByText('We need more from you.')).toBeTruthy();
    expect(
      screen.getByText(
        'One item needs a new copy. Everything else is accepted and stays as it is.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Decided Fri 2 Oct 2026')).toBeTruthy();
    expect(
      screen.getByText(
        'We could not read this document. Upload a clear photo showing all four corners.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(`"${note}"`)).toBeTruthy();
    expect(screen.getByText('Checked Fri 2 Oct 2026')).toBeTruthy();
    expect(screen.getByText('Both accepted. Checked Fri 2 Oct 2026')).toBeTruthy();
    expect(
      screen.getByText('Your documents are stored privately and never shown to homeowners.'),
    ).toBeTruthy();
    await press('Upload again');
    expect(mockPush).toHaveBeenCalledWith('/pro/verification/documents?mode=resubmit');
  });

  it('needs more before any reference call: the references are not called accepted (D-P7-129)', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'needs_more',
        current_case: caseOf({
          status: 'needs_more',
          decided_at: FRI,
          documents: [
            doc(1, {
              status: 'needs_more',
              reason_code: 'document_unreadable',
              note: null,
              decided_at: FRI,
            }),
          ],
          references: [ref(0, { status: 'pending' }), ref(1, { status: 'pending' })],
        }),
        history: [
          { kind: 'submitted', at: THU },
          { kind: 'needs_more', at: FRI },
        ],
      }),
    );
    show(<VerificationStatus />);
    expect(await screen.findByText('We need more from you.')).toBeTruthy();
    expect(screen.queryByText(/Both accepted/)).toBeNull();
    expect(screen.queryByText('Accepted')).toBeNull();
    expect(screen.getByText('Still to check')).toBeTruthy();
    expect(screen.getByText('We may call them before we decide. Nothing to do.')).toBeTruthy();
  });

  it('needs more, three items and a long note: nothing is truncated', async () => {
    const long =
      'The licence is in the name of Kumar Interiors and Decor, while your profile says Kumar Interior Works. If you trade under both names, upload the licence that shows Kumar Interior Works, or change the business name on your profile first and then send this again. Either way we only need this one item from you.';
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'needs_more',
        current_case: caseOf({
          status: 'needs_more',
          decided_at: FRI,
          documents: [
            doc(1, { status: 'needs_more', reason_code: 'document_expired' }),
            doc(2, {
              doc_type: 'trade_licence',
              status: 'needs_more',
              reason_code: 'document_mismatch',
              note: long,
            }),
          ],
          references: [
            ref(0, { status: 'confirmed' }),
            ref(1, { status: 'unreachable', needs_replacement: true }),
          ],
        }),
      }),
    );
    show(<VerificationStatus />);
    expect(
      await screen.findByText(
        'Three items need your attention. Everything else is accepted and stays as it is.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Needs your attention')).toBeTruthy();
    expect(screen.getByText('This document has expired. Upload a current one.')).toBeTruthy();
    expect(screen.getByText('Business proof: Trade licence')).toBeTruthy();
    expect(screen.getByText(`"${long}"`)).toBeTruthy();
    expect(screen.getByText('Reference: client, kitchen and wardrobes')).toBeTruthy();
    expect(screen.getByText('1 reference')).toBeTruthy();
  });

  it('verified: one success pill, what homeowners see, what changes now, what Tatva checked', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'verified',
        verified_at: SAT,
        current_case: caseOf({
          status: 'verified',
          decided_at: SAT,
          references: [ref(0, { name: null }), ref(1, { name: null })],
        }),
        facts: {
          verified_at: SAT,
          checked_doc_types: ['gov_photo_id', 'gst_certificate'],
          coa_checked_at: null,
        },
        history: [
          { kind: 'submitted', at: THU },
          { kind: 'verified', at: SAT },
        ],
      }),
    );
    show(<VerificationStatus />);
    expect(await screen.findByText('Verified on 3 Oct 2026')).toBeTruthy();
    expect(
      screen.getByText(
        'Your profile is public. Homeowners see what Tatva checked and when, never your documents.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('Government photo ID: name and photo match the profile. Checked Oct 2026.'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Business proof (GST certificate): business is registered. Checked Oct 2026.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('Two references: contacted and confirmed. Checked Oct 2026.'),
    ).toBeTruthy();
    expect(
      screen.getByText('Homeowners never see your documents, numbers or references.'),
    ).toBeTruthy();
    expect(screen.getByText('Homeowners can send you enquiries.')).toBeTruthy();
    expect(screen.getAllByText('Checked Sat 3 Oct 2026')).toHaveLength(2);
    expect(
      screen.getByText('Contacted and confirmed. Their details have been erased.'),
    ).toBeTruthy();
    await press('View public page');
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pro/preview');
  });

  it('verified, architect: the fourth fact and row', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'verified',
        verified_at: SAT,
        coa_checked_at: SAT,
        current_case: caseOf({ status: 'verified' }),
        facts: { verified_at: SAT, checked_doc_types: ['gov_photo_id'], coa_checked_at: SAT },
      }),
    );
    show(<VerificationStatus />);
    expect(
      await screen.findByText('Council of Architecture registration: checked Oct 2026.'),
    ).toBeTruthy();
    expect(screen.getByText('Council of Architecture registration')).toBeTruthy();
    expect(screen.getByText('Checked on 3 Oct 2026')).toBeTruthy();
  });

  it('verified, change under review: still Verified, the old value stays public', async () => {
    serve(
      statusRoutes(
        {
          ...BASE_STATUS,
          verification_status: 'verified',
          verified_at: SAT,
          current_case: caseOf({ kind: 're_review', documents: [], references: [] }),
          proposed_change: { field: 'business_name', submitted_at: '2026-10-13T04:30:00.000Z' },
          facts: { verified_at: SAT, checked_doc_types: ['gov_photo_id'], coa_checked_at: null },
        },
        {
          pending_changes: {
            business_name: { from: 'Kumar Interior Works', to: 'Kumar Design Studio' },
          },
        },
      ),
    );
    show(<VerificationStatus />);
    expect(await screen.findByText('Change under review')).toBeTruthy();
    expect(
      await screen.findByText(
        "Business name from 'Kumar Interior Works' to 'Kumar Design Studio'.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Your current details stay public until we decide.')).toBeTruthy();
    expect(screen.getByText('Sent Tue 13 Oct 2026')).toBeTruthy();
    expect(screen.queryByText('What changes now')).toBeNull();
  });

  it('verified again after a suspension: the history shows both dates to the owner', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'verified',
        verified_at: SAT,
        current_case: caseOf({ status: 'verified' }),
        facts: { verified_at: SAT, checked_doc_types: ['gov_photo_id'], coa_checked_at: null },
        history: [
          { kind: 'verified', at: SAT },
          { kind: 'suspended', at: '2026-10-21T04:30:00.000Z' },
          { kind: 'reinstated', at: '2026-10-26T04:30:00.000Z' },
        ],
      }),
    );
    show(<VerificationStatus />);
    expect(
      await screen.findByLabelText('Verification suspended, Wed 21 Oct 2026, needs attention'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Verified again, Mon 26 Oct 2026, done')).toBeTruthy();
  });

  it('not approved: reason, note and the next step; Submit again opens P-06', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'rejected',
        current_case: caseOf({
          status: 'rejected',
          decided_at: SAT,
          decision_reason_code: 'document_mismatch',
          decision_note: 'The GST certificate is in the name of a different business.',
          documents: [
            doc(1, { status: 'accepted', decided_at: SAT }),
            doc(2, { status: 'rejected', reason_code: 'document_mismatch' }),
          ],
        }),
      }),
    );
    show(<VerificationStatus />);
    expect(await screen.findByText('Not approved on 3 Oct 2026')).toBeTruthy();
    expect(screen.getByText('Not approved')).toBeTruthy();
    expect(
      screen.getByText(
        'The details on this document do not match your profile. Update your profile or upload a matching document.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('You can fix this and submit again.')).toBeTruthy();
    expect(
      screen.getByText('"The GST certificate is in the name of a different business."'),
    ).toBeTruthy();
    expect(screen.getByText('What we looked at')).toBeTruthy();
    expect(
      screen.getByText('The details on this document do not match your profile.'),
    ).toBeTruthy();
    expect(
      screen.getByText('Their details have been erased. You will enter references again.'),
    ).toBeTruthy();
    await press('Submit again');
    expect(mockPush).toHaveBeenCalledWith('/pro/verification/documents');
  });

  it('not approved with a document left undecided: the row is plain, never In review (D-P7-130)', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'rejected',
        current_case: caseOf({
          status: 'rejected',
          decided_at: SAT,
          decision_reason_code: 'document_mismatch',
          decision_note: null,
          documents: [doc(1, { status: 'pending' })],
        }),
      }),
    );
    show(<VerificationStatus />);
    expect(await screen.findByText('What we looked at')).toBeTruthy();
    expect(screen.getByText('Government photo ID')).toBeTruthy();
    expect(screen.queryByText('In review')).toBeNull();
  });

  it('not approved, duplicate account: Contact support is the primary', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'rejected',
        current_case: caseOf({
          status: 'rejected',
          decided_at: SAT,
          decision_reason_code: 'duplicate_account',
        }),
      }),
    );
    show(<VerificationStatus />);
    expect(
      await screen.findByText(
        'You already have a professional account on Tatva. Sign in with that account or contact support.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Submit again' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Contact support' })).toHaveLength(1);
  });

  it('suspended: the account still works, only the verification is revoked', async () => {
    serve(
      statusRoutes({
        ...BASE_STATUS,
        verification_status: 'suspended',
        revocation: { reason_code: 'fake_identity', since: '2026-10-21T04:30:00.000Z' },
        history: [{ kind: 'suspended', at: '2026-10-21T04:30:00.000Z' }],
      }),
    );
    show(<VerificationStatus />);
    expect(await screen.findByText('Verification suspended on 21 Oct 2026')).toBeTruthy();
    expect(
      screen.getByText(
        "Your profile is hidden from homeowners. Reason: an identity we could not confirm. Your existing conversations stay open, but you can't receive new enquiries.",
      ),
    ).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Contact support' })).toHaveLength(1);
  });

  it('loading skeleton after 300 ms', () => {
    jest.useFakeTimers();
    mockRequest.mockImplementation(() => new Promise(() => undefined));
    show(<VerificationStatus />);
    act(() => jest.advanceTimersByTime(400));
    expect(screen.getByLabelText('Loading your verification status')).toBeTruthy();
    jest.useRealTimers();
  });

  it('load failed: a state is never guessed, one action', async () => {
    serve({
      'GET /professionals/me/verification': () => apiError('INTERNAL', 500),
      'GET /verification/requirements': ok(REQ),
      'GET /professionals/me': ok({ pending_changes: {} }),
    });
    show(<VerificationStatus />);
    expect(await screen.findByText("We couldn't load your verification status.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('offline, cached: the last read with Last updated and the action off with its reason', async () => {
    const view: VerificationStatusView = {
      ...BASE_STATUS,
      verification_status: 'needs_more',
      current_case: caseOf({
        status: 'needs_more',
        decided_at: FRI,
        documents: [doc(2, { status: 'needs_more', reason_code: 'document_unreadable' })],
        references: [],
      }),
    };
    serve(statusRoutes(view));
    const first = show(<VerificationStatus />);
    expect(await screen.findByText('We need more from you.')).toBeTruthy();
    first.unmount();
    serve({
      'GET /professionals/me/verification': () => Promise.reject(new NetworkError('r', false)),
      'GET /verification/requirements': ok(REQ),
      'GET /professionals/me': ok({ pending_changes: {} }),
    });
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    show(<VerificationStatus />);
    expect(await screen.findByText(/^Last updated today, /)).toBeTruthy();
    expect(screen.getByText('We need more from you.')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Upload again' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(screen.getByText('Connect to the internet to upload documents.')).toBeTruthy();
  });

  it('active role is homeowner: the switch card', async () => {
    mockActiveRole = 'homeowner';
    serve(statusRoutes(BASE_STATUS));
    show(<VerificationStatus />);
    expect(await screen.findByText('This is part of your professional space')).toBeTruthy();
    expect(
      screen.getByText(
        'You are using Tatva as a homeowner. Switch to your professional role to see your verification.',
      ),
    ).toBeTruthy();
  });
});

describe('P-06 resume and the onboarding order', () => {
  it('waits for the server when a submit is already open (409): the read-only frame follows', async () => {
    let open = false;
    serve({
      'GET /verification/requirements': ok(REQ),
      'GET /professionals/me/verification': () =>
        Promise.resolve(
          open
            ? { ...BASE_STATUS, verification_status: 'pending', current_case: caseOf() }
            : BASE_STATUS,
        ),
      'POST /professionals/me/verification': () => {
        open = true;
        return apiError('VERIFICATION_OPEN', 409);
      },
    });
    uploadsSucceed();
    show(<VerificationDocuments />);
    await screen.findByText('Government photo ID');
    await readyForm();
    await press('Submit for review');
    await waitFor(() =>
      expect(screen.getByText('Your documents are already with our team.')).toBeTruthy(),
    );
  });
});
