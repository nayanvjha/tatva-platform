import type { NextConfig } from 'next';

/**
 * One Next.js app serves two hosts (T-14): the public host (verified profile pages, P8) and the
 * admin host (staff console). Host routing and the per-request CSP live in src/proxy.ts.
 */
const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // proxy.ts answers a trailing slash with 301 to the canonical public path (SEO-005), so the
  // built-in 308 is turned off.
  skipTrailingSlashRedirect: true,
  reactStrictMode: true,
  transpilePackages: [
    '@tatva/tokens',
    '@tatva/contracts',
    '@tatva/core',
    '@tatva/design',
    '@tatva/icons',
    '@tatva/ui-web',
  ],
  /**
   * Locally the API runs on its own port; the browser must still call it on the console's own
   * origin (the staff cookie is host-only and CORS stays off). On the server, Caddy routes /api/*
   * to the API before Next.js sees it, so API_INTERNAL_URL only drives this rewrite in development.
   */
  rewrites() {
    const api = process.env.API_INTERNAL_URL;
    return Promise.resolve(
      api && process.env.APP_ENV === 'local'
        ? [{ source: '/api/:path*', destination: `${api}/api/:path*` }]
        : [],
    );
  },
  headers() {
    return Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=()',
          },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        ],
      },
    ]);
  },
};

export default nextConfig;
