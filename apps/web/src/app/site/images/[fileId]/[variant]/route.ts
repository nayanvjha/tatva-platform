import { NextResponse } from 'next/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Stable public image address (D-P8-21, D-P8-114): asks the API, which checks the photo is still
 * public and answers 302 to a 5-minute signed link, and passes that redirect on. Pages and
 * `og:image` hold this address, never a signed link or a private key. Never cached.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ fileId: string; variant: string }> },
): Promise<Response> {
  const { fileId, variant } = await params;
  const base = process.env.API_INTERNAL_URL;
  const gone = () =>
    new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!base || !UUID.test(fileId) || (variant !== 'display' && variant !== 'thumb')) return gone();
  try {
    const res = await fetch(`${base}/api/v1/public/images/${fileId}/${variant}`, {
      redirect: 'manual',
      cache: 'no-store',
    });
    const location = res.headers.get('location');
    if (res.status !== 302 || !location) return gone();
    return new NextResponse(null, {
      status: 302,
      headers: { Location: location, 'Cache-Control': 'no-store' },
    });
  } catch {
    return new NextResponse(null, { status: 503, headers: { 'Retry-After': '60' } });
  }
}
