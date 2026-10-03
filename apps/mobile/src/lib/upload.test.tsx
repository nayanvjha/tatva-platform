import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ProfessionalSelf } from '@tatva/contracts';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ProfileImage } from '@/components/ProfileImage';
import type * as ApiModule from '@/lib/api';

// Native modules are replaced: the pipeline logic is under test, not the platform.
const mockResize = jest.fn();
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: () => ({
      resize: (...a: unknown[]) => {
        mockResize(...a);
      },
      renderAsync: () =>
        Promise.resolve({ saveAsync: () => Promise.resolve({ uri: 'file:///out.jpg' }) }),
    }),
  },
}));
const mockUploadAsync = jest.fn<Promise<{ status: number }>, [Record<string, unknown>]>();
jest.mock('expo-file-system', () => ({
  UploadType: { MULTIPART: 1 },
  File: class {
    arrayBuffer() {
      return Promise.resolve(new Uint8Array(1234).buffer);
    }
    createUploadTask(url: string, options: Record<string, unknown>) {
      return { uploadAsync: () => mockUploadAsync({ url, ...options }) };
    }
  },
}));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  // The native module refuses anything but a typed array (found on the simulator, 3 Oct 2026).
  digest: (_: string, data: unknown) =>
    data instanceof Uint8Array
      ? Promise.resolve(new Uint8Array(32).fill(171).buffer)
      : Promise.reject(new Error('NotTypedArrayException')),
}));
const mockLibrary = jest.fn<Promise<unknown>, []>();
const mockCameraPermission = jest.fn<Promise<{ granted: boolean }>, []>();
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: () => mockLibrary(),
  launchCameraAsync: () => mockLibrary(),
  requestCameraPermissionsAsync: () => mockCameraPermission(),
}));

type RequestOpts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const FILE_ID = '00000000-0000-4000-8000-0000000000f1';
const status = (patch: Record<string, unknown> = {}) => ({
  file_id: FILE_ID,
  purpose: 'cover',
  scan_status: 'clean',
  moderation_status: 'approved',
  exif_stripped: true,
  ready: true,
  width: 1200,
  height: 900,
  ...patch,
});
const pro = { cover_file_id: null, cover_image_url: null } as unknown as ProfessionalSelf;
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

function serve(final: Record<string, unknown>) {
  mockRequest.mockImplementation((path, opts) => {
    if (path === '/files')
      return Promise.resolve({
        file_id: FILE_ID,
        upload: {
          url: 'https://s3.example/tatva-private',
          fields: { key: `incoming/${FILE_ID}`, 'Content-Type': 'image/jpeg', Policy: 'p' },
          expires_at: '2026-10-03T10:00:00.000Z',
        },
      });
    if (path.endsWith('/complete')) return Promise.resolve(final);
    if (path === '/professionals/me')
      return Promise.resolve({ professional: pro, review_required: false });
    if (opts?.method === 'DELETE') return Promise.resolve(undefined);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

async function choosePhoto(onChanged = jest.fn()) {
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ProfileImage pro={pro} onChanged={onChanged} />
    </SafeAreaProvider>,
  );
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Choose photo' }));
    await Promise.resolve();
  });
  return onChanged;
}

beforeEach(() => {
  mockRequest.mockReset();
  mockUploadAsync.mockReset();
  mockResize.mockReset();
  mockLibrary.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///picked.heic', width: 4032, height: 3024 }],
  });
  mockUploadAsync.mockImplementation((o) => {
    (o.onProgress as (p: { bytesSent: number; totalBytes: number }) => void)({
      bytesSent: 600,
      totalBytes: 1234,
    });
    return Promise.resolve({ status: 204 });
  });
});

describe('profile image upload', () => {
  it('resizes, declares type, size and checksum, posts the signed fields, then sets the cover', async () => {
    serve(status());
    const onChanged = await choosePhoto();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mockResize).toHaveBeenCalledWith({ width: 3000 });
    const create = mockRequest.mock.calls.find(([p]) => p === '/files');
    expect(create?.[1]?.body).toEqual({
      purpose: 'cover',
      mime: 'image/jpeg',
      size_bytes: 1234,
      sha256: 'ab'.repeat(32),
    });
    expect(mockUploadAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://s3.example/tatva-private',
        httpMethod: 'POST',
        fieldName: 'file',
        mimeType: 'image/jpeg',
        parameters: expect.objectContaining({ key: `incoming/${FILE_ID}` }) as unknown,
      }),
    );
    const patch = mockRequest.mock.calls.find(([p]) => p === '/professionals/me');
    expect(patch?.[1]?.body).toEqual({ cover_file_id: FILE_ID });
  });

  it('shows a held image as held and never sets it', async () => {
    serve(status({ moderation_status: 'flagged', ready: false }));
    await choosePhoto();
    expect(await screen.findByText('Held for review by Tatva')).toBeTruthy();
    expect(mockRequest.mock.calls.some(([p]) => p === '/professionals/me')).toBe(false);
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
  });

  it('explains a blocked file', async () => {
    serve(status({ scan_status: 'blocked', exif_stripped: false, ready: false }));
    await choosePhoto();
    expect(await screen.findByText('This file was blocked by our safety check')).toBeTruthy();
  });

  it('offers Try again after a failed transfer, and the retry succeeds', async () => {
    serve(status());
    mockUploadAsync.mockResolvedValueOnce({ status: 403 });
    const onChanged = await choosePhoto();
    expect(await screen.findByText(/Upload failed/)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      await Promise.resolve();
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('says why when the camera is not allowed', async () => {
    mockCameraPermission.mockResolvedValue({ granted: false });
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ProfileImage pro={pro} onChanged={jest.fn()} />
      </SafeAreaProvider>,
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Take photo' }));
      await Promise.resolve();
    });
    expect(await screen.findByText(/Allow camera access/)).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalled();
  });
});
