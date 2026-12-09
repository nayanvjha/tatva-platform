/**
 * MVP-T30 (F-50): what an error report may carry, from every surface (API, worker, phone; the web
 * keeps its own stricter `scrubWebEvent`, which also turns addresses into route templates). Pure
 * and structurally typed, so each app's Sentry SDK passes its own event and no SDK is imported here.
 *
 * - Never a request body, cookies, headers, query string or environment; never a user or `extra`.
 * - A request address keeps its path only (no query or fragment).
 * - Free text (message, exception values, breadcrumb messages) loses e-mail addresses, long tokens,
 *   Indian mobile numbers, digit runs of 7 or more, and any URL's query string.
 * - Breadcrumb data keeps only `error_code`, `status_code` and `method`, and a scrubbed `url`.
 * - Tags and contexts are written by our own code (queue, job, run ids, device facts) and are kept.
 */
export interface ReportEvent {
  message?: string;
  request?: {
    url?: string;
    data?: unknown;
    cookies?: unknown;
    headers?: unknown;
    query_string?: unknown;
    env?: unknown;
  };
  user?: unknown;
  extra?: unknown;
  exception?: { values?: { value?: string; stacktrace?: { frames?: { vars?: unknown }[] } }[] };
  breadcrumbs?: ReportBreadcrumb[];
}

export interface ReportBreadcrumb {
  message?: string;
  data?: Record<string, unknown>;
}

/** A URL or path without its query string or fragment. */
export function pathOnly(url: string): string {
  return url.split(/[?#]/)[0] ?? '';
}

/** Free text with personal data cut out. */
export function scrubReportText(text: string): string {
  return text
    .replace(/(https?:\/\/[^\s"'<>)?#]+)[?#][^\s"'<>)]*/gi, '$1')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/[A-Za-z0-9_-]{40,}/g, '[token]')
    .replace(/(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g, '[number]')
    .replace(/\d{7,}/g, '[number]');
}

const BREADCRUMB_DATA_KEPT = ['error_code', 'status_code', 'method'] as const;

/** One breadcrumb, as `beforeBreadcrumb` sees it. */
export function scrubReportBreadcrumb<B extends ReportBreadcrumb>(b: B): B {
  if (b.message) b.message = scrubReportText(b.message);
  if (b.data) {
    const kept: Record<string, unknown> = {};
    for (const k of BREADCRUMB_DATA_KEPT) if (k in b.data) kept[k] = b.data[k];
    if (typeof b.data.url === 'string') kept.url = scrubReportText(pathOnly(b.data.url));
    b.data = kept;
  }
  return b;
}

export function scrubReportEvent<E extends ReportEvent>(event: E): E {
  delete event.user;
  delete event.extra;
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
    delete event.request.env;
    if (event.request.url) event.request.url = pathOnly(event.request.url);
  }
  if (event.message) event.message = scrubReportText(event.message);
  for (const v of event.exception?.values ?? []) {
    if (v.value) v.value = scrubReportText(v.value);
    for (const f of v.stacktrace?.frames ?? []) delete f.vars;
  }
  for (const b of event.breadcrumbs ?? []) scrubReportBreadcrumb(b);
  return event;
}
