/**
 * G-03 task 11 (section 8): what web error reports may carry. Copied in spirit from the API's
 * `sentry-scrub.ts` (no body, cookies, headers or query string) and widened for pages: the address
 * becomes a route template (`/shared/room/[token]`, `/professionals/[slug]`), and any share token,
 * phone number, long digit run, e-mail address, signed or image link is cut from every message,
 * breadcrumb and frame. No user is ever attached. Only server failures (5xx) and browser errors are
 * sent: Next's not-found and redirect signals, and anything carrying a status below 500, are dropped.
 * Pure, so the unit test can run it on a test transport's events.
 */

/** The subset of a Sentry event this file touches (structurally typed; no SDK import). */
export interface ScrubbableEvent {
  message?: string;
  transaction?: string;
  request?: {
    url?: string;
    method?: string;
    data?: unknown;
    cookies?: unknown;
    headers?: unknown;
    query_string?: unknown;
    env?: unknown;
  };
  user?: unknown;
  server_name?: string;
  exception?: {
    values?: {
      type?: string;
      value?: string;
      stacktrace?: { frames?: { abs_path?: string; filename?: string; vars?: unknown }[] };
    }[];
  };
  breadcrumbs?: { message?: string; data?: Record<string, unknown>; category?: string }[];
  tags?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}

const TOKEN_PREFIXES = ['/shared/room/', '/shared/design/', '/studio/plan/shared/'];
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** A raw path or URL as its route template: no origin, query, fragment, token, id or slug. */
export function routeTemplate(raw: string): string {
  let path = raw;
  try {
    if (/^https?:\/\//i.test(raw)) path = new URL(raw).pathname;
  } catch {
    path = raw;
  }
  path = path.split(/[?#]/)[0] ?? '';
  for (const p of TOKEN_PREFIXES) {
    if (path.toLowerCase().startsWith(p)) return `${p}[token]`;
  }
  return path
    .replace(/^\/images\/[^/]+\/[^/]+(\/[^/]+)?$/, '/images/[fileId]/[variant]')
    .replace(/^\/professionals\/(?!\[)[^/]+/, '/professionals/[slug]')
    .replace(/^\/suppliers\/(?!\[)[^/]+/, '/suppliers/[slug]')
    .replace(UUID, '[id]')
    .replace(/\/\d{2,}(?=\/|$)/g, '/[n]');
}

/** Any free text with addresses, tokens, phones, e-mails and digit runs cut out. */
export function scrubText(text: string): string {
  return (
    text
      // Every URL becomes its route template (drops origin, query and signed parameters).
      .replace(/https?:\/\/[^\s"'<>)]+/gi, (u) => `[url ${routeTemplate(u)}]`)
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
      // Share tokens: 43 base64url characters (randomBytes(32)).
      .replace(/[A-Za-z0-9_-]{40,}/g, '[token]')
      .replace(UUID, '[id]')
      // Indian mobile numbers with or without +91, and any run of 7 or more digits.
      .replace(/(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g, '[number]')
      .replace(/\d{7,}/g, '[number]')
  );
}

/** Next's control-flow signals and client-side 4xx are not errors to report. */
export function isReportable(event: ScrubbableEvent, status?: number): boolean {
  if (typeof status === 'number' && status < 500) return false;
  const text = (event.exception?.values ?? [])
    .map((v) => `${v.type ?? ''} ${v.value ?? ''}`)
    .join(' ');
  return !/NEXT_(NOT_FOUND|REDIRECT|HTTP_ERROR_FALLBACK)/.test(`${text} ${event.message ?? ''}`);
}

export function scrubWebEvent<E extends ScrubbableEvent>(event: E, status?: number): E | null {
  if (!isReportable(event, status)) return null;
  delete event.user;
  delete event.extra;
  delete event.server_name;
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
    delete event.request.env;
    if (event.request.url) event.request.url = routeTemplate(event.request.url);
  }
  if (event.transaction) event.transaction = routeTemplate(event.transaction);
  if (event.message) event.message = scrubText(event.message);
  for (const v of event.exception?.values ?? []) {
    if (v.value) v.value = scrubText(v.value);
    for (const f of v.stacktrace?.frames ?? []) {
      delete f.vars;
      if (f.abs_path) f.abs_path = scrubText(f.abs_path);
    }
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((b) => ({
      ...(b.category ? { category: b.category } : {}),
      ...(b.message ? { message: scrubText(b.message) } : {}),
    }));
  }
  if (event.contexts) {
    // Keep runtime facts (browser, os); drop anything request-shaped.
    for (const k of Object.keys(event.contexts))
      if (!['browser', 'os', 'runtime', 'device', 'trace'].includes(k)) delete event.contexts[k];
  }
  if (event.tags) {
    for (const [k, v] of Object.entries(event.tags))
      if (typeof v === 'string') event.tags[k] = scrubText(v);
  }
  return event;
}

/** The ingest origin of a DSN (`https://key@o1.ingest.sentry.io/2` gives `https://o1.ingest.sentry.io`). */
export function sentryIngestOrigin(dsn: string | undefined | null): string | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/** `SENTRY_SAMPLE_RATE` as a number from 0 to 1; anything else is 1 (every error). */
export function sampleRate(raw: string | undefined): number {
  const n = Number(raw);
  return raw !== undefined && raw !== '' && Number.isFinite(n) && n >= 0 && n <= 1 ? n : 1;
}
