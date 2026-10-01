import * as Sentry from '@sentry/node';

/**
 * Sentry initialises before anything else loads. Only 5xx errors are captured (by the
 * exception filter); no request bodies, headers or user data are sent.
 */
const dsn = process.env.SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.APP_ENV,
    release: process.env.RELEASE,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.headers;
        delete event.request.query_string;
      }
      return event;
    },
  });
}
