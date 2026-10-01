/** Liveness for Caddy and the deploy script; answers on any host and carries no data. */
export function GET() {
  return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}
