import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { HEADER, UUID_PATTERN } from '@tatva/contracts';
import { runWithContext } from '../request-context';

/**
 * Accepts a client X-Request-Id only when it is a UUID (08 §1.1), otherwise generates one.
 * Echoes it on every response and binds it to the async context for logs and audit.
 */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const inbound = req.get(HEADER.requestId)?.trim();
  const requestId = inbound && UUID_PATTERN.test(inbound) ? inbound.toLowerCase() : randomUUID();
  (req as Request & { id: string }).id = requestId;
  res.setHeader('X-Request-Id', requestId);
  // TB-3 (D-TB-31): a short comma list of extra message kinds the app can draw, e.g. "brief".
  const messageKinds = (req.get(HEADER.messageKinds) ?? '')
    .slice(0, 200)
    .split(',')
    .map((k) => k.trim().toLowerCase())
    .filter((k) => /^[a-z_]{1,20}$/.test(k))
    .slice(0, 10);
  // TB-8 (D-TB-56): a short comma list of design scene versions the app can read, e.g. "1,2".
  const sceneVersions = (req.get(HEADER.sceneVersions) ?? '')
    .slice(0, 100)
    .split(',')
    .map((v) => v.trim())
    .filter((v) => /^[0-9]{1,3}$/.test(v))
    .map(Number)
    .slice(0, 10);
  runWithContext({ requestId, messageKinds, sceneVersions }, () => next());
}

export function requestIdOf(req: Request): string {
  return (req as Request & { id?: string }).id ?? 'unknown';
}
