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
  runWithContext({ requestId }, () => next());
}

export function requestIdOf(req: Request): string {
  return (req as Request & { id?: string }).id ?? 'unknown';
}
