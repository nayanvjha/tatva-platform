import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp, createNonce, imageOriginsFrom, realtimeOriginFrom } from './lib/csp';
import { canonicalPath, hostConfigFrom, internalPath, shareKindOf, surfaceFor } from './lib/hosts';
import { MEMBER_SHELL_PATHS } from './lib/member-paths';
import { sentryIngestOrigin } from './lib/sentry-scrub';

/**
 * Runs before every page: picks the surface from the Host header, rewrites into it, and sets
 * the per-request CSP nonce, robots policy and HSTS. Static assets are excluded by `matcher`.
 */
export function proxy(request: NextRequest) {
  const config = hostConfigFrom(process.env);
  const surface = surfaceFor(request.headers.get('host'), config);
  if (!surface) {
    return new NextResponse('Not found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  // SEO-005: upper case or a trailing slash answers 301 to the canonical public path; the admin
  // host only loses the trailing slash (next.config turns the built-in redirect off).
  const canonical = canonicalPath(request.nextUrl.pathname, surface === 'public');
  if (canonical) {
    // A plain URL: a cloned NextURL would put the trailing slash back.
    const to = new URL(`${canonical}${request.nextUrl.search}`, request.url);
    return NextResponse.redirect(to, 301);
  }

  const deployed = process.env.APP_ENV === 'staging' || process.env.APP_ENV === 'production';
  const nonce = createNonce();
  const csp = buildCsp(nonce, {
    dev: process.env.NODE_ENV === 'development',
    https: deployed,
    imageOrigins: imageOriginsFrom(process.env.IMAGE_ORIGINS, !deployed),
    // G-03: the Sentry ingest host, in connect-src only, and only when a DSN is set.
    reportOrigin: sentryIngestOrigin(process.env.SENTRY_DSN),
    // G-16: the realtime service, when one is configured (D-G-06: none deployed yet).
    realtimeOrigin: realtimeOriginFrom(process.env.REALTIME_ORIGIN, !deployed),
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-tatva-surface', surface);
  // The address the person asked for, so a signed-out console page can send them back to it.
  requestHeaders.set('x-tatva-path', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  requestHeaders.set('Content-Security-Policy', csp);

  const url = request.nextUrl.clone();
  url.pathname = internalPath(surface, url.pathname);
  const response = NextResponse.rewrite(url, { request: { headers: requestHeaders } });

  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Frame-Options', 'DENY');
  // G-03 (section 8): a share page never sends its token on as a referrer.
  if (surface === 'public' && shareKindOf(request.nextUrl.pathname)) {
    response.headers.set('Referrer-Policy', 'no-referrer');
  }
  // BF-140 (DS-059 item 9): the Plan Studio, and above all a shared plan's page, is never indexed,
  // even when PUBLIC_INDEXING is on.
  const indexable =
    surface === 'public' &&
    process.env.PUBLIC_INDEXING === 'on' &&
    !isNeverIndexed(request.nextUrl.pathname);
  // G-04: site search is never indexed but its result links may be followed (05_WEBSITE 4.5).
  const robots = indexable
    ? 'index, follow'
    : surface === 'public' &&
        process.env.PUBLIC_INDEXING === 'on' &&
        isFollowOnly(request.nextUrl.pathname)
      ? 'noindex, follow'
      : 'noindex, nofollow';
  response.headers.set('X-Robots-Tag', robots);
  if (surface === 'admin') response.headers.set('Cache-Control', 'no-store');
  if (deployed) {
    response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  return response;
}

/** BF-140: paths that are `noindex, nofollow` in every environment (shared plans, the Studio, EC-017's supplier area). */
export function isNeverIndexed(pathname: string): boolean {
  return (
    pathname === '/studio/plan' ||
    pathname.startsWith('/studio/plan/') ||
    // Web AI helpers: a member's own room photos, briefs and moodboards.
    pathname === '/studio/ai' ||
    pathname.startsWith('/studio/ai/') ||
    // Wall Studio: a member's own wall photos and designs.
    pathname === '/studio/wall' ||
    pathname.startsWith('/studio/wall/') ||
    // EC-017: the supplier area and the member's enquiries are private pages.
    pathname === '/supplier' ||
    pathname.startsWith('/supplier/') ||
    pathname.startsWith('/products/enquiries') ||
    // EC-018: the general sign-in page, shared room designs and designs sent to a professional.
    pathname === '/sign-in' ||
    pathname.startsWith('/shared/') ||
    pathname.startsWith('/rooms/') ||
    // G-03: the signed-in member shell.
    MEMBER_SHELL_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
    // G-04: web onboarding, and site search (`noindex, follow`, see `isFollowOnly`).
    pathname === '/welcome' ||
    pathname.startsWith('/welcome/') ||
    isFollowOnly(pathname)
  );
}

/** G-04: never indexed, but crawlers may follow the links (site search results). */
export function isFollowOnly(pathname: string): boolean {
  return pathname === '/search';
}

// Every page request, including router prefetches, must pass through the host rewrite:
// a prefetch that skipped it would miss the surface segment and 404.
export const config = {
  // ARD 04A: the Tatva-owned sample room photos (public/wall-samples) are static files too.
  matcher: [
    '/((?!api/|_next/static|_next/image|fonts/|brand/|wall-samples/|favicon.ico|healthz).*)',
  ],
};
