/**
 * Per-request Content-Security-Policy with a nonce (Next.js 16 CSP guide). No third-party
 * origins except `imageOrigins`: the object storage host that serves short-lived signed image
 * links (D-RW-03), from `IMAGE_ORIGINS`, also allowed for uploads to it (web AI helpers). `unsafe-eval` only in development (React uses eval for
 * debugging stacks).
 */
export function buildCsp(
  nonce: string,
  options: {
    dev: boolean;
    https: boolean;
    imageOrigins?: readonly string[];
    /** G-03: the error-reporting ingest origin (Sentry), added to connect-src only. */
    reportOrigin?: string | null;
    /** G-16: the realtime service's WebSocket origin (`wss://...`), added to connect-src only. */
    realtimeOrigin?: string | null;
  },
): string {
  const images = (options.imageOrigins ?? []).map((o) => ` ${o}`).join('');
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${options.dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'nonce-${nonce}'${options.dev ? " 'unsafe-inline'" : ''}`,
    // Style attributes only (no <style> elements, no scripts): Next.js's route announcer, which
    // tells screen readers about page changes, hides itself with an inline style attribute.
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' blob: data:${images}`,
    "font-src 'self'",
    // Web AI helpers: room photos go from the browser straight to the bucket (presigned POST),
    // the same storage host that serves the signed image links.
    `connect-src 'self'${images}${options.reportOrigin ? ` ${options.reportOrigin}` : ''}${options.realtimeOrigin ? ` ${options.realtimeOrigin}` : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Only where TLS terminates in front of the app (staging, production), never plain-HTTP local.
    ...(options.https ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

export function createNonce(): string {
  return btoa(crypto.randomUUID());
}

/**
 * `IMAGE_ORIGINS` (comma separated) as CSP sources. Only bare origins are kept, https outside
 * local, so a typo cannot widen the policy to a path or a wildcard scheme.
 */
export function imageOriginsFrom(raw: string | undefined, allowHttp: boolean): string[] {
  return (raw ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => {
      if (!o) return false;
      try {
        const url = new URL(o.replace('://*.', '://wildcard.'));
        const scheme = url.protocol === 'https:' || (allowHttp && url.protocol === 'http:');
        return scheme && `${url.protocol}//${url.host}` === o.replace('://*.', '://wildcard.');
      } catch {
        return false;
      }
    });
}

/** G-16: `REALTIME_ORIGIN` as a bare ws(s) origin, or null (wss only when deployed). */
export function realtimeOriginFrom(value: string | undefined, allowPlain: boolean): string | null {
  if (!value) return null;
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'wss:' && !(allowPlain && u.protocol === 'ws:')) return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}
