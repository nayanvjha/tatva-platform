import { EXTRA_MESSAGE_KINDS, ErrorEnvelope, HEADER, type ErrorCode } from '@tatva/contracts';

import { uuidV4 } from '@tatva/core';
import type { ZodType } from 'zod';

/**
 * The extra message kinds this app can draw. BF-140 added `plan` to the contract's list, but the
 * app has no plan card until DS-041, so it does not claim it: the server then sends the plain line
 * with a web link instead (D-TB-31).
 */
export const APP_MESSAGE_KINDS = EXTRA_MESSAGE_KINDS.filter((k) => k !== 'plan');

/** Design scene versions this build reads (TB-8, `x-tatva-scene-versions`). */
export const SCENE_VERSIONS = '1,2';

/**
 * Bearer-session API client (ported from Rapidry customer-app/src/services/api.ts with its
 * defects fixed): a cryptographic X-Request-Id that stays the same across the one retry,
 * a retry only for GET after a connection failure (never after a timeout, never for writes),
 * errors normalised to the API envelope code, and responses validated against the contract.
 */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'UNEXPECTED_RESPONSE',
    readonly status: number,
    readonly requestId: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

/** No response reached the app (offline, DNS, refused, timed out, or the caller aborted). */
export class NetworkError extends Error {
  constructor(
    readonly requestId: string,
    readonly timedOut: boolean,
    /** ARD 04B: the caller's own `signal` stopped the request (a screen left or moved on). */
    readonly aborted = false,
  ) {
    super(aborted ? 'Request aborted' : timedOut ? 'Request timed out' : 'Network request failed');
    this.name = 'NetworkError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  appVersion: string;
  platform: 'android' | 'ios' | 'web';
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Sees every error response before it is thrown (A-23 maintenance, A-17 suspended). */
  onError?: (err: ApiError) => void;
}

export interface RequestOptions<T> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  schema: ZodType<T>;
  idempotencyKey?: string;
  /** The screen that made the request (`X-Tatva-Screen-Id`, server events' `source_screen_id`). */
  screenId?: string;
  /**
   * ARD 04B: the caller's abort. It is linked to the client's own timeout controller, so aborting
   * it stops the fetch and the request throws a `NetworkError` with `aborted` set (never retried).
   */
  signal?: AbortSignal;
}

export function createApiClient(options: ApiClientOptions) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 12_000;

  async function once(
    path: string,
    init: RequestInit,
    requestId: string,
    outer?: AbortSignal,
  ): Promise<Response> {
    if (outer?.aborted) throw new NetworkError(requestId, false, true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const stop = () => controller.abort();
    outer?.addEventListener('abort', stop);
    try {
      return await fetchImpl(`${options.baseUrl}${path}`, { ...init, signal: controller.signal });
    } catch {
      if (outer?.aborted) throw new NetworkError(requestId, false, true);
      throw new NetworkError(requestId, controller.signal.aborted);
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', stop);
    }
  }

  async function request<T>(path: string, req: RequestOptions<T>): Promise<T> {
    const method = req.method ?? 'GET';
    const requestId = uuidV4();
    const token = await options.getToken();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      [HEADER.requestId]: requestId,
      [HEADER.appVersion]: options.appVersion,
      [HEADER.platform]: options.platform,
      // TB-3 (D-TB-31): this build draws `brief` cards; without this header the server sends a brief
      // as a plain text line, so older builds keep parsing message lists.
      [HEADER.messageKinds]: APP_MESSAGE_KINDS.join(','),
      // TB-8 (D-TB-56): this build reads and edits scene v2 (L-shaped rooms, columns, beams,
      // service points, overrides); without this header the server sends v1 scenes only.
      [HEADER.sceneVersions]: SCENE_VERSIONS,
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (req.idempotencyKey) headers[HEADER.idempotencyKey] = req.idempotencyKey;
    if (req.screenId) headers[HEADER.screenId] = req.screenId;
    if (req.body !== undefined) headers['Content-Type'] = 'application/json';
    const init: RequestInit = {
      method,
      headers,
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
    };

    let res: Response;
    try {
      res = await once(path, init, requestId, req.signal);
    } catch (err) {
      const retryable =
        method === 'GET' && err instanceof NetworkError && !err.timedOut && !err.aborted;
      if (!retryable) throw err;
      res = await once(path, init, requestId, req.signal);
    }

    const payload: unknown =
      res.status === 204 ? undefined : await res.json().catch(() => undefined);
    const serverRequestId = res.headers.get(HEADER.requestId) ?? requestId;
    if (!res.ok) {
      const envelope = ErrorEnvelope.safeParse(payload);
      const err = envelope.success
        ? new ApiError(
            envelope.data.error.code,
            res.status,
            envelope.data.error.request_id,
            envelope.data.error.details,
          )
        : new ApiError('UNEXPECTED_RESPONSE', res.status, serverRequestId);
      options.onError?.(err);
      throw err;
    }
    const parsed = req.schema.safeParse(payload);
    if (!parsed.success) throw new ApiError('UNEXPECTED_RESPONSE', res.status, serverRequestId);
    return parsed.data;
  }

  return { request };
}

export type ApiClient = ReturnType<typeof createApiClient>;
