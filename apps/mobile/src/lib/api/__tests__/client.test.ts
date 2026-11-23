import { AppStatus } from '@tatva/contracts';
import { ApiError, NetworkError, createApiClient } from '../client';

const status = {
  maintenance: { enabled: false, message_key: null, starts_at: null, ends_at: null },
  server_time: '2026-10-01T10:00:00.000Z',
  min_supported_version: { android: null, ios: null },
  latest_version: { android: null, ios: null },
};

function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  });
}

function client(fetchImpl: jest.Mock, token: string | null = null) {
  return createApiClient({
    baseUrl: 'https://api.tatva.test/api/v1',
    getToken: () => Promise.resolve(token),
    appVersion: '0.1.0',
    platform: 'android',
    fetchImpl: fetchImpl,
  });
}

describe('api client', () => {
  it('sends a UUID request id, app headers and the bearer token, and validates the response', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(status));
    const result = await client(fetchImpl, 'tok').request('/app/status', { schema: AppStatus });
    expect(result).toEqual(status);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe('https://api.tatva.test/api/v1/app/status');
    expect(headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers.Authorization).toBe('Bearer tok');
    expect(headers['x-tatva-platform']).toBe('android');
    // TB-3 (D-TB-31): this build draws brief cards, so the server sends them as briefs.
    // TB-11 (D-TB-104): the app draws document cards too. PR-1 (D-PR1-05): project cards.
    expect(headers['x-tatva-message-kinds']).toBe('brief,document,project_event');
    // TB-8 (D-TB-56): this build reads scene v2.
    expect(headers['x-tatva-scene-versions']).toBe('1,2');
  });

  it('sends the idempotency key and the screen id only when given', async () => {
    const fetchImpl = jest.fn().mockImplementation(() => Promise.resolve(json(status)));
    const api = client(fetchImpl);
    await api.request('/x', { schema: AppStatus, idempotencyKey: 'k1', screenId: 'P-05' });
    await api.request('/x', { schema: AppStatus });
    const headersOf = (i: number) =>
      (fetchImpl.mock.calls[i] as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headersOf(0)['idempotency-key']).toBe('k1');
    expect(headersOf(0)['x-tatva-screen-id']).toBe('P-05');
    expect(headersOf(1)['idempotency-key']).toBeUndefined();
    expect(headersOf(1)['x-tatva-screen-id']).toBeUndefined();
  });

  it('shows every error response to onError before throwing it (A-23, A-17)', async () => {
    const onError = jest.fn();
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(
        json(
          { error: { code: 'MAINTENANCE', message: 'm', request_id: 'r1', details: {} } },
          { status: 503 },
        ),
      );
    const api = createApiClient({
      baseUrl: 'https://api.tatva.test/api/v1',
      getToken: () => Promise.resolve(null),
      appVersion: '0.1.0',
      platform: 'android',
      fetchImpl,
      onError,
    });
    await expect(api.request('/me', { schema: AppStatus })).rejects.toBeInstanceOf(ApiError);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'MAINTENANCE', status: 503 }),
    );
  });

  it('omits Authorization when there is no session', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(status));
    await client(fetchImpl).request('/app/status', { schema: AppStatus });
    const headers = (fetchImpl.mock.calls[0] as [string, RequestInit])[1].headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBeUndefined();
  });

  it('turns the error envelope into an ApiError with the server code and request id', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      json(
        {
          error: {
            code: 'MAINTENANCE',
            message: 'x',
            details: { ends_at: null },
            request_id: 'r-1',
          },
        },
        { status: 503 },
      ),
    );
    await expect(client(fetchImpl).request('/x', { schema: AppStatus })).rejects.toMatchObject({
      code: 'MAINTENANCE',
      status: 503,
      requestId: 'r-1',
    });
  });

  it('rejects a response that does not match the contract', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json({ maintenance: {} }));
    await expect(
      client(fetchImpl).request('/app/status', { schema: AppStatus }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it('retries a GET once after a connection failure, keeping the same request id', async () => {
    const fetchImpl = jest
      .fn()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValue(json(status));
    await client(fetchImpl).request('/app/status', { schema: AppStatus });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const ids = fetchImpl.mock.calls.map(
      (c) => ((c as [string, RequestInit])[1].headers as Record<string, string>)['x-request-id'],
    );
    expect(ids[0]).toBe(ids[1]);
  });

  it('never retries a write', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new TypeError('Network request failed'));
    await expect(
      client(fetchImpl).request('/x', { method: 'POST', body: {}, schema: AppStatus }),
    ).rejects.toBeInstanceOf(NetworkError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  // ARD 04B: the caller's own abort, linked to the client's timeout controller.
  it('stops the fetch when the outer signal aborts, as a NetworkError marked aborted (no retry)', async () => {
    let seen: AbortSignal | undefined;
    const fetchImpl = jest.fn((_url: string, init: RequestInit) => {
      seen = init.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });
    const outer = new AbortController();
    const pending = client(fetchImpl as unknown as jest.Mock).request('/app/status', {
      schema: AppStatus,
      signal: outer.signal,
    });
    // Abort while the fetch is in flight (after the token read).
    while (fetchImpl.mock.calls.length === 0) await Promise.resolve();
    outer.abort();
    const err = await pending.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkError);
    expect((err as NetworkError).aborted).toBe(true);
    expect((err as NetworkError).timedOut).toBe(false);
    expect(seen?.aborted).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not call fetch at all when the signal is already aborted', async () => {
    const fetchImpl = jest.fn();
    const outer = new AbortController();
    outer.abort();
    const err = await client(fetchImpl)
      .request('/app/status', { schema: AppStatus, signal: outer.signal })
      .catch((e: unknown) => e);
    expect((err as NetworkError).aborted).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps the old behaviour for callers without a signal (aborted stays false)', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new TypeError('Network request failed'));
    const err = await client(fetchImpl)
      .request('/x', { method: 'POST', body: {}, schema: AppStatus })
      .catch((e: unknown) => e);
    expect((err as NetworkError).aborted).toBe(false);
  });
});
