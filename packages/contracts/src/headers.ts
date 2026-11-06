/** Header names shared by every client (08 §1.1, §1.12). */
export const HEADER = {
  requestId: 'x-request-id',
  idempotencyKey: 'idempotency-key',
  idempotentReplayed: 'idempotent-replayed',
  anonId: 'x-tatva-anon-id',
  screenId: 'x-tatva-screen-id',
  appVersion: 'x-tatva-app-version',
  platform: 'x-tatva-platform',
  /** Comma list of extra message kinds the app can draw, e.g. `brief` (TB-3, D-TB-31). */
  messageKinds: 'x-tatva-message-kinds',
  /** Comma list of design scene schema versions the app can draw beyond 1, e.g. `2` (TB-8, D-TB-56). */
  sceneVersions: 'x-tatva-scene-versions',
} as const;

export const API_PREFIX = '/api/v1';
export const ADMIN_PREFIX = '/api/v1/admin';

/** UUID of any version with the RFC 4122 variant; used for request ids and idempotency keys. */
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
