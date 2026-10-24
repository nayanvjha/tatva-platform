import type { ErrorEvent } from '@sentry/node';

/**
 * What Sentry may keep from a request (10 §10.1, MSG-018): never the body (message text,
 * decline notes, call links), cookies, headers or the query string. Used by `instrument.ts`.
 */
export function scrubSentryEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
  }
  return event;
}
