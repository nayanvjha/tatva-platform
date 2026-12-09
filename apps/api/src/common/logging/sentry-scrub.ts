import type { ErrorEvent } from '@sentry/node';
import { scrubReportEvent } from '@tatva/core';

/**
 * What Sentry may keep from a request (10 §10.1, MSG-018): never the body (message text,
 * decline notes, call links), cookies, headers or the query string. Used by `instrument.ts`.
 * MVP-T30: the rules live in `@tatva/core` (`scrubReportEvent`), shared with the worker and the
 * phone, and also cut phones, e-mails and tokens from messages and breadcrumbs.
 */
export function scrubSentryEvent(event: ErrorEvent): ErrorEvent {
  return scrubReportEvent(event);
}
