import { DEFAULT_ERROR_MESSAGE, statusForCode, type ErrorCode } from '@tatva/contracts';

/**
 * The only error type application code throws. The global filter turns it into the
 * 08 §1.8 envelope. `details` must never contain submitted values or personal data.
 */
export class ApiError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    readonly details: Record<string, unknown> = {},
    message?: string,
    /** Extra response headers, e.g. Retry-After. */
    readonly headers: Record<string, string> = {},
  ) {
    super(message ?? DEFAULT_ERROR_MESSAGE[code] ?? code);
    this.name = 'ApiError';
    this.status = statusForCode(code);
  }
}
