import { NextResponse } from 'next/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VARIANTS = new Set(['display', 'thumb', 'w400', 'w800']);
/** The API's versioned address (MB-2): `/api/v1/public/images/{id}/{variant}/{v}`. */
const VERSIONED =
  /^\/api\/v1\/public\/images\/([0-9a-f-]{36})\/(display|thumb|w400|w800)\/([0-9a-f]{8})$/;

/**
 * Stable public image address (D-P8-21, D-P8-114). Asks the API, which checks the photo is still
 * public. A signed storage link (the P8 302 for `display` and `thumb`, or every variant in the
 * `redirect` delivery mode) is passed on as before. From MB-2 the API may instead redirect to its
 * versioned address; that becomes this site's own versioned path `/images/{id}/{variant}/{v}`,
 * which streams the bytes with immutable caching (D-MB2-08). Never cached itself.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ fileId: string; variant: string }> },
): Promise<Response> {
  const { fileId, variant } = await params;
  const base = process.env.API_INTERNAL_URL;
  const gone = () =>
    new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!base || !UUID.test(fileId) || !VARIANTS.has(variant)) return gone();
  try {
    const res = await fetch(`${base}/api/v1/public/images/${fileId}/${variant}`, {
      redirect: 'manual',
      cache: 'no-store',
    });
    const location = res.headers.get('location');
    if (res.status !== 302 || !location) return gone();
    const versioned = VERSIONED.exec(location);
    const target = versioned ? `/images/${versioned[1]}/${versioned[2]}/${versioned[3]}` : location;
    return new NextResponse(null, {
      status: 302,
      headers: { Location: target, 'Cache-Control': 'no-store' },
    });
  } catch {
    return new NextResponse(null, { status: 503, headers: { 'Retry-After': '60' } });
  }
}
