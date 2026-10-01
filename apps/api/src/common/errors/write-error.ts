import type { Response } from 'express';
import {
  DEFAULT_ERROR_MESSAGE,
  statusForCode,
  type ErrorCode,
  type ErrorEnvelope,
} from '@tatva/contracts';

/** Writes the error envelope directly; used by the filter and by pre-routing middleware. */
export function writeError(
  res: Response,
  requestId: string,
  code: ErrorCode,
  options: {
    details?: Record<string, unknown>;
    message?: string;
    headers?: Record<string, string>;
  } = {},
): void {
  const body: ErrorEnvelope = {
    error: {
      code,
      message: options.message ?? DEFAULT_ERROR_MESSAGE[code] ?? code,
      details: options.details ?? {},
      request_id: requestId,
    },
  };
  for (const [name, value] of Object.entries(options.headers ?? {})) res.setHeader(name, value);
  res.setHeader('Cache-Control', 'no-store');
  res.status(statusForCode(code)).json(body);
}
