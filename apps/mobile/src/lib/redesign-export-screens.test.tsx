import { act, fireEvent, screen } from '@testing-library/react-native';
import type { RedesignExport, RedesignVersion, RedesignVersionList } from '@tatva/contracts';
import * as Sharing from 'expo-sharing';
import { RedesignVersions } from '@/components/ai/RedesignVersions';
import { EXPORT_POLL_MS } from '@/components/ai/RedesignExportSheet';
import type * as ApiModule from '@/lib/api';
import { show } from '@/lib/testing/fixtures';

// EC-011a download with the "Made with Tatva AI" mark (spec EC-R-11). Tests live outside src/app.

type RequestOpts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
}));
jest.mock('@/lib/session/store', () => ({
  sessionStore: { get: () => Promise.resolve('token') },
}));
const mockFiles = new Map<string, string>();
const mockDownload = jest.fn<Promise<void>, unknown[]>(() => Promise.resolve());
jest.mock('expo-file-system', () => {
  class MockFile {
    name: string;
    uri: string;
    constructor(_d: unknown, name: string) {
      this.name = name;
      this.uri = `file:///cache/${name}`;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    delete() {
      mockFiles.delete(this.name);
    }
    static downloadFileAsync(url: string, file: MockFile) {
      mockFiles.set(file.name, 'png');
      return mockDownload(url, file);
    }
  }
  return { File: MockFile, Paths: { cache: 'cache' } };
});

const PROJECT = '00000000-0000-4000-8000-0000000000d1';
const PHOTO = '00000000-0000-4000-8000-0000000000f1';
const EXPORT_ID = '00000000-0000-4000-8000-0000000000e1';
const id = (n: number) => `00000000-0000-4000-8000-00000000020${n}`;

const version = (n: number): RedesignVersion => ({
  id: id(n),
  project_id: PROJECT,
  number: n,
  kind: n === 1 ? 'original' : 'ai_redesign',
  file_id: n === 1 ? PHOTO : `00000000-0000-4000-8000-00000000030${n}`,
  original_file_id: PHOTO,
  made_with_ai: n !== 1,
  run_id: null,
  source_version_id: null,
  note: null,
  is_current: n === 2,
  created_at: '2026-11-16T06:00:00.000Z',
});

const timeline: RedesignVersionList = {
  project_id: PROJECT,
  project_title: 'Living room',
  current_version_id: id(2),
  items: [version(1), version(2)],
};

const exp = (over: Partial<RedesignExport> = {}): RedesignExport => ({
  id: EXPORT_ID,
  version_id: id(2),
  project_id: PROJECT,
  kind: 'image',
  status: 'queued',
  stage: 'queued',
  width: null,
  height: null,
  byte_size: null,
  file_name: 'Living room, version 2, Made with Tatva AI.png',
  url: null,
  url_expires_at: null,
  failure_reason: null,
  created_at: '2026-11-21T06:00:00.000Z',
  ...over,
});

const calls = (method: string, prefix: string) =>
  mockRequest.mock.calls.filter(
    ([p, o]) => (o?.method ?? 'GET') === method && p.startsWith(prefix),
  );
const flush = async (n = 10) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
  await flush();
};

/** The server: the export moves through its stages on each read, then is ready. */
function serve(steps: RedesignExport[]) {
  let read = 0;
  mockRequest.mockImplementation((path: string, opts?: RequestOpts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (key === `GET /rooms/projects/${PROJECT}/versions`) return Promise.resolve(timeline);
    if (key === `POST /rooms/versions/${id(2)}/exports`)
      return Promise.resolve(exp({ kind: (opts?.body as { kind: 'image' }).kind }));
    if (key === `GET /rooms/exports/${EXPORT_ID}`)
      return Promise.resolve(steps[Math.min(read++, steps.length - 1)]);
    if (key === `DELETE /rooms/exports/${EXPORT_ID}`) return Promise.resolve(undefined);
    return Promise.reject(new Error(`unexpected ${key}`));
  });
}

beforeEach(() => {
  mockRequest.mockReset();
  mockDownload.mockClear();
  jest.mocked(Sharing.shareAsync).mockClear();
  mockFiles.clear();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

const tick = async () => {
  await act(async () => {
    jest.advanceTimersByTime(EXPORT_POLL_MS);
    await Promise.resolve();
  });
  await flush();
};

describe('EC-R-11 download with "Made with Tatva AI" (EC-011a)', () => {
  it('offers the two downloads on a Tatva AI version only', async () => {
    serve([]);
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    expect(screen.getByRole('button', { name: 'Download this design' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download before and after' })).toBeTruthy();
    await press(/Version 1/);
    expect(screen.queryByRole('button', { name: 'Download this design' })).toBeNull();
  });

  it('shows the real steps, says the size before downloading, shares and deletes', async () => {
    serve([
      exp({ status: 'preparing', stage: 'adding_mark' }),
      exp({
        status: 'ready',
        stage: 'ready',
        width: 1600,
        height: 1200,
        byte_size: 2_400_000,
        url: 'https://files.example.test/x.png?sig=1',
        url_expires_at: '2026-11-21T06:05:00.000Z',
      }),
    ]);
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    await press('Download this design');
    expect(calls('POST', `/rooms/versions/${id(2)}/exports`)[0]![1]!.body).toEqual({
      kind: 'image',
    });
    expect(
      screen.getByText(
        'A PNG picture. "Made with Tatva AI" is part of the picture and cannot be removed.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Waiting to start')).toBeTruthy();
    await tick();
    expect(screen.getByText('Adding the "Made with Tatva AI" mark')).toBeTruthy();
    await tick();
    expect(screen.getByText('Your picture is ready')).toBeTruthy();
    expect(screen.getByText('1600 by 1200 pixels, 2.4 MB')).toBeTruthy();
    // Nothing is downloaded until the person asks.
    expect(mockDownload).not.toHaveBeenCalled();
    await press('Share or save');
    expect(mockDownload).toHaveBeenCalledWith(
      'https://files.example.test/x.png?sig=1',
      expect.anything(),
    );
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      'file:///cache/Living room, version 2, Made with Tatva AI.png',
      expect.objectContaining({ mimeType: 'image/png' }),
    );
    expect(mockFiles.size).toBe(0);
    expect(calls('DELETE', `/rooms/exports/${EXPORT_ID}`)).toHaveLength(1);
  });

  it('asks for before and after, and Stop deletes the running export', async () => {
    serve([exp({ status: 'preparing', stage: 'reading_image', kind: 'before_after' })]);
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    await press('Download before and after');
    expect(calls('POST', `/rooms/versions/${id(2)}/exports`)[0]![1]!.body).toEqual({
      kind: 'before_after',
    });
    await tick();
    expect(screen.getByText('Reading your design')).toBeTruthy();
    await press('Stop');
    expect(calls('DELETE', `/rooms/exports/${EXPORT_ID}`)).toHaveLength(1);
  });

  it('a failed export says so and offers Try again', async () => {
    serve([exp({ status: 'failed', stage: 'failed', failure_reason: 'render' })]);
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    await press('Download this design');
    await tick();
    expect(screen.getByText("Couldn't make the picture. Try again.")).toBeTruthy();
    await press('Try again');
    expect(calls('POST', `/rooms/versions/${id(2)}/exports`)).toHaveLength(2);
  });
  it('ARD 13: an image still being checked is not downloaded; the sheet says why', async () => {
    serve([]);
    const base = mockRequest.getMockImplementation()!;
    const { ApiError } = jest.requireActual<typeof ApiModule>('@/lib/api');
    mockRequest.mockImplementation((path: string, opts?: RequestOpts) =>
      (opts?.method ?? 'GET') === 'POST' && path === `/rooms/versions/${id(2)}/exports`
        ? Promise.reject(new ApiError('AI_OUTPUT_UNDER_REVIEW', 409, 'x', { state: 'checking' }))
        : base(path, opts),
    );
    show(<RedesignVersions projectId={PROJECT} />);
    await flush();
    await press('Download this design');
    expect(
      screen.getByText('This image is being checked. You can share it once the check is done.'),
    ).toBeTruthy();
  });
});
