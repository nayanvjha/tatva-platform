import { act, fireEvent, screen, within } from '@testing-library/react-native';
import type { AiRun, AiStatus, Me, RoomAnalysis } from '@tatva/contracts';
import * as RN from 'react-native';
import type * as Zod from 'zod';
import { AiHub } from '@/components/ai/AiHub';
import { RoomPhoto } from '@/components/ai/RoomPhoto';
import { RoomReading } from '@/components/ai/RoomReading';
import type * as ApiModule from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/api';
import { baseMe, emitConnection, show } from '@/lib/testing/fixtures';
import type * as UploadModule from '@/lib/upload';
import { roomRunCacheKey } from './ai';
import { resetFeatures } from './features';
import { writeCache } from './offline-cache';

// TB2.4: AI-01 "Start from a room photo", AI-02 Room photo and AI-03 Your room (sheet B01 to B03).
// One test per frame built. Tests live outside src/app so expo-router never treats them as routes.

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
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
jest.mock('expo-router', () => ({
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: (...a: unknown[]) => mockReplace(...a),
    back: jest.fn(),
    canGoBack: () => true,
  },
}));

const mockAuth = { state: { kind: 'signed_in', me: null as unknown as Me }, setMe: jest.fn() };
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
  File: class {
    name: string;
    constructor(_d: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    create() {
      mockFiles.set(this.name, '');
    }
    write(s: string) {
      mockFiles.set(this.name, s);
    }
    text() {
      return Promise.resolve(mockFiles.get(this.name) ?? '');
    }
    delete() {
      mockFiles.delete(this.name);
    }
  },
}));

const pickerFn = () => jest.fn<Promise<unknown>, unknown[]>();
const mockPicker = {
  getCameraPermissionsAsync: pickerFn(),
  requestCameraPermissionsAsync: pickerFn(),
  getMediaLibraryPermissionsAsync: pickerFn(),
  launchCameraAsync: pickerFn(),
  launchImageLibraryAsync: pickerFn(),
};
jest.mock('expo-image-picker', () => ({
  PermissionStatus: { DENIED: 'denied', GRANTED: 'granted', UNDETERMINED: 'undetermined' },
  getCameraPermissionsAsync: (...a: unknown[]) => mockPicker.getCameraPermissionsAsync(...a),
  requestCameraPermissionsAsync: (...a: unknown[]) =>
    mockPicker.requestCameraPermissionsAsync(...a),
  getMediaLibraryPermissionsAsync: (...a: unknown[]) =>
    mockPicker.getMediaLibraryPermissionsAsync(...a),
  launchCameraAsync: (...a: unknown[]) => mockPicker.launchCameraAsync(...a),
  launchImageLibraryAsync: (...a: unknown[]) => mockPicker.launchImageLibraryAsync(...a),
}));
const pickerCalls = () => Object.values(mockPicker).reduce((n, f) => n + f.mock.calls.length, 0);

type UploadOpts = UploadModule.UploadFileOptions;
const mockUpload = jest.fn<Promise<UploadModule.UploadedFile>, [unknown, string, UploadOpts?]>();
jest.mock('@/lib/upload', () => {
  const actual = jest.requireActual<typeof UploadModule>('@/lib/upload');
  return {
    ...actual,
    uploadFile: (p: unknown, purpose: string, o?: UploadOpts) => mockUpload(p, purpose, o),
  };
});

let mockWidth = 390;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 844, scale: 2, fontScale: 1 }),
}));

const mockOpenSettings = jest.spyOn(RN.Linking, 'openSettings').mockResolvedValue(undefined);

const NOTICE = '00000000-0000-4000-8000-0000000000a1';
const FILE = '00000000-0000-4000-8000-0000000000f1';
const RUN = '00000000-0000-4000-8000-0000000000r1'.replace('r', 'e');

let consentGiven = true;
const status = (over: Partial<AiStatus> = {}): AiStatus => ({
  enabled: true,
  paused: false,
  consent: {
    required: !consentGiven,
    given_at: consentGiven ? '2026-11-01T06:00:00.000Z' : null,
    notice_id: NOTICE,
    notice_version: '0.1-placeholder',
  },
  active_run_id: null,
  capabilities: { room_analysis: { enabled: true }, room_redesign: { enabled: false } },
  data_processing_regions: ['local'],
  ...over,
});

const READING: RoomAnalysis = {
  room_type: 'living',
  room_type_confidence: 'high',
  visible_furniture: ['sofa', 'coffee-table', 'tv-unit'],
  palette: ['#e8e1d5', '#7d5d2e', '#4a453e'],
  current_style: ['warm-modern'],
  lighting: ['natural-light'],
  notes: ['Natural light from one side'],
  refusal: null,
  warnings: [],
  contains_text: false,
  contains_document: false,
  flags: { injection_suspected: false },
};

const aiRun = (
  over: Partial<AiRun> = {},
  output: Record<string, unknown> | null = READING,
): AiRun => ({
  id: RUN,
  capability: 'room_analysis',
  status: 'done',
  created_at: '2026-11-04T06:00:00.000Z',
  kept_count: 0,
  cover_output_id: null,
  progress: { stage: 'storing' },
  output,
  outputs: [],
  provenance: {
    provider: 'fake',
    model_id: 'fake-vision-1',
    region: 'local',
    prompt_version: '0.0.0-skeleton',
    data_left_india: false,
  },
  error_code: null,
  finished_at: '2026-11-04T06:00:05.000Z',
  ...over,
});

type Routes = Record<string, (opts?: RequestOpts) => Promise<unknown>>;
function serve(over: Routes = {}, st: () => AiStatus = () => status()) {
  mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    const hit = Object.keys(over).find((k) => key === k || key.startsWith(k));
    if (hit) return over[hit]!(opts);
    if (key === 'GET /ai/status') return Promise.resolve(st());
    if (key === 'POST /me/consents') {
      consentGiven = true;
      return Promise.resolve({ consents: [], me: baseMe, next: null });
    }
    if (key === 'POST /ai/room-photos')
      return Promise.resolve({ file_id: FILE, result: 'ok', reasons: [] });
    if (key === 'POST /ai/room-analysis')
      return Promise.resolve(aiRun({ status: 'queued', output: null }));
    if (key.startsWith('GET /ai/runs/')) return Promise.resolve(aiRun());
    if (key.startsWith('PATCH /ai/room-analysis/')) return Promise.resolve(aiRun());
    if (key.startsWith('GET /files/')) return Promise.resolve({});
    if (key.startsWith('DELETE ')) return Promise.resolve(undefined);
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}
const calls = (method: string, prefix: string) =>
  mockRequest.mock.calls.filter(
    ([p, o]) => (o?.method ?? 'GET') === method && p.startsWith(prefix),
  );
const refused = (reason: string) => () =>
  Promise.reject(new ApiError('AI_PHOTO_REFUSED', 422, 'r', { reason }));

const flush = async (n = 10) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};

const asset = (over: Record<string, unknown> = {}) => ({
  canceled: false,
  assets: [
    {
      uri: 'file:///room.jpg',
      width: 1600,
      height: 1200,
      mimeType: 'image/jpeg',
      fileSize: 2_000_000,
      ...over,
    },
  ],
});

/** Measurements in any form; nothing on AI-03 may match (MB-9 AC-2). */
const UNIT =
  /\d+(?:[.,]\d+)?\s*(?:sq\.?\s*ft|sqft|sqm|m²|mm|cm|m|metres?|meters?|ft|feet|foot|inch(?:es)?)(?![a-z])/i;
function allText(): string[] {
  return screen.UNSAFE_getAllByType(RN.Text).map((t) => {
    const c = (t.props as { children?: unknown }).children;
    if (typeof c === 'string') return c;
    return Array.isArray(c) ? c.filter((x) => typeof x === 'string').join('') : '';
  });
}

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockUpload.mockReset();
  mockOpenSettings.mockClear();
  Object.values(mockPicker).forEach((f) => f.mockReset());
  mockPicker.getCameraPermissionsAsync.mockResolvedValue({
    granted: true,
    canAskAgain: true,
    status: 'granted',
  });
  mockPicker.requestCameraPermissionsAsync.mockResolvedValue({
    granted: true,
    canAskAgain: true,
    status: 'granted',
  });
  mockPicker.getMediaLibraryPermissionsAsync.mockResolvedValue({
    granted: true,
    canAskAgain: true,
    status: 'granted',
  });
  mockPicker.launchCameraAsync.mockResolvedValue(asset());
  mockPicker.launchImageLibraryAsync.mockResolvedValue(asset());
  mockUpload.mockImplementation((_p, _purpose, o) => {
    o?.onCreated?.(FILE);
    o?.onProgress?.(0.64);
    return Promise.resolve({
      fileId: FILE,
      prepared: {} as UploadModule.PreparedImage,
      status: {} as never,
    });
  });
  mockAuth.state = { kind: 'signed_in', me: baseMe };
  mockFiles.clear();
  consentGiven = true;
  emitConnection(true, true);
});

afterEach(() => {
  jest.useRealTimers();
});

// ---------------------------------------------------------------------------------------------
describe('AI-01 "Start from a room photo" card', () => {
  it('shows only while room_analysis is enabled, and opens AI-02', async () => {
    serve({}, () => status({ capabilities: {} }));
    const first = show(<AiHub />);
    await flush();
    expect(screen.queryByText('Start from a room photo')).toBeNull();
    first.unmount();
    serve();
    show(<AiHub />);
    await flush();
    fireEvent.press(screen.getByTestId('ai-start-room-photo'));
    expect(mockPush).toHaveBeenCalledWith('/ai/room-photo');
  });

  it('paused: the card stays and says "Paused for now"', async () => {
    serve({}, () => status({ paused: true, capabilities: { room_analysis: { enabled: false } } }));
    show(<AiHub />);
    await flush();
    const card = screen.getByTestId('ai-start-room-photo');
    expect(within(card).getByText('Paused for now')).toBeTruthy();
    expect(card).toBeDisabled();
  });

  it('offline: the card says "Needs a connection" in words', async () => {
    serve();
    show(<AiHub />);
    await flush();
    act(() => emitConnection(false, false));
    const card = screen.getByTestId('ai-start-room-photo');
    expect(within(card).getByText('Needs a connection')).toBeTruthy();
    expect(card).toBeDisabled();
  });

  it('before consent the card opens the consent sheet, not AI-02', async () => {
    consentGiven = false;
    serve();
    show(<AiHub />);
    await flush();
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    fireEvent.press(screen.getByTestId('ai-start-room-photo'));
    expect(screen.getByRole('button', { name: 'Agree and continue' })).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------
describe('AI-02 Room photo', () => {
  async function open() {
    show(<RoomPhoto />);
    await flush();
  }
  async function choose() {
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Choose from photos' }));
      await Promise.resolve();
    });
    await flush(20);
  }

  it('empty, returning: the frame, the tips and both starts; nothing asked yet', async () => {
    serve();
    await open();
    expect(screen.getByText('Photograph one room')).toBeTruthy();
    expect(
      screen.getByLabelText('Empty photo frame. Two walls and the floor in view.'),
    ).toBeTruthy();
    expect(screen.getByText('An empty room: no people in the photo')).toBeTruthy();
    expect(
      screen.getByText('JPEG, PNG, HEIC or WebP, up to 12 MB. Used only for your designs.'),
    ).toBeTruthy();
    expect(pickerCalls()).toBe(0);
  });

  it('consent comes before any permission: no picker call until "Agree and continue"', async () => {
    consentGiven = false;
    serve();
    await open();
    expect(screen.getByRole('button', { name: 'Agree and continue' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
      await Promise.resolve();
    });
    await flush();
    expect(pickerCalls()).toBe(0);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Agree and continue' }));
      await Promise.resolve();
    });
    await flush(30);
    expect(calls('POST', '/me/consents')).toHaveLength(1);
    expect(mockPicker.getCameraPermissionsAsync).toHaveBeenCalled();
    const firstPermission = mockPicker.getCameraPermissionsAsync.mock.invocationCallOrder[0]!;
    const consentCall =
      mockRequest.mock.invocationCallOrder[
        mockRequest.mock.calls.findIndex(([p]) => p === '/me/consents')
      ]!;
    expect(firstPermission).toBeGreaterThan(consentCall);
  });

  it('declined consent: "Not now" drops the start and asks nothing', async () => {
    consentGiven = false;
    serve();
    await open();
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Choose from photos' }));
      await Promise.resolve();
    });
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    await flush();
    expect(pickerCalls()).toBe(0);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('camera pre-prompt before the system prompt; "Continue" asks and opens the camera', async () => {
    mockPicker.getCameraPermissionsAsync.mockResolvedValue({
      granted: false,
      canAskAgain: true,
      status: 'undetermined',
    });
    serve();
    await open();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText('Tatva needs your camera to photograph the room.')).toBeTruthy();
    expect(mockPicker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
      await Promise.resolve();
    });
    await flush(20);
    expect(mockPicker.requestCameraPermissionsAsync).toHaveBeenCalled();
    expect(mockPicker.launchCameraAsync).toHaveBeenCalled();
  });

  it('camera denied: the photos path becomes the primary, with Open settings', async () => {
    mockPicker.getCameraPermissionsAsync.mockResolvedValue({
      granted: false,
      canAskAgain: false,
      status: 'denied',
    });
    serve();
    await open();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText(/^Camera access is off for Tatva/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose from photos' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Open settings' }));
    expect(mockOpenSettings).toHaveBeenCalled();
  });

  it('photos denied: "Take a photo" stays, with Open settings', async () => {
    mockPicker.getMediaLibraryPermissionsAsync.mockResolvedValue({
      granted: false,
      canAskAgain: false,
      status: 'denied',
    });
    serve();
    await open();
    await choose();
    expect(screen.getByText(/^Photo access is off for Tatva/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Take a photo' })).toBeTruthy();
  });

  it('both denied: one block and one primary, Open settings', async () => {
    mockPicker.getMediaLibraryPermissionsAsync.mockResolvedValue({
      granted: false,
      canAskAgain: false,
      status: 'denied',
    });
    mockPicker.getCameraPermissionsAsync.mockResolvedValue({
      granted: false,
      canAskAgain: false,
      status: 'denied',
    });
    serve();
    await open();
    await choose();
    expect(screen.getByText(/^Camera and photo access are off for Tatva/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Take a photo' })).toBeNull();
  });

  it.each([
    ['wrong file', { mimeType: 'application/pdf' }, "That file isn't a photo Tatva can read."],
    ['too large', { fileSize: 13_000_000 }, 'That photo is over 12 MB.'],
  ])('checked on the phone, nothing sent: %s', async (_n, over, title) => {
    mockPicker.launchImageLibraryAsync.mockResolvedValue(asset(over));
    serve();
    await open();
    await choose();
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText('No preview. Checked on this phone.')).toBeTruthy();
    expect(screen.getByText("This photo wasn't kept.")).toBeTruthy();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(calls('POST', '/ai/room-photos')).toHaveLength(0);
  });

  it('good: "This photo works." and "Use this photo"', async () => {
    serve();
    await open();
    await choose();
    expect(mockUpload.mock.calls[0]![1]).toBe('ai_input');
    expect(screen.getByText('This photo works.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use this photo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use a different photo' })).toBeTruthy();
  });

  it.each([
    ['too_dark', 'This photo is quite dark, so the colours may read wrong.'],
    ['blurred', 'This photo is blurred.'],
    ['too_close', 'This shows only part of the room.'],
  ])('warning from the check: %s, with "Use it anyway"', async (reason, title) => {
    serve({
      'POST /ai/room-photos': () =>
        Promise.resolve({ file_id: FILE, result: 'warn', reasons: [reason] }),
    });
    await open();
    await choose();
    expect(screen.getByText(title)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Use it anyway' }));
      await Promise.resolve();
    });
    await flush();
    expect(calls('POST', '/ai/room-analysis')[0]?.[1]?.body).toEqual({
      file_id: FILE,
      accept_warnings: true,
    });
  });

  it.each([
    ['person', "There's a person in this photo."],
    ['document', 'This looks like a document, not a room.'],
    ['not_a_room', "We couldn't find a room in this photo."],
  ])('refused by the check: %s, the photo leaves the screen', async (reason, title) => {
    serve({ 'POST /ai/room-photos': refused(reason) });
    await open();
    await choose();
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText('This photo was taken off the screen.')).toBeTruthy();
    expect(screen.queryByTestId('ai-photo-image')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use it anyway' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Choose another photo' })).toBeTruthy();
  });

  it('uploading: the stages and the real progress', async () => {
    let finish: () => void = () => undefined;
    mockUpload.mockImplementation((_p, _u, o) => {
      o?.onCreated?.(FILE);
      o?.onProgress?.(0.64);
      return new Promise((r) => {
        finish = () =>
          r({ fileId: FILE, prepared: {} as UploadModule.PreparedImage, status: {} as never });
      });
    });
    serve();
    await open();
    await choose();
    expect(screen.getByLabelText('Checking the photo, done')).toBeTruthy();
    expect(screen.getByText('Uploading 64%')).toBeTruthy();
    await act(async () => {
      finish();
      await Promise.resolve();
    });
  });

  it('stop uploading: Back asks first, the safe action first; "Stop" removes the file', async () => {
    mockUpload.mockImplementation((_p, _u, o) => {
      o?.onCreated?.(FILE);
      return new Promise(() => undefined);
    });
    serve();
    await open();
    await choose();
    fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Stop uploading?')).toBeTruthy();
    expect(screen.getByText("Your photo won't be used.")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Stop' }));
      await Promise.resolve();
    });
    await flush();
    expect(calls('DELETE', `/files/${FILE}`)).toHaveLength(1);
    expect(
      screen.getByLabelText('Empty photo frame. Two walls and the floor in view.'),
    ).toBeTruthy();
  });

  it('upload failed: says where it stopped, keeps the photo, offers Try again', async () => {
    mockUpload.mockImplementation((_p, _u, o) => {
      o?.onProgress?.(0.68);
      return Promise.reject(new NetworkError('r', false));
    });
    serve();
    await open();
    await choose();
    expect(screen.getByText('Stopped at 68%')).toBeTruthy();
    expect(screen.getByText("The photo didn't upload.")).toBeTruthy();
    expect(screen.getByTestId('ai-photo-image')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('reading the room, then AI-03 by replace', async () => {
    serve();
    await open();
    await choose();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Use this photo' }));
      await Promise.resolve();
    });
    expect(screen.getAllByText('Reading the room').length).toBeGreaterThan(0);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 2_100));
    });
    await flush();
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/ai/room/[id]',
      params: { id: RUN, file: FILE, uri: 'file:///room.jpg' },
    });
  }, 10_000);

  it('long reading: the hint and "Leave" after the wait', async () => {
    serve({ 'GET /ai/runs/': () => Promise.resolve(aiRun({ status: 'running', output: null })) });
    await open();
    await choose();
    jest.useFakeTimers();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Use this photo' }));
      await Promise.resolve();
    });
    for (let i = 0; i < 12; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(2_000);
        await Promise.resolve();
      });
      await flush();
    }
    expect(
      screen.getByText("Still reading. You can leave this screen and we'll keep going."),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Leave' }));
    expect(mockReplace).toHaveBeenCalledWith('/ai');
  });

  it('reading failed: the photo is kept and Try again reads again', async () => {
    serve({
      'POST /ai/room-analysis': () => Promise.reject(new ApiError('AI_RUN_IN_PROGRESS', 409, 'r')),
    });
    await open();
    await choose();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Use this photo' }));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText("We couldn't read this photo just now.")).toBeTruthy();
    expect(screen.getByTestId('ai-photo-image')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      await Promise.resolve();
    });
    expect(calls('POST', '/ai/room-analysis')).toHaveLength(2);
  });

  it('offline, queued; back online it uploads with a toast', async () => {
    serve();
    await open();
    act(() => emitConnection(false, false));
    await choose();
    expect(screen.getByText(/Your photo is saved on this phone/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload when online' })).toBeDisabled();
    expect(mockUpload).not.toHaveBeenCalled();
    act(() => emitConnection(true, true));
    await flush(20);
    expect(screen.getByText("You're back online. Uploading your photo.")).toBeTruthy();
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  it('portrait photo: letterboxed, never cropped, with the own-home caption', async () => {
    mockPicker.launchImageLibraryAsync.mockResolvedValue(asset({ width: 1200, height: 1600 }));
    serve();
    await open();
    await choose();
    expect((screen.getByTestId('ai-photo-image').props as { resizeMode: string }).resizeMode).toBe(
      'contain',
    );
    expect(screen.getByText('Use photos of your own home.')).toBeTruthy();
  });

  it('help sheet: four described frames, no photos', async () => {
    serve();
    await open();
    fireEvent.press(screen.getByRole('button', { name: 'What makes a good room photo' }));
    expect(screen.getByLabelText('People in the room: refused')).toBeTruthy();
    expect(screen.getByText('Drawn frames, never photos of people or documents.')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------
describe('AI-03 Your room', () => {
  async function open(
    run: AiRun = aiRun(),
    props: { fileId?: string; uri?: string } = { uri: 'file:///room.jpg' },
  ) {
    serve({ 'GET /ai/runs/': () => Promise.resolve(run) });
    show(<RoomReading id={RUN} {...props} />);
    await flush(20);
  }

  it('default: the reading, one AITag, the no-sizes line, and no measurement anywhere', async () => {
    await open();
    expect(screen.getByRole('header', { name: 'What we can see' })).toBeTruthy();
    expect(screen.getAllByLabelText('Made with Tatva AI')).toHaveLength(1);
    expect(screen.getByText(/We don't measure rooms, so there are no sizes here/)).toBeTruthy();
    expect(screen.getByText('Living room')).toBeTruthy();
    expect(screen.getByText('Coffee table')).toBeTruthy();
    expect(screen.getByText('#7D5D2E')).toBeTruthy();
    expect(screen.getByText('Warm modern')).toBeTruthy();
    expect(screen.getByText('Find professionals for this room')).toBeTruthy();
    expect(screen.queryByText('Natural light from one side')).toBeNull();
    expect(allText().filter((t) => UNIT.test(t))).toEqual([]);
  });

  it('"Test answer" shows beside the tag only while every region is local (D-TB-17)', async () => {
    await open();
    expect(screen.getByText('Test answer')).toBeTruthy();
    screen.unmount();
    serve({}, () => status({ data_processing_regions: ['ap-south-1'] }));
    show(<RoomReading id={RUN} />);
    await flush(20);
    expect(screen.getByLabelText('Made with Tatva AI')).toBeTruthy();
    expect(screen.queryByText('Test answer')).toBeNull();
  });

  it('EC-003: no Redesign button while nothing can start a redesign (no dead button)', async () => {
    await open();
    expect(screen.queryByRole('button', { name: 'Redesign this room' })).toBeNull();
    expect(screen.queryByText('Room designs are not switched on yet.')).toBeNull();
  });

  const moodboardStatus = () =>
    status({
      capabilities: { room_analysis: { enabled: true }, moodboard: { enabled: true } },
    });

  it('T46 follow-up: a failed moodboard start says so, not nothing', async () => {
    serve({ 'POST /ai/moodboards': () => Promise.reject(new Error('network')) }, moodboardStatus);
    show(<RoomReading id={RUN} />);
    await flush(20);
    fireEvent.press(screen.getByText('Make a moodboard from this room'));
    await flush();
    expect(screen.getByText("The moodboard didn't start. Try again.")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('T46 follow-up: a known Tatva AI refusal reads its own line, not the generic fallback', async () => {
    serve(
      {
        'POST /ai/moodboards': () =>
          Promise.reject(new ApiError('AI_DISABLED', 503, 'r', { reason: 'paused' })),
      },
      moodboardStatus,
    );
    show(<RoomReading id={RUN} />);
    await flush(20);
    fireEvent.press(screen.getByText('Make a moodboard from this room'));
    await flush();
    expect(screen.getByText(/Tatva AI is paused for now/)).toBeTruthy();
    expect(screen.queryByText("The moodboard didn't start. Try again.")).toBeNull();
  });

  it('T46 follow-up: trying again after a failed start sends a fresh request and opens it', async () => {
    let first = true;
    serve(
      {
        'POST /ai/moodboards': () => {
          if (first) {
            first = false;
            return Promise.reject(new Error('network'));
          }
          return Promise.resolve(aiRun({ capability: 'moodboard' }));
        },
      },
      moodboardStatus,
    );
    show(<RoomReading id={RUN} />);
    await flush(20);
    fireEvent.press(screen.getByText('Make a moodboard from this room'));
    await flush();
    expect(screen.getByText("The moodboard didn't start. Try again.")).toBeTruthy();
    fireEvent.press(screen.getByText('Make a moodboard from this room'));
    await flush();
    expect(calls('POST', '/ai/moodboards')).toHaveLength(2);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/moodboard/[id]',
      params: { id: RUN, room: 'living' },
    });
  });

  it('loading: skeleton rows while the reading runs, no AITag', async () => {
    await open(aiRun({ status: 'running', output: null }));
    expect(screen.getByTestId('ai-room-loading')).toBeTruthy();
    expect(screen.getAllByText('Reading the room').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('Made with Tatva AI')).toBeNull();
  });

  it('unclear photo: the room question', async () => {
    await open(
      aiRun(
        { status: 'unclear_photo' },
        { ...READING, room_type: null, room_type_confidence: 'low' },
      ),
    );
    expect(screen.getByText("We're not sure which room this is.")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Study' }));
      await Promise.resolve();
    });
    expect(calls('PATCH', `/ai/room-analysis/${RUN}`)[0]?.[1]?.body).toEqual({
      room_type: 'study',
    });
  });

  it('partial: an unclear style is named as unclear, not as an error', async () => {
    await open(aiRun({}, { ...READING, current_style: [] }));
    expect(screen.getByText('Not clear from this photo')).toBeTruthy();
  });

  it('edited by you: the note on the corrected row, and the AITag stays', async () => {
    await open(
      aiRun(
        {},
        {
          ...READING,
          user_edits: { furniture: ['sofa', 'bookshelf'], edited_at: '2026-11-04T06:10:00.000Z' },
        },
      ),
    );
    expect(screen.getByText('Edited by you')).toBeTruthy();
    expect(screen.getByText('Bookshelf')).toBeTruthy();
    expect(screen.queryByText('Coffee table')).toBeNull();
    expect(screen.getAllByLabelText('Made with Tatva AI')).toHaveLength(1);
  });

  it('removing a piece: a toast with Undo, saved after 4 s', async () => {
    await open();
    jest.useFakeTimers();
    fireEvent.press(screen.getByRole('button', { name: 'Coffee table' }));
    expect(screen.getByText('Removed Coffee table.')).toBeTruthy();
    expect(calls('PATCH', '/ai/room-analysis/')).toHaveLength(0);
    await act(async () => {
      jest.advanceTimersByTime(4_000);
      await Promise.resolve();
    });
    expect(calls('PATCH', '/ai/room-analysis/')[0]?.[1]?.body).toEqual({
      furniture: ['sofa', 'tv-unit'],
    });
  });

  it('room sheet: the room list, single select', async () => {
    await open();
    fireEvent.press(screen.getByRole('radio', { name: 'Living room' }));
    expect(screen.getByText('Which room is this?')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Pooja' }));
      await Promise.resolve();
    });
    expect(calls('PATCH', '/ai/room-analysis/')[0]?.[1]?.body).toEqual({ room_type: 'pooja' });
  });

  it('overflow: Delete asks first, then removes the reading and returns to AI-01', async () => {
    await open();
    fireEvent.press(screen.getByRole('button', { name: 'More' }));
    fireEvent.press(screen.getByText('Delete this reading'));
    expect(screen.getByText('Delete this reading?')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
      await Promise.resolve();
    });
    await flush();
    expect(calls('DELETE', `/ai/runs/${RUN}`)).toHaveLength(1);
    expect(mockReplace).toHaveBeenCalledWith('/ai');
  });

  it('reading failed: no AITag; "Tell us the room" opens manual entry', async () => {
    await open(aiRun({ status: 'failed', error_code: 'TIMED_OUT' }, null));
    expect(screen.getByText("We couldn't read this photo.")).toBeTruthy();
    expect(screen.queryByLabelText('Made with Tatva AI')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Tell us the room' }));
    expect(screen.getByText('Added by you. Nothing here was made with Tatva AI.')).toBeTruthy();
    expect(screen.queryByLabelText('Made with Tatva AI')).toBeNull();
  });

  it('blocked by content policy: no retry with the same photo', async () => {
    await open(aiRun({ status: 'blocked_policy', error_code: 'POLICY_BLOCKED' }, null));
    expect(screen.getByText("We can't read this photo.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Choose another photo' }));
    expect(mockReplace).toHaveBeenCalledWith('/ai/room-photo');
  });

  it('offline, cached: the last copy, edits wait and save when back', async () => {
    writeCache(roomRunCacheKey(RUN), aiRun());
    serve({ 'GET /ai/runs/': () => Promise.reject(new NetworkError('r', false)) });
    show(<RoomReading id={RUN} />);
    act(() => emitConnection(false, false));
    await flush(30);
    expect(screen.getByText("You can still edit; changes save when you're back.")).toBeTruthy();
    fireEvent.press(screen.getByRole('radio', { name: 'Living room' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Kitchen' }));
      await Promise.resolve();
    });
    expect(calls('PATCH', '/ai/room-analysis/')).toHaveLength(0);
    act(() => emitConnection(true, true));
    await flush();
    expect(calls('PATCH', '/ai/room-analysis/')[0]?.[1]?.body).toEqual({ room_type: 'kitchen' });
  });

  it('long furniture list: eight chips and "Show 4 more"', async () => {
    const twelve = [
      'sofa',
      'sectional',
      'armchair',
      'coffee-table',
      'side-table',
      'dining-table',
      'dining-chair',
      'bed',
      'wardrobe',
      'bookshelf',
      'tv-unit',
      'bench',
    ];
    await open(aiRun({}, { ...READING, visible_furniture: twelve }));
    expect(screen.getByText('Bed')).toBeTruthy();
    expect(screen.queryByText('Wardrobe')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Show 4 more' }));
    expect(screen.getByText('Wardrobe')).toBeTruthy();
  });

  it('photo deleted: the reading stays', async () => {
    serve({
      'GET /ai/runs/': () => Promise.resolve(aiRun()),
      'GET /files/': () => Promise.reject(new ApiError('NOT_FOUND', 404, 'r')),
    });
    show(<RoomReading id={RUN} fileId={FILE} />);
    await flush(20);
    expect(screen.getByTestId('ai-room-photo-deleted')).toBeTruthy();
    expect(screen.getByText('Living room')).toBeTruthy();
  });

  it('360 wide: the label column stacks above the chips, chips keep 44', async () => {
    mockWidth = 360;
    await open();
    const row = screen.getByTestId('ai-room-row-Visible furniture');
    const flat = [row.props.style].flat(3) as { flexDirection?: string }[];
    expect(flat.some((s) => s?.flexDirection === 'column')).toBe(true);
    const add = screen.getAllByRole('button', { name: 'Add' })[0]!;
    const addStyle = [add.props.style].flat(3) as { minHeight?: number }[];
    expect(Math.max(...addStyle.map((s) => s?.minHeight ?? 0))).toBeGreaterThanOrEqual(44);
    mockWidth = 390;
  });
});

// ---------------------------------------------------------------------------------------------
// EC-008 (home design ecosystem Prompt 008): saved rooms, more views and findings.
describe('EC-008 room photos and findings', () => {
  const SET = '00000000-0000-4000-8000-0000000000c8';
  const photoSet = (warnings: string[] = []) => ({
    id: SET,
    photos: [{ file_id: FILE, position: 0, is_main: true, width: 1600, height: 1200, warnings }],
    reading_run_id: null,
    created_at: '2026-11-15T06:00:00.000Z',
  });
  async function openPhoto() {
    show(<RoomPhoto />);
    await flush();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Choose from photos' }));
      await Promise.resolve();
    });
    await flush(20);
  }

  it('not set up: the photo is saved in a room, said plainly, and nothing is made up', async () => {
    serve({
      'POST /ai/room-photos': () =>
        Promise.reject(new ApiError('AI_DISABLED', 503, 'x', { reason: 'not_set_up' })),
      'POST /rooms/photo-sets': () => Promise.resolve(photoSet()),
    });
    await openPhoto();
    expect(screen.getByText('Your photos are saved')).toBeTruthy();
    expect(screen.getByText('More views of this room')).toBeTruthy();
    expect(calls('POST', '/rooms/photo-sets')[0]![1]!.body).toEqual({ file_ids: [FILE] });
    expect(screen.queryByRole('button', { name: 'Use this photo' })).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Done' }));
      await Promise.resolve();
    });
    expect(mockReplace).toHaveBeenCalledWith('/ai');
  });

  it('EC-009: the saved room offers "Redesign this room" while redesign is not off', async () => {
    serve({
      'POST /ai/room-photos': () =>
        Promise.reject(new ApiError('AI_DISABLED', 503, 'x', { reason: 'not_set_up' })),
      'POST /rooms/photo-sets': () => Promise.resolve(photoSet()),
      'GET /app/features': () =>
        Promise.resolve({
          flags: {
            room_upload: { state: 'on', missing: [] },
            ai_redesign: { state: 'not_set_up', missing: ['ai_key'] },
          },
        }),
    });
    await openPhoto();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: /Redesign this room/ }));
      await Promise.resolve();
    });
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/redesign/[id]',
      params: { id: 'new', set: SET },
    });
    // The feature answer is cached per launch; the next test starts without it.
    resetFeatures();
  });

  it('a saved room reads every view through the room route; low resolution is said', async () => {
    serve({
      'POST /rooms/photo-sets/': () => Promise.resolve(aiRun({ status: 'queued', output: null })),
      'POST /rooms/photo-sets': () => Promise.resolve(photoSet(['low_resolution'])),
    });
    await openPhoto();
    expect(screen.getByText('Low resolution. A sharper photo reads better.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add another view' })).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Use this photo' }));
      await Promise.resolve();
    });
    await flush();
    expect(calls('POST', `/rooms/photo-sets/${SET}/reading`)).toHaveLength(1);
    expect(calls('POST', '/ai/room-analysis')).toHaveLength(0);
  });

  it('room photos off on the server: the one-photo flow carries on unchanged', async () => {
    serve();
    await openPhoto();
    expect(screen.getByText('This photo works.')).toBeTruthy();
    expect(screen.queryByText('More views of this room')).toBeNull();
  });

  const findings = (edits: Record<string, unknown> = {}) => ({
    run_id: RUN,
    status: 'done',
    set_id: SET,
    photo_file_ids: [FILE, FILE.replace('f1', 'f2')],
    details: {
      walls_visible: 'two',
      openings: [
        { kind: 'window', confidence: 'high' },
        { kind: 'door', confidence: 'medium' },
      ],
      materials: [{ surface: 'floor', material: 'marble', confidence: 'low' }],
      furniture: [{ slug: 'sofa', confidence: 'high' }],
      lighting: [{ slug: 'natural-light', confidence: 'high' }],
    },
    edits,
    provenance: { source: 'photos', photo_count: 2, calibrated: false, measurements: 'none' },
  });
  async function openReading(over: Routes) {
    serve({ 'GET /ai/runs/': () => Promise.resolve(aiRun()), ...over });
    show(<RoomReading id={RUN} uri="file:///room.jpg" />);
    await flush(20);
  }

  it('T2-1: a read room has "Generate my design with Tatva AI" as the main action', async () => {
    await openReading({
      'GET /rooms/readings/': () => Promise.resolve(findings()),
      'GET /app/features': () =>
        Promise.resolve({
          flags: {
            ai_redesign: { state: 'on', missing: [] },
            ai_workspace: { state: 'off', missing: [] },
          },
        }),
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('reading-generate-design'));
      await Promise.resolve();
    });
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/redesign/[id]',
      params: { id: 'new', set: SET },
    });
    resetFeatures();
  });

  it('T2-1: with the workspace on, Generate opens the room as a workspace project', async () => {
    await openReading({
      'GET /rooms/readings/': () => Promise.resolve(findings()),
      'GET /app/features': () =>
        Promise.resolve({ flags: { ai_workspace: { state: 'on', missing: [] } } }),
      'POST /workspace/projects': () => Promise.resolve({ id: 'proj-1' }),
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('reading-generate-design'));
      await Promise.resolve();
    });
    await flush(10);
    expect(calls('POST', '/workspace/projects')[0]?.[1]?.body).toEqual({
      source_photo_set_id: SET,
    });
    resetFeatures();
  });

  it('findings: confidence as words, where it came from, and no measurement anywhere', async () => {
    await openReading({ 'GET /rooms/readings/': () => Promise.resolve(findings()) });
    expect(screen.getByRole('header', { name: 'What Tatva noticed' })).toBeTruthy();
    expect(screen.getByText('Two')).toBeTruthy();
    expect(screen.getByText('Window · Sure')).toBeTruthy();
    expect(screen.getByText('Door · Fairly sure')).toBeTruthy();
    expect(screen.getByText('Floor: marble · Not sure')).toBeTruthy();
    expect(screen.getByText(/Read from 2 photos\. No size yet/)).toBeTruthy();
    expect(allText().filter((t) => UNIT.test(t))).toEqual([]);
    expect(allText().some((t) => t.includes('%'))).toBe(false);
  });

  it('"Not right?" on walls saves the person’s own answer, shown as edited by you', async () => {
    await openReading({
      'GET /rooms/readings/': () => Promise.resolve(findings()),
      'PATCH /rooms/readings/': () => Promise.resolve(findings({ walls_visible: 'three' })),
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Not right? Walls in view' }));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Three' }));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Save' }));
      await Promise.resolve();
    });
    await flush();
    expect(calls('PATCH', `/rooms/readings/${RUN}`)[0]![1]!.body).toEqual({
      walls_visible: 'three',
    });
    expect(screen.getByText('Three · Edited by you')).toBeTruthy();
  });

  it('not set up: the start card still opens AI-02 while room photos are on', async () => {
    serve(
      {
        'GET /app/features': () =>
          Promise.resolve({
            flags: {
              photo_analysis: { state: 'not_set_up', missing: ['ai_key'] },
              room_upload: { state: 'on', missing: [] },
            },
          }),
      },
      () =>
        status({
          capabilities: { room_analysis: { enabled: false }, room_redesign: { enabled: false } },
        }),
    );
    show(<AiHub />);
    await flush(20);
    fireEvent.press(screen.getByTestId('ai-start-room-photo'));
    expect(mockPush).toHaveBeenCalledWith('/ai/room-photo');
  });

  it('a reading from before EC-008 shows no findings block', async () => {
    await openReading({
      'GET /rooms/readings/': () =>
        Promise.resolve({ ...findings(), details: null, provenance: null }),
    });
    expect(screen.queryByText('What Tatva noticed')).toBeNull();
  });
});
