import type { ErrorEvent } from '@sentry/nextjs';
import { sampleRate, scrubWebEvent } from './lib/sentry-scrub';

/**
 * G-03: the options both Sentry inits share. No tracing, no session replay, no default personal
 * data; every event passes `scrubWebEvent` (route templates, no tokens or phones) first.
 */
export function sentryOptions(
  dsn: string,
  env: { appEnv?: string; release?: string; rate?: string },
) {
  return {
    dsn,
    environment: env.appEnv,
    release: env.release,
    sendDefaultPii: false,
    sampleRate: sampleRate(env.rate),
    tracesSampleRate: 0,
    maxBreadcrumbs: 20,
    beforeSend: (event: ErrorEvent): ErrorEvent | null => scrubWebEvent(event),
  };
}
