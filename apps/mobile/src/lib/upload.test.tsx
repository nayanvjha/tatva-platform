import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ProfessionalSelf } from '@tatva/contracts';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/Overlays';
import { ProfileImage } from '@/components/ProfileImage';
import type * as ApiModule from '@/lib/api';
import { cropPixels, pickImages, refuseOnPhone, uploadFile, UploadFailed } from '@/lib/upload';

// Native modules are replaced: the pipeline logic is under test, not the platform.
const mockResize = jest.fn();
const mockCrop = jest.fn();
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: () => ({
      crop: (...a: unknown[]) => {
        mockCrop(...a);
      },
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
const mockLibrary = jest.fn<Promise<unknown>, [Record<string, unknown>?]>();
const mockCameraPermission = jest.fn<Promise<{ granted: boolean }>, []>();
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: (o: Record<string, unknown>) => mockLibrary(o),
  launchCameraAsync: (o: Record<string, unknown>) => mockLibrary(o),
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
const pro = {
  display_name: 'Rajesh Kumar',
  cover_file_id: null,
  cover_image_url: null,
} as unknown as ProfessionalSelf;
const withPhoto = {
  ...pro,
  cover_file_id: '00000000-0000-4000-8000-0000000000aa',
  cover_image_url: 'https://cdn.example/me.jpg',
} as ProfessionalSelf;
const mount = (p: ProfessionalSelf = pro, onChanged = jest.fn(), offline = false) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>
        <ProfileImage pro={p} onChanged={onChanged} offline={offline} />
      </ToastProvider>
    </SafeAreaProvider>,
  );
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

/** Picks a photo and confirms the square crop (MVP-T5), which starts the upload. */
async function choosePhoto(onChanged = jest.fn()) {
  mount(pro, onChanged);
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Choose photo' }));
    await Promise.resolve();
  });
  await act(async () => {
    fireEvent.press(await screen.findByRole('button', { name: 'Use photo' }));
    await Promise.resolve();
  });
  return onChanged;
}

beforeEach(() => {
  mockRequest.mockReset();
  mockUploadAsync.mockReset();
  mockResize.mockReset();
  mockCrop.mockReset();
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
  it('no photo: initials at 96, Choose photo and Take photo, and the caption', () => {
    mount();
    expect(screen.getByLabelText('Rajesh Kumar')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose photo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Take photo' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(
      screen.getByText("Shown at the top of your public profile once you're verified."),
    ).toBeTruthy();
  });

  it('a photo: Change photo, Take photo and Remove, which asks first', async () => {
    serve(status());
    const onChanged = jest.fn();
    mount(withPhoto, onChanged);
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText('Remove your profile photo?')).toBeTruthy();
    expect(screen.getByText('Your profile will show your initials.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Keep' }));
    expect(mockRequest).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Remove' }));
    await act(async () => {
      fireEvent.press(screen.getAllByRole('button', { name: 'Remove' }).at(-1)!);
      await Promise.resolve();
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const patch = mockRequest.mock.calls.find(([p]) => p === '/professionals/me');
    expect(patch?.[1]?.body).toEqual({ cover_file_id: null });
  });

  it('offline: the photo actions are off and the caption says why', () => {
    mount(withPhoto, jest.fn(), true);
    expect(screen.getByText('Connect to the internet to upload.')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Change photo' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });

  it('checking: the row says "Checking photo" while the worker decides', async () => {
    serve(status({ ready: false, moderation_status: 'pending', scan_status: 'pending' }));
    mockRequest.mockImplementation((path, opts) => {
      if (path.endsWith('/status')) return new Promise(() => undefined);
      if (path.endsWith('/complete'))
        return Promise.resolve(
          status({ ready: false, moderation_status: 'pending', scan_status: 'pending' }),
        );
      if (path === '/files')
        return Promise.resolve({
          file_id: FILE_ID,
          upload: {
            url: 'https://s3.example/x',
            fields: {},
            expires_at: '2026-10-03T10:00:00.000Z',
          },
        });
      return Promise.reject(new Error(`unexpected ${path} ${opts?.method ?? ''}`));
    });
    await choosePhoto();
    expect(await screen.findByText(/Checking photo/)).toBeTruthy();
    expect(screen.getByText('Profile photo')).toBeTruthy();
  });

  it('resizes, declares type, size and checksum, posts the signed fields, then sets the photo', async () => {
    serve(status());
    const onChanged = await choosePhoto();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(await screen.findByText('Saved')).toBeTruthy();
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

  it('crops to a centred square before it resizes and uploads (MVP-T5)', async () => {
    serve(status());
    mount(pro);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Choose photo' }));
      await Promise.resolve();
    });
    expect(await screen.findByText('Crop profile photo')).toBeTruthy();
    // A profile photo is always square: no shape choice, only the nudges.
    expect(screen.queryByRole('radio', { name: '4:3' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Move crop left' })).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Use photo' }));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(mockRequest.mock.calls.some(([p]) => p === '/professionals/me')).toBe(true),
    );
    expect(mockCrop).toHaveBeenCalledWith({ originX: 504, originY: 0, width: 3024, height: 3024 });
    expect(mockResize).toHaveBeenCalledWith({ width: 3000 });
  });

  it('Cancel on the crop step uploads nothing and keeps the current photo (MVP-T5)', async () => {
    mount(withPhoto);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Change photo' }));
      await Promise.resolve();
    });
    expect(await screen.findByText('Crop profile photo')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
      await Promise.resolve();
    });
    expect(screen.queryByText('Crop profile photo')).toBeNull();
    expect(mockCrop).not.toHaveBeenCalled();
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('shows a held image as held and never sets it', async () => {
    serve(status({ moderation_status: 'flagged', ready: false }));
    await choosePhoto();
    expect(await screen.findByText(/Held for review/)).toBeTruthy();
    expect(
      screen.getByText('This photo is held for review by Tatva. Your current photo stays.'),
    ).toBeTruthy();
    expect(mockRequest.mock.calls.some(([p]) => p === '/professionals/me')).toBe(false);
  });

  it('explains a blocked file', async () => {
    serve(status({ scan_status: 'blocked', exif_stripped: false, ready: false }));
    await choosePhoto();
    expect(
      await screen.findByText('This file could not be accepted. Choose a different photo.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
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
    mount();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Take photo' }));
      await Promise.resolve();
    });
    expect(await screen.findByText("Tatva can't use the camera.")).toBeTruthy();
    expect(
      screen.getByText('Allow camera access in Settings, or choose from your photos instead.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open settings' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose from photos' })).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalled();
  });
});

describe('cropPixels (MVP-T5)', () => {
  it('turns a normalised crop into whole pixels inside the photo', () => {
    expect(cropPixels({ x: 0.125, y: 0, w: 0.75, h: 1, aspect: '1:1' }, 4032, 3024)).toEqual({
      originX: 504,
      originY: 0,
      width: 3024,
      height: 3024,
    });
    // Rounding never reaches past the edge, and a crop is at least one pixel.
    expect(
      cropPixels({ x: 0.9999, y: 0.9999, w: 0.0001, h: 0.0001, aspect: '1:1' }, 100, 100),
    ).toEqual({ originX: 99, originY: 99, width: 1, height: 1 });
    expect(cropPixels({ x: 0.33335, y: 0, w: 0.66667, h: 1, aspect: '4:3' }, 1001, 751)).toEqual({
      originX: 334,
      originY: 0,
      width: 667,
      height: 751,
    });
  });
});

describe('uploadFile, pickImages and the phone checks (P6 split)', () => {
  it('runs prepare, create, transfer and complete, reporting each phase, without polling', async () => {
    serve(status({ ready: false, scan_status: 'pending', moderation_status: 'pending' }));
    const phases: string[] = [];
    const progress: number[] = [];
    const onCreated = jest.fn();
    const onPrepared = jest.fn();
    const result = await uploadFile(
      { uri: 'file:///picked.jpg', width: 1200, height: 900 },
      'portfolio',
      {
        onPhase: (p) => phases.push(p),
        onProgress: (p) => progress.push(p),
        onCreated,
        onPrepared,
      },
    );
    expect(phases).toEqual(['preparing', 'uploading', 'checking']);
    expect(progress).toEqual([600 / 1234, 1]);
    expect(onPrepared).toHaveBeenCalledWith(expect.objectContaining({ sha256: 'ab'.repeat(32) }));
    expect(onCreated).toHaveBeenCalledWith(FILE_ID);
    expect(result).toMatchObject({ fileId: FILE_ID, status: { scan_status: 'pending' } });
    expect(mockRequest.mock.calls.map(([p]) => p)).toEqual([
      '/files',
      `/files/${FILE_ID}/complete`,
    ]);
    const create = mockRequest.mock.calls[0]![1]?.body as { purpose: string };
    expect(create.purpose).toBe('portfolio');
  });

  it('a retry with prepared bytes skips preparing; a refused transfer is a transfer failure', async () => {
    serve(status());
    mockUploadAsync.mockResolvedValueOnce({ status: 403 });
    const phases: string[] = [];
    const prepared = {
      uri: 'file:///p.jpg',
      size: 10,
      sha256: 'cd'.repeat(32),
      mime: 'image/jpeg' as const,
    };
    const attempt = uploadFile({ uri: 'file:///p.jpg', width: 10, height: 10 }, 'portfolio', {
      prepared,
      onPhase: (p) => phases.push(p),
    });
    await expect(attempt).rejects.toMatchObject({ kind: 'transfer' });
    await expect(attempt).rejects.toBeInstanceOf(UploadFailed);
    expect(phases).toEqual(['uploading']);
    expect(mockResize).not.toHaveBeenCalled();
  });

  it('a duplicate found at onPrepared stops before anything is sent', async () => {
    serve(status());
    const attempt = uploadFile({ uri: 'file:///d.jpg', width: 10, height: 10 }, 'portfolio', {
      onPrepared: () => {
        throw new Error('duplicate');
      },
    });
    await expect(attempt).rejects.toThrow('duplicate');
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('refuses the wrong type and files over 15 MB on the phone', () => {
    const base = { uri: 'file:///x', width: 10, height: 10 };
    expect(refuseOnPhone({ ...base, mimeType: 'image/gif' })).toBe('wrong_type');
    expect(refuseOnPhone({ ...base, mimeType: 'image/heic', fileSize: 15_728_641 })).toBe(
      'too_large',
    );
    expect(refuseOnPhone({ ...base, mimeType: 'image/heic', fileSize: 15_728_640 })).toBeNull();
    expect(refuseOnPhone({ ...base, mimeType: 'IMAGE/PNG' })).toBeNull();
    expect(refuseOnPhone(base)).toBeNull();
  });

  it('pickImages opens the multi-select picker limited to the free places, in selection order', async () => {
    mockLibrary.mockResolvedValue({
      canceled: false,
      assets: [
        {
          uri: 'file:///a.heic',
          width: 4032,
          height: 3024,
          mimeType: 'image/heic',
          fileSize: 3_000_000,
        },
        { uri: 'file:///b.jpg', width: 3000, height: 2000 },
      ],
    });
    const result = await pickImages(6);
    expect(mockLibrary).toHaveBeenCalledWith(
      expect.objectContaining({
        allowsMultipleSelection: true,
        selectionLimit: 6,
        orderedSelection: true,
        mediaTypes: ['images'],
        exif: false,
      }),
    );
    expect(result).toEqual({
      picked: [
        {
          uri: 'file:///a.heic',
          width: 4032,
          height: 3024,
          mimeType: 'image/heic',
          fileSize: 3_000_000,
        },
        { uri: 'file:///b.jpg', width: 3000, height: 2000, mimeType: null, fileSize: null },
      ],
      dropped: 0,
    });
  });

  it('pickImages drops what the picker could not limit, and answers null when nothing is chosen', async () => {
    mockLibrary.mockResolvedValue({
      canceled: false,
      assets: [1, 2, 3].map((n) => ({ uri: `file:///${n}.jpg`, width: 10, height: 10 })),
    });
    const result = await pickImages(2);
    expect(result?.picked.map((p) => p.uri)).toEqual(['file:///1.jpg', 'file:///2.jpg']);
    expect(result?.dropped).toBe(1);
    mockLibrary.mockResolvedValue({ canceled: true, assets: [] });
    expect(await pickImages(2)).toBeNull();
    mockLibrary.mockClear();
    expect(await pickImages(0)).toBeNull();
    expect(mockLibrary).not.toHaveBeenCalled();
  });
});
