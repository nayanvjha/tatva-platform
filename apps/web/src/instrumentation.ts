import * as Sentry from '@sentry/nextjs';
import { sentryOptions } from './sentry-options';

/**
 * G-03 task 11: server-side error reporting. Inert unless `SENTRY_DSN` is set on this server
 * (staging has none yet: founder to supply). Server failures reach `onRequestError`, which only
 * fires for errors Next did not handle (5xx); the scrubber drops anything else.
 */
export function register() {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  Sentry.init(
    sentryOptions(dsn, {
      appEnv: process.env.APP_ENV,
      release: process.env.RELEASE,
      rate: process.env.SENTRY_SAMPLE_RATE,
    }),
  );
}

export const onRequestError: typeof Sentry.captureRequestError = (...args) => {
  if (!process.env.SENTRY_DSN) return;
  Sentry.captureRequestError(...args);
};
