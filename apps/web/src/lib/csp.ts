/**
 * Per-request Content-Security-Policy with a nonce (Next.js 16 CSP guide). No third-party
 * origins: fonts and images are self-hosted. `unsafe-eval` only in development (React
 * uses eval for debugging stacks).
 */
export function buildCsp(nonce: string, options: { dev: boolean; https: boolean }): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${options.dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'nonce-${nonce}'${options.dev ? " 'unsafe-inline'" : ''}`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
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
