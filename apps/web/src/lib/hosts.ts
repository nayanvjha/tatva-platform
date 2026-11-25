/**
 * Host routing for the single web app (T-14). The public host serves verified profile pages
 * (P8); the admin host serves the staff console. Each surface lives under an internal
 * segment (`/site`, `/console`) that proxy.ts prefixes on every request, so a path from one
 * host can never reach the other surface (cross-host requests fall into a 404).
 * Unknown host names get a 404 as well (no default surface).
 */
export type Surface = 'public' | 'admin';

export interface HostConfig {
  publicHosts: readonly string[];
  adminHosts: readonly string[];
}

export const SURFACE_SEGMENT: Record<Surface, string> = {
  public: '/site',
  admin: '/console',
};

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

export function hostConfigFrom(env: Record<string, string | undefined>): HostConfig {
  const publicHosts = list(env.PUBLIC_HOST);
  const adminHosts = list(env.ADMIN_HOST);
  if (publicHosts.length === 0 || adminHosts.length === 0) {
    throw new Error('PUBLIC_HOST and ADMIN_HOST must be set');
  }
  if (publicHosts.some((h) => adminHosts.includes(h))) {
    throw new Error('PUBLIC_HOST and ADMIN_HOST must not overlap');
  }
  return { publicHosts, adminHosts };
}

export function surfaceFor(host: string | null, config: HostConfig): Surface | null {
  const h = (host ?? '').trim().toLowerCase();
  if (config.adminHosts.includes(h)) return 'admin';
  if (config.publicHosts.includes(h)) return 'public';
  return null;
}

export function internalPath(surface: Surface, pathname: string): string {
  let clean = pathname.startsWith('/') ? pathname : `/${pathname}`;
  // Public sitemaps are `/sitemap-{kind}.xml` (SEO-007); the route lives at `/sitemaps/{kind}`.
  const sitemap = surface === 'public' ? /^\/sitemap-([a-z]+)\.xml$/.exec(clean) : null;
  if (sitemap) clean = `/sitemaps/${sitemap[1]}`;
  return clean === '/' ? SURFACE_SEGMENT[surface] : `${SURFACE_SEGMENT[surface]}${clean}`;
}

/**
 * ARD 04A (debt 13): pages whose next path segment is a share token. Tokens are
 * `randomBytes(32).toString('base64url')`, so their capitals matter; only the prefix is lower-cased.
 * A token-shaped segment anywhere else is still lower-cased.
 */
export const TOKEN_PATH_PREFIXES = [
  '/shared/room/',
  '/studio/plan/shared/',
  // G-03: a design project shared as a view-only link (`GET /design/shared/:token`).
  '/shared/design/',
  // G-15: a canvas shared as a view or comment link (`GET /shared/canvas/:token`).
  '/shared/canvas/',
] as const;

/** G-03: the kind of share a path opens, or null. Used for `Referrer-Policy` and analytics. */
export function shareKindOf(pathname: string): 'plan' | 'room' | 'design' | null {
  const p = pathname.toLowerCase();
  if (p.startsWith('/studio/plan/shared/')) return 'plan';
  if (p.startsWith('/shared/room/')) return 'room';
  if (p.startsWith('/shared/design/')) return 'design';
  return null;
}

/**
 * The canonical form of a public path (SEO-005, D-P8-44): lower case, no trailing slash. The
 * admin host only drops the trailing slash. A share token after one of `TOKEN_PATH_PREFIXES`
 * keeps its case (ARD 04A). Null when the path is already canonical.
 */
export function canonicalPath(pathname: string, lower = true): string | null {
  let next = lower ? lowerKeepingToken(pathname) : pathname;
  if (next.length > 1) next = next.replace(/\/+$/, '') || '/';
  return next === pathname ? null : next;
}

function lowerKeepingToken(pathname: string): string {
  const lowered = pathname.toLowerCase();
  const prefix = TOKEN_PATH_PREFIXES.find((p) => lowered.startsWith(p));
  if (!prefix) return lowered;
  const rest = pathname.slice(prefix.length);
  const slash = rest.indexOf('/');
  if (slash === -1) return prefix + rest;
  return prefix + rest.slice(0, slash) + rest.slice(slash).toLowerCase();
}
