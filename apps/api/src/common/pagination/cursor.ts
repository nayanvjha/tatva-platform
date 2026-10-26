import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../errors/api-error';

/**
 * Signed list cursors (08 §1.11, DISCOVERY-006, D-P8-08). A cursor is
 * `base64url(JSON payload) "." base64url(HMAC-SHA256)`, where the payload holds the last row's
 * full sort tuple (`k`), its id, an expiry, and the hash of the request input (`h`: the
 * normalised search text and filters, so a search cursor cannot be reused with other input).
 * Any mismatch answers 400 `INVALID_CURSOR`. Cursors are opaque to clients; the payload is not
 * secret (ids and sort values of rows the caller already received) but cannot be forged.
 */

export const CURSOR_TTL_MS = 24 * 60 * 60 * 1000;
const VERSION = 1;

export type SortValue = string | number | null;

export interface CursorPosition {
  /** The sort tuple of the last row returned, in ORDER BY order. */
  k: SortValue[];
  /** The id of the last row returned (the final tie-breaker). */
  id: string;
}

interface Payload extends CursorPosition {
  v: number;
  exp: number;
  h: string | null;
}

/** SHA-256 of the canonical JSON of the request input (keys sorted at every level). */
export function inputHash(input: unknown): string {
  return createHash('sha256').update(canonical(input)).digest('base64url');
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function sign(key: Buffer, body: string): Buffer {
  return createHmac('sha256', key).update(body).digest();
}

export function encodeCursor(
  key: Buffer,
  position: CursorPosition,
  hash: string | null,
  now = Date.now(),
): string {
  const payload: Payload = {
    v: VERSION,
    k: position.k,
    id: position.id,
    exp: now + CURSOR_TTL_MS,
    h: hash,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(key, body).toString('base64url')}`;
}

const invalid = () => new ApiError('INVALID_CURSOR');

/** The position a cursor continues after, or 400 `INVALID_CURSOR`. */
export function decodeCursor(
  key: Buffer,
  token: string,
  hash: string | null,
  now = Date.now(),
): CursorPosition {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) throw invalid();
  const body = token.slice(0, dot);
  const tag = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = sign(key, body);
  if (tag.length !== expected.length || !timingSafeEqual(tag, expected)) throw invalid();
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (!isPayload(payload) || payload.v !== VERSION) throw invalid();
  if (payload.exp <= now) throw invalid();
  if (payload.h !== hash) throw invalid();
  return { k: payload.k, id: payload.id };
}

function isPayload(p: unknown): p is Payload {
  if (p === null || typeof p !== 'object') return false;
  const o = p as Record<string, unknown>;
  return (
    typeof o.v === 'number' &&
    typeof o.exp === 'number' &&
    typeof o.id === 'string' &&
    (o.h === null || typeof o.h === 'string') &&
    Array.isArray(o.k) &&
    o.k.every((x) => x === null || typeof x === 'string' || typeof x === 'number')
  );
}

/**
 * A cursor whose binding the caller checks itself (MB-5 search cursors read by `GET /ideas`): the
 * signature, version and expiry are verified here; the returned `h` must then equal the hash the
 * caller recomputes from the state the cursor carries. Any failure is 400 `INVALID_CURSOR`.
 */
export function decodeCursorUnbound(
  key: Buffer,
  token: string,
  now = Date.now(),
): CursorPosition & { h: string | null } {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) throw invalid();
  const body = token.slice(0, dot);
  const tag = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = sign(key, body);
  if (tag.length !== expected.length || !timingSafeEqual(tag, expected)) throw invalid();
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (!isPayload(payload) || payload.v !== VERSION) throw invalid();
  if (payload.exp <= now) throw invalid();
  return { k: payload.k, id: payload.id, h: payload.h };
}
