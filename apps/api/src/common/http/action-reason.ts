import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../errors/api-error';

/** 12 §3 confirmation levels: R (reason), C1 (confirm), C2 (destructive, at least 10 characters). */
export type ReasonLevel = 'R' | 'C1' | 'C2';

const MAX = 500;

/**
 * Reads the staff `X-Action-Reason` header (08 §4.1, MVP-D-078): percent-encoded UTF-8, 1 to 500
 * characters. Absent: 400 VALIDATION_FAILED with `details.field`. Empty: 400 REASON_REQUIRED.
 * C2 under 10 characters: 400 REASON_REQUIRED with `min_length`. The text goes to `audit_log.reason`.
 */
export function readActionReason(
  req: Request,
  level: ReasonLevel,
  HEADER: 'X-Action-Reason' | 'X-Access-Reason' = 'X-Action-Reason',
): string {
  const raw = req.get(HEADER);
  if (raw === undefined) {
    throw new ApiError('VALIDATION_FAILED', {
      field: HEADER,
      fields: [{ path: HEADER, rule: 'required' }],
    });
  }
  let text: string;
  try {
    text = decodeURIComponent(raw).normalize('NFC').trim();
  } catch {
    throw new ApiError('VALIDATION_FAILED', {
      field: HEADER,
      fields: [{ path: HEADER, rule: 'encoding' }],
    });
  }
  if (text.length === 0) throw new ApiError('REASON_REQUIRED', { field: HEADER });
  if (text.length > MAX) {
    throw new ApiError('VALIDATION_FAILED', {
      field: HEADER,
      fields: [{ path: HEADER, rule: 'max_length' }],
    });
  }
  if (level === 'C2' && text.length < 10) {
    throw new ApiError('REASON_REQUIRED', { field: HEADER, min_length: 10 });
  }
  return text;
}

/** The validated reason for an admin write; the level is the endpoint's strictest. */
export const ActionReason = createParamDecorator((level: ReasonLevel, ctx: ExecutionContext) =>
  readActionReason(ctx.switchToHttp().getRequest<Request>(), level),
);

/**
 * `X-Access-Reason` for staff reads of private files (08 §4.4.3, FND-VER-2): same encoding and
 * limits as the action reason; recorded with the `file.read_private` audit row.
 */
export const AccessReason = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  readActionReason(ctx.switchToHttp().getRequest<Request>(), 'R', 'X-Access-Reason'),
);
