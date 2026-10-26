import { NextResponse } from 'next/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VARIANTS = new Set(['display', 'thumb', 'w400', 'w800']);
const VERSION = /^[0-9a-f]{8}$/;
/** Headers passed through unchanged from the API (MB-2 acceptance 6: the exact immutable string). */
const PASS = ['content-type', 'content-length', 'cache-control', 'etag'] as const;

/**
 * Versioned public image (MB-2, OD-04 option A, D-MB2-08): proxies the API's bytes and caching
 * headers so the page's own host (and Cloudflare in front of it) can keep the picture for a year.
 * The API re-checks that the photo is public on every miss; a stale version answers 404. In the
 * `redirect` delivery mode the API answers a signed-link 302, passed on uncached.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ fileId: string; variant: string; v: string }> },
): Promise<Response> {
  const { fileId, variant, v } = await params;
  const base = process.env.API_INTERNAL_URL;
  const gone = () =>
    new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!base || !UUID.test(fileId) || !VARIANTS.has(variant) || !VERSION.test(v)) return gone();
  try {
    const ifNoneMatch = req.headers.get('if-none-match');
    const res = await fetch(`${base}/api/v1/public/images/${fileId}/${variant}/${v}`, {
      redirect: 'manual',
      cache: 'no-store',
      headers: ifNoneMatch ? { 'If-None-Match': ifNoneMatch } : {},
    });
    if (res.status === 302) {
      const location = res.headers.get('location');
      if (!location) return gone();
      return new NextResponse(null, {
        status: 302,
        headers: { Location: location, 'Cache-Control': 'no-store' },
      });
    }
    if (res.status !== 200 && res.status !== 304) return gone();
    const headers = new Headers();
    for (const name of PASS) {
      const value = res.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (res.status === 304) return new NextResponse(null, { status: 304, headers });
    return new NextResponse(await res.arrayBuffer(), { status: 200, headers });
  } catch {
    return new NextResponse(null, { status: 503, headers: { 'Retry-After': '60' } });
  }
}
