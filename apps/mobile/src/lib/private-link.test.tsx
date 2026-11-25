import { renderHook, waitFor } from '@testing-library/react-native';
import { clearPrivateLinks, usePrivateLink } from './private-link';
import { api } from './api';
import { fetchPrivateLink } from './private-link-fetch';
import type * as LinkFetch from './private-link-fetch';

type PrivateLinkFetch = typeof LinkFetch;

// LIVE-03: the phone loads a private picture from its signed link directly. Ids are TEST FIXTURES.
const mocked = fetchPrivateLink as jest.MockedFunction<typeof fetchPrivateLink>;
const FILE = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  clearPrivateLinks();
  mocked.mockClear();
});

describe('usePrivateLink', () => {
  it('fetches the link once and reuses it while it is fresh', async () => {
    const first = renderHook(() => usePrivateLink(FILE, 'display'));
    await waitFor(() => expect(first.result.current.url).toContain(FILE));
    expect(mocked).toHaveBeenCalledTimes(1);
    const second = renderHook(() => usePrivateLink(FILE, 'display'));
    expect(second.result.current.url).toContain(FILE);
    expect(mocked).toHaveBeenCalledTimes(1);
  });

  it('asks for a new link on Load again', async () => {
    const hook = renderHook(
      ({ attempt }: { attempt: number }) => usePrivateLink(FILE, 'display', attempt),
      {
        initialProps: { attempt: 0 },
      },
    );
    await waitFor(() => expect(hook.result.current.url).not.toBeNull());
    hook.rerender({ attempt: 1 });
    await waitFor(() => expect(mocked).toHaveBeenCalledTimes(2));
  });

  it('refetches an almost expired link', async () => {
    mocked.mockResolvedValueOnce({
      url: 'https://storage.test/old.jpg',
      expiresAt: Date.now() + 30_000,
    });
    const first = renderHook(() => usePrivateLink(FILE, 'display'));
    await waitFor(() => expect(first.result.current.url).toBe('https://storage.test/old.jpg'));
    const second = renderHook(() => usePrivateLink(FILE, 'display'));
    expect(second.result.current.url).toBeNull();
    await waitFor(() => expect(second.result.current.url).toContain(FILE));
    expect(mocked).toHaveBeenCalledTimes(2);
  });

  it('asks for nothing without a file', () => {
    const hook = renderHook(() => usePrivateLink(null, 'display'));
    expect(hook.result.current).toEqual({ url: null, failed: false });
    expect(mocked).not.toHaveBeenCalled();
  });

  it('reports a refused link as failed', async () => {
    mocked.mockRejectedValueOnce(new Error('NOT_FOUND'));
    const hook = renderHook(() => usePrivateLink(FILE, 'thumb'));
    await waitFor(() => expect(hook.result.current.failed).toBe(true));
    expect(hook.result.current.url).toBeNull();
  });
});

describe('fetchPrivateLink', () => {
  it('asks GET /files/{id}/link and loads the API path when the server gives one', async () => {
    const real = jest.requireActual<PrivateLinkFetch>('./private-link-fetch');
    const path = `/files/${FILE}/content?variant=display&exp=1795640000&sig=${'a'.repeat(64)}`;
    const answers = [
      { url: 'https://storage.test/x.jpg', path, expires_at: '2026-11-26T10:05:00.000Z' },
      { url: 'https://storage.test/x.jpg', expires_at: '2026-11-26T10:05:00.000Z' },
    ];
    const spy = jest
      .spyOn(api, 'request')
      .mockImplementation((_path, req) => Promise.resolve(req.schema.parse(answers.shift())));
    try {
      const viaApi = await real.fetchPrivateLink(FILE, 'display');
      expect(viaApi).toEqual({
        url: `http://127.0.0.1:4000/api/v1${path}`,
        expiresAt: Date.parse('2026-11-26T10:05:00.000Z'),
      });
      expect(spy.mock.calls[0]![0]).toBe(`/files/${FILE}/link?variant=display`);
      // An older server without `path`: the storage link.
      expect((await real.fetchPrivateLink(FILE, 'display')).url).toBe('https://storage.test/x.jpg');
      expect(() =>
        real.FileLink.parse({
          url: 'https://a.test/x',
          path: 'https://evil.test/x',
          expires_at: 'x',
        }),
      ).toThrow();
    } finally {
      spy.mockRestore();
    }
  });
});
