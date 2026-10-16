import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { FileStatus, ImageStage, PortfolioImage } from '@tatva/contracts';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/api';
import {
  gridPhotos,
  newlyBlocked,
  resetUploadSession,
  SLOW_AFTER_MS,
  UploadQueue,
  usePortfolioUploads,
  type QueueDeps,
  type QueueEvent,
} from '@/lib/portfolio-uploads';
import {
  UploadFailed,
  type PickedImage,
  type PreparedImage,
  type UploadFileOptions,
} from '@/lib/upload';

// The pipeline's native parts are replaced: the queue's rules are under test, not the platform.
jest.mock('@/lib/upload', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@/lib/upload');
  return {
    ...actual,
    uploadFile: jest.fn(),
    pickImages: jest.fn(),
    pickImage: jest.fn(),
  };
});
jest.mock('expo-image-manipulator', () => ({ SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: {} }));
jest.mock('expo-file-system', () => ({ UploadType: { MULTIPART: 1 }, File: class {} }));
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined }));

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const flush = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
};

const PROJECT = '00000000-0000-4000-8000-0000000000a1';
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

const picked = (n: number, over: Partial<PickedImage> = {}): PickedImage => ({
  uri: `file:///photo-${n}.jpg`,
  width: 4000,
  height: 3000,
  mimeType: 'image/jpeg',
  fileSize: 2_000_000,
  ...over,
});

const fileStatus = (fileId: string, over: Partial<FileStatus> = {}): FileStatus => ({
  file_id: fileId,
  purpose: 'portfolio',
  scan_status: 'pending',
  moderation_status: 'pending',
  exif_stripped: false,
  ready: false,
  width: null,
  height: null,
  ...over,
});

function image(
  n: number,
  stage: ImageStage = 'checking',
  over: Partial<PortfolioImage> = {},
): PortfolioImage {
  return {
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
    is_cover: n === 1,
    thumb_url: stage === 'checking' ? null : `https://store.test/thumb-${n}`,
    display_url: stage === 'checking' ? null : `https://store.test/display-${n}`,
    ...over,
  };
}

/** One upload in flight, driven by the test. */
interface Call {
  picked: PickedImage;
  opts: UploadFileOptions;
  fileId: string;
  aborted: boolean;
  /** Runs preparing, the checksum check, uploading and the file record. */
  prepare: (sha?: string) => void;
  finish: (status?: Partial<FileStatus>) => void;
  fail: (err: unknown) => void;
}

let calls: Call[];
let attach: jest.Mock<Promise<PortfolioImage>, [string, string, string]>;
let deleteFile: jest.Mock<Promise<void>, [string]>;
let events: QueueEvent[];
let ids: number;

const fakeUpload = ((p: PickedImage, _purpose: string, opts: UploadFileOptions = {}) =>
  new Promise((resolve, reject) => {
    const n = calls.length + 1;
    const call: Call = {
      picked: p,
      opts,
      fileId: uuid(0x3000 + n),
      aborted: false,
      prepare: (sha = `sha-${p.uri}`) => {
        try {
          opts.onPhase?.('preparing');
          const prepared: PreparedImage = {
            uri: `${p.uri}.prepared`,
            size: 1000,
            sha256: sha,
            mime: 'image/jpeg',
          };
          opts.onPrepared?.(prepared);
          opts.onPhase?.('uploading');
          opts.onCreated?.(call.fileId);
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      },
      finish: (status = {}) =>
        resolve({
          fileId: call.fileId,
          prepared: { uri: 'x', size: 1000, sha256: 's', mime: 'image/jpeg' },
          status: fileStatus(call.fileId, status),
        }),
      fail: (err) => reject(err instanceof Error ? err : new Error(String(err))),
    };
    opts.signal?.addEventListener('abort', () => {
      call.aborted = true;
      reject(new Error('aborted'));
    });
    calls.push(call);
  })) as QueueDeps['uploadFile'];

const made: UploadQueue[] = [];
afterEach(() => made.splice(0).forEach((q) => q.dispose()));

function makeQueue(projectKey = PROJECT) {
  const q = new UploadQueue(
    projectKey,
    {
      uploadFile: fakeUpload,
      projectId: () => Promise.resolve(PROJECT),
      attach,
      deleteFile,
      newId: () => `local-${(ids += 1)}`,
    },
    (e) => events.push(e),
  );
  made.push(q);
  return q;
}

const toasts = () => events.flatMap((e) => (e.type === 'toast' ? [e.text] : []));
const phases = (q: UploadQueue) => q.snapshot().slots.map((s) => s.phase);

beforeEach(() => {
  resetUploadSession();
  calls = [];
  events = [];
  ids = 0;
  attach = jest.fn<Promise<PortfolioImage>, [string, string, string]>((_project, fileId) =>
    Promise.resolve(
      image(Number.parseInt(fileId.slice(-4), 16) - 0x3000, 'checking', {
        file_id: fileId,
      }),
    ),
  );
  deleteFile = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
  mockRequest.mockReset();
});

describe('upload queue', () => {
  it('6 chosen: 3 run and 3 queue; each finished photo makes room for the next', async () => {
    const q = makeQueue();
    q.add([1, 2, 3, 4, 5, 6].map((n) => picked(n)));
    await flush();
    expect(calls).toHaveLength(3);
    expect(phases(q)).toEqual([
      'preparing',
      'preparing',
      'preparing',
      'queued',
      'queued',
      'queued',
    ]);
    calls.forEach((c) => c.prepare());
    expect(phases(q).slice(0, 3)).toEqual(['uploading', 'uploading', 'uploading']);
    expect(q.busy()).toBe(true);

    calls[1]!.finish();
    await flush();
    expect(attach).toHaveBeenCalledTimes(1);
    expect(attach.mock.calls[0]![0]).toBe(PROJECT);
    expect(attach.mock.calls[0]![1]).toBe(calls[1]!.fileId);
    expect(phases(q)).toEqual([
      'uploading',
      'attached',
      'uploading',
      'preparing',
      'queued',
      'queued',
    ]);
    expect(calls).toHaveLength(4);
    expect(events.filter((e) => e.type === 'attached')).toHaveLength(1);
  });

  it('attaches each file with its own Idempotency-Key', async () => {
    const q = makeQueue();
    q.add([picked(1), picked(2)]);
    await flush();
    calls.forEach((c) => {
      c.prepare();
      c.finish();
    });
    await flush();
    const keys = attach.mock.calls.map((c) => c[2]);
    expect(new Set(keys).size).toBe(2);
    expect(keys.every((k) => k.startsWith('local-'))).toBe(true);
  });

  it('a finished upload is replaced in place by its photo, keyed by the image id', async () => {
    const q = makeQueue();
    q.add([picked(1), picked(2), picked(3)]);
    await flush();
    calls.forEach((c) => c.prepare());
    calls[1]!.finish();
    await flush();
    const attachedImage = q.snapshot().slots[1]!.image!;
    const grid = gridPhotos([], q.snapshot().slots);
    expect(grid.map((p) => p.key)).toEqual(['local-1', attachedImage.id, 'local-5']);
    expect(grid[1]!.phase).toBe('checking');
    // The project read now has it as approved: the same place, drawn from the server.
    const read = {
      ...attachedImage,
      file_state: { ...attachedImage.file_state, stage: 'ready' as const },
    };
    expect(gridPhotos([read], q.snapshot().slots).map((p) => [p.key, p.phase])).toEqual([
      ['local-1', 'uploading'],
      [attachedImage.id, 'ready'],
      ['local-5', 'uploading'],
    ]);
  });

  it('a failed photo keeps its place and the others carry on; Try again makes a new file record', async () => {
    const q = makeQueue();
    q.add([picked(1), picked(2), picked(3)]);
    await flush();
    calls.forEach((c) => c.prepare());
    calls[1]!.fail(new UploadFailed('stopped', 'transfer'));
    calls[0]!.finish();
    calls[2]!.finish();
    await flush();
    expect(phases(q)).toEqual(['attached', 'failed', 'attached']);
    expect(gridPhotos([], q.snapshot().slots)[1]).toMatchObject({
      key: 'local-3',
      phase: 'failed',
    });
    // The abandoned record of the failed transfer is deleted.
    expect(deleteFile).toHaveBeenCalledWith(calls[1]!.fileId);

    q.retry('local-3');
    await flush();
    expect(calls).toHaveLength(4);
    // A new upload (new file record), reusing the prepared bytes; same place.
    expect(calls[3]!.opts.prepared?.sha256).toBe(`sha-${picked(2).uri}`);
    calls[3]!.prepare();
    calls[3]!.finish();
    await flush();
    expect(phases(q)).toEqual(['attached', 'attached', 'attached']);
    expect(attach.mock.calls[2]![1]).toBe(calls[3]!.fileId);
  });

  it('a failed attach is tried again with the same file and the same key', async () => {
    attach.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 500, 'r'));
    const q = makeQueue();
    q.add([picked(1)]);
    await flush();
    calls[0]!.prepare();
    calls[0]!.finish();
    await flush();
    expect(phases(q)).toEqual(['failed']);
    q.retry('local-1');
    await flush();
    expect(calls).toHaveLength(1);
    expect(attach).toHaveBeenCalledTimes(2);
    expect(attach.mock.calls[1]![1]).toBe(attach.mock.calls[0]![1]);
    expect(attach.mock.calls[1]![2]).toBe(attach.mock.calls[0]![2]);
    expect(phases(q)).toEqual(['attached']);
  });

  it('offline: running uploads stop, queued stay queued, nothing restarts until Try all again', async () => {
    const q = makeQueue();
    q.add([1, 2, 3, 4].map((n) => picked(n)));
    await flush();
    calls.forEach((c) => c.prepare());
    q.setOnline(false);
    await flush();
    expect(phases(q)).toEqual(['stopped', 'stopped', 'stopped', 'queued']);
    expect(calls.every((c) => c.aborted)).toBe(true);
    expect(q.snapshot().paused).toBe(true);
    expect(deleteFile).toHaveBeenCalledTimes(3);
    expect(toasts()).toEqual([]);

    q.setOnline(true);
    await flush();
    expect(calls).toHaveLength(3);
    expect(phases(q)).toEqual(['stopped', 'stopped', 'stopped', 'queued']);

    q.retryAll();
    await flush();
    expect(q.snapshot().paused).toBe(false);
    expect(calls).toHaveLength(6);
    expect(phases(q)).toEqual(['preparing', 'preparing', 'preparing', 'queued']);
  });

  it('Try again on one stopped tile restarts it and lets the queue run', async () => {
    const q = makeQueue();
    q.add([picked(1), picked(2)]);
    await flush();
    q.setOnline(false);
    q.setOnline(true);
    q.retry('local-3');
    await flush();
    expect(phases(q)).toEqual(['stopped', 'preparing']);
  });

  it('queued photos wait offline and start when the connection returns if nothing was stopped', async () => {
    const q = makeQueue();
    q.setOnline(false);
    q.add([picked(1)]);
    await flush();
    expect(calls).toHaveLength(0);
    expect(phases(q)).toEqual(['queued']);
    q.setOnline(true);
    await flush();
    expect(calls).toHaveLength(1);
  });

  it('a drop while online reads "Upload failed"; in the background it reads "Upload stopped"', async () => {
    const q = makeQueue();
    q.add([picked(1), picked(2)]);
    await flush();
    calls[0]!.fail(new NetworkError('r', false));
    await flush();
    q.setActive(false);
    calls[1]!.fail(new UploadFailed('stopped', 'transfer'));
    await flush();
    expect(phases(q)).toEqual(['failed', 'stopped']);
  });

  it('skips a photo already in this project (same checksum) with the sheet Toast', async () => {
    const q = makeQueue();
    q.add([picked(1), picked(2, { uri: 'file:///copy.jpg' })]);
    await flush();
    calls[0]!.prepare('same');
    calls[1]!.prepare('same');
    await flush();
    expect(q.snapshot().slots.map((s) => s.key)).toEqual(['local-1']);
    expect(toasts()).toEqual(['That photo is already in this project.']);
    expect(deleteFile).not.toHaveBeenCalled();

    // Remembered for the project for this app session (P-05 resume, P-14 later).
    calls[0]!.finish();
    await flush();
    const again = makeQueue();
    again.add([picked(9)]);
    await flush();
    calls[2]!.prepare('same');
    await flush();
    expect(again.snapshot().slots).toHaveLength(0);
  });

  it('cancel: the tile disappears with no Toast and the next photo starts', async () => {
    const q = makeQueue();
    q.add([1, 2, 3, 4].map((n) => picked(n)));
    await flush();
    calls[1]!.prepare();
    q.cancel('local-3');
    await flush();
    expect(q.snapshot().slots.map((s) => s.key)).toEqual(['local-1', 'local-5', 'local-7']);
    expect(calls[1]!.aborted).toBe(true);
    expect(deleteFile).toHaveBeenCalledWith(calls[1]!.fileId);
    expect(toasts()).toEqual([]);
    expect(calls).toHaveLength(4);
  });

  it('too large and wrong type are decided on the phone and never sent', async () => {
    const q = makeQueue();
    q.add([picked(1, { fileSize: 16_000_000 }), picked(2, { mimeType: 'image/gif' }), picked(3)]);
    await flush();
    expect(phases(q)).toEqual(['too_large', 'wrong_type', 'preparing']);
    expect(calls).toHaveLength(1);
    expect(gridPhotos([], q.snapshot().slots).slice(0, 2)).toEqual([
      expect.objectContaining({ phase: 'too_large', uri: null }),
      expect.objectContaining({ phase: 'wrong_type', uri: null }),
    ]);
    expect(q.remove('local-1')).toBe(true);
    expect(phases(q)).toEqual(['wrong_type', 'preparing']);
    expect(q.pendingCount()).toBe(1);
  });

  it('rate limit: the photo waits in the queue and uploads start again after the server minutes', async () => {
    jest.useFakeTimers();
    try {
      const q = makeQueue();
      q.add([picked(1), picked(2)]);
      await flush();
      calls[0]!.fail(new ApiError('RATE_LIMITED', 429, 'r', { retry_after_s: 1_420 }));
      await flush();
      expect(phases(q)[0]).toBe('queued');
      expect(q.snapshot().rateLimitMinutes).toBe(24);
      calls[1]!.prepare();
      calls[1]!.finish();
      await flush();
      expect(calls).toHaveLength(2);
      act(() => jest.advanceTimersByTime(24 * 60_000));
      await flush();
      expect(q.snapshot().rateLimitedUntil).toBeNull();
      expect(calls).toHaveLength(3);
      expect(calls[2]!.picked.uri).toBe(picked(1).uri);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a blocked file leaves the grid with the Toast; the 21st photo is refused with the limit Toast', async () => {
    attach.mockRejectedValueOnce(new ApiError('LIMIT_REACHED', 409, 'r', { limit: 20 }));
    const q = makeQueue();
    q.add([picked(1), picked(2)]);
    await flush();
    calls[0]!.prepare();
    calls[0]!.finish();
    calls[1]!.prepare();
    calls[1]!.finish({ scan_status: 'blocked' });
    await flush();
    expect(q.snapshot().slots).toHaveLength(0);
    expect([...toasts()].sort()).toEqual([
      'A project can have up to 20 photos. Remove one to add another.',
      'This file could not be accepted. Choose a different photo.',
    ]);
    expect(deleteFile).toHaveBeenCalledWith(calls[0]!.fileId);
  });

  it('a slow transfer shows the caption after 30 seconds', async () => {
    jest.useFakeTimers();
    try {
      const q = makeQueue();
      q.add([picked(1)]);
      await flush();
      calls[0]!.prepare();
      act(() => jest.advanceTimersByTime(SLOW_AFTER_MS - 1));
      expect(q.snapshot().slots[0]!.slow).toBe(false);
      act(() => jest.advanceTimersByTime(1));
      expect(q.snapshot().slots[0]!.slow).toBe(true);
      expect(gridPhotos([], q.snapshot().slots)[0]).toMatchObject({ slow: true });
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('grid photos', () => {
  it('maps every stage to its tile, leaves blocked out and keeps the project order', () => {
    const images = [
      image(1, 'ready'),
      image(2, 'waiting_for_review'),
      image(3, 'held'),
      image(4, 'removed'),
      image(5, 'blocked'),
      image(6, 'checking'),
    ];
    expect(gridPhotos(images, []).map((p) => [p.phase, p.uri ?? null, p.cover ?? false])).toEqual([
      ['ready', 'https://store.test/thumb-1', true],
      ['checking', 'https://store.test/thumb-2', false],
      ['held', 'https://store.test/thumb-3', false],
      ['removed', 'https://store.test/thumb-4', false],
      ['checking', null, false],
    ]);
  });

  it('announces each blocked photo once per app session', () => {
    const blocked = image(5, 'blocked');
    expect(newlyBlocked([image(1, 'ready'), blocked])).toEqual([blocked]);
    expect(newlyBlocked([blocked])).toEqual([]);
  });
});

describe('usePortfolioUploads', () => {
  const metrics = {
    frame: { x: 0, y: 0, width: 390, height: 844 },
    insets: { top: 0, left: 0, right: 0, bottom: 0 },
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{children}</ToastProvider>
    </SafeAreaProvider>
  );
  const netinfo = () =>
    jest.requireMock<{ __emit: (s: object) => void }>('@react-native-community/netinfo');

  it('a blocked photo is dropped with one Toast and taken out of the project', async () => {
    mockRequest.mockResolvedValue(undefined);
    const onBlockedRemoved = jest.fn();
    const images = [image(1, 'ready'), image(2, 'blocked')];
    const { result, rerender } = renderHook(
      (p: { images: PortfolioImage[] }) =>
        usePortfolioUploads({ projectId: PROJECT, images: p.images, onBlockedRemoved }),
      { wrapper, initialProps: { images } },
    );
    expect(result.current.photos.map((p) => p.key)).toEqual([images[0]!.id]);
    await waitFor(() => expect(onBlockedRemoved).toHaveBeenCalledWith(images[1]!.id));
    const deletes = mockRequest.mock.calls.filter(([, o]) => o?.method === 'DELETE');
    expect(deletes.map(([p]) => p)).toEqual([
      `/professionals/me/portfolio-projects/${PROJECT}/images/${images[1]!.id}`,
    ]);
    rerender({ images: [...images] });
    await flush();
    expect(mockRequest.mock.calls.filter(([, o]) => o?.method === 'DELETE')).toHaveLength(1);
    expect(result.current.attachedCount).toBe(1);
    expect(result.current.freeSlots).toBe(19);
  });

  it('Add is off offline, and at 20 photos', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => image(i + 1, 'ready'));
    const { result, rerender } = renderHook(
      (p: { images: PortfolioImage[] }) =>
        usePortfolioUploads({ projectId: PROJECT, images: p.images }),
      { wrapper, initialProps: { images: [image(1, 'ready')] } },
    );
    expect(result.current.addBlock).toBeNull();
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await waitFor(() => expect(result.current.addBlock).toBe('offline'));
    act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
    rerender({ images: twenty });
    await waitFor(() => expect(result.current.addBlock).toBe('limit'));
    expect(result.current.freeSlots).toBe(0);
  });

  it('chooses from the library up to the free places and says when extra photos were dropped', async () => {
    const upload = jest.requireMock<{
      pickImages: jest.Mock;
      uploadFile: jest.Mock;
    }>('@/lib/upload');
    upload.uploadFile.mockImplementation(() => new Promise(() => undefined));
    upload.pickImages.mockResolvedValue({ picked: [picked(1), picked(2)], dropped: 3 });
    const images = Array.from({ length: 18 }, (_, i) => image(i + 1, 'ready'));
    const { result } = renderHook(() => usePortfolioUploads({ projectId: PROJECT, images }), {
      wrapper,
    });
    await act(async () => {
      await result.current.chooseFromLibrary();
    });
    expect(upload.pickImages).toHaveBeenCalledWith(2);
    expect(result.current.photos).toHaveLength(20);
    expect(result.current.inFlight).toBe(2);
    expect(result.current.busy).toBe(true);
    expect(result.current.addBlock).toBe('limit');
  });
});
