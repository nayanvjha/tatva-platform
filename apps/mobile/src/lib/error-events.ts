import { CLIENT_ERROR_CODES, ERROR_CODES } from '@tatva/contracts';
import { track } from './analytics';
import { ApiError, NetworkError } from './api/client';

type Surface = 'inline' | 'banner' | 'toast' | 'full_screen';
const KNOWN: ReadonlySet<string> = new Set<string>([...ERROR_CODES, ...CLIENT_ERROR_CODES]);

/** The code and HTTP status of what failed: an API code, a client code, never a message. */
export function errorFacts(
  error: unknown,
  fallbackCode?: string,
): { error_code: string; http_status: number } {
  if (error instanceof ApiError) {
    return {
      error_code: KNOWN.has(error.code) ? error.code : 'UNEXPECTED_RESPONSE',
      http_status: error.status >= 400 && error.status <= 599 ? error.status : 0,
    };
  }
  if (error instanceof NetworkError) {
    return { error_code: error.timedOut ? 'TIMEOUT' : 'NETWORK', http_status: 0 };
  }
  return {
    error_code: fallbackCode && KNOWN.has(fallbackCode) ? fallbackCode : 'UNEXPECTED_RESPONSE',
    http_status: 0,
  };
}

/**
 * `error_shown` (13 §2.3.12, ANALYTICS-009; P15 7.9): an error state was put in front of the
 * person. Codes only; never the message, the URL or anything typed (D-P15-20).
 */
export function trackErrorShown(
  surface: Surface,
  isRetryable: boolean,
  error?: unknown,
  fallbackCode?: string,
): void {
  track('error_shown', { ...errorFacts(error, fallbackCode), surface, is_retryable: isRetryable });
}
