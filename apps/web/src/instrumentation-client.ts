import * as Sentry from '@sentry/nextjs';
import { sentryOptions } from './sentry-options';

/**
 * G-03 task 11: browser error reporting. The DSN is read at run time from the
 * `<meta name="tatva-sentry">` tag the root layout writes only when `SENTRY_DSN` is set, so one
 * build serves every environment and nothing loads where no DSN exists.
 */
function meta(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  return document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content || undefined;
}

function start() {
  const dsn = meta('tatva-sentry');
  if (!dsn) return;
  Sentry.init({
    ...sentryOptions(dsn, {
      appEnv: meta('tatva-sentry-env'),
      rate: meta('tatva-sentry-rate'),
    }),
    // No default integrations that read the page beyond errors (no replay, no tracing).
    integrations: (defaults) =>
      defaults.filter((i) => !['BrowserTracing', 'Replay', 'Feedback'].includes(i.name)),
  });
}

// The client bundle loads async and can run before the parser reaches the meta tags.
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
