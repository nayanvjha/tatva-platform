import { CSRF_COOKIE, CSRF_HEADER, ErrorEnvelope } from '@tatva/contracts';
import type { z } from 'zod';

/**
 * DS-010 (BF-081): the browser's member API client for the Plan Studio. Same-origin `/api/v1`
 * with the httpOnly session cookie (`credentials: 'same-origin'`); writes send the CSRF cookie's
 * value back in `x-tatva-csrf`. It never throws on an HTTP error: every answer is a typed result.
 * No token is ever read or stored by script.
 */
export type MemberResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      /** 0 when the network failed (offline, or the server could not be reached). */
      status: number;
      code: string;
      details: Record<string, unknown>;
    };

/** The CSRF cookie's value, or null (signed out, or the cookie is missing). */
export function csrfToken(
  cookieHeader: string = typeof document === 'undefined' ? '' : document.cookie,
): string | null {
  for (const part of cookieHeader.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === CSRF_COOKIE) {
      try {
        return decodeURIComponent(v.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function memberFetch<T>(
  path: string,
  schema: z.ZodType<T> | null,
  init: {
    method?: string;
    body?: unknown;
    signal?: AbortSignal;
    /** BF-140: extra request headers (an Idempotency-Key, the message kinds this page draws). */
    headers?: Record<string, string>;
  } = {},
  fetcher: typeof fetch = typeof fetch === 'undefined'
    ? (undefined as never)
    : fetch.bind(globalThis),
): Promise<MemberResult<T>> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = { ...init.headers, accept: 'application/json' };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (WRITE.has(method)) {
    const csrf = csrfToken();
    if (csrf) headers[CSRF_HEADER] = csrf;
  }
  let res: Response;
  try {
    res = await fetcher(`/api/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch {
    return { ok: false, status: 0, code: 'NETWORK', details: {} };
  }
  const text = await res.text().catch(() => '');
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!res.ok) {
    // The envelope is read leniently (a code this build does not know is still passed on).
    const env = ErrorEnvelope.safeParse(body);
    const loose = (body as { error?: { code?: unknown; details?: unknown } } | undefined)?.error;
    const code = env.success
      ? env.data.error.code
      : typeof loose?.code === 'string'
        ? loose.code
        : res.status === 404
          ? 'NOT_FOUND'
          : 'UNKNOWN';
    const details = env.success
      ? env.data.error.details
      : loose?.details && typeof loose.details === 'object'
        ? (loose.details as Record<string, unknown>)
        : {};
    return { ok: false, status: res.status, code, details };
  }
  if (!schema) return { ok: true, status: res.status, data: undefined as T };
  const parsed = schema.safeParse(body);
  if (!parsed.success) return { ok: false, status: res.status, code: 'BAD_RESPONSE', details: {} };
  return { ok: true, status: res.status, data: parsed.data };
}
