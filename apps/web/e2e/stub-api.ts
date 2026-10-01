// Test double for the API in the web smoke: answers GET /api/v1/admin/me only.
// A request carrying the e2e cookie value gets a fixed super admin; anything else gets 401.
// The real endpoint is covered by apps/api/test/staff.e2e.test.ts.
import { createServer } from 'node:http';

export const STUB_PORT = 4100;
export const E2E_SESSION = 'e2e-staff-session';

const me = {
  id: '00000000-0000-4000-8000-000000000e2e',
  name: 'E2E Staff',
  email: 'e2e@tatva.local',
  role: 'super_admin',
  status: 'active',
  totp_enrolled: true,
  session_expires_at: '2099-01-01T00:00:00.000Z',
  idle_expires_at: '2099-01-01T00:00:00.000Z',
  active_grants: [],
};

createServer((req, res) => {
  if (req.url === '/healthz') return res.writeHead(200).end('ok');
  const cookie = req.headers.cookie ?? '';
  if (
    req.method === 'GET' &&
    req.url === '/api/v1/admin/me' &&
    cookie.includes(`=${E2E_SESSION}`)
  ) {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(me));
  }
  res.writeHead(401, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      error: { code: 'UNAUTHENTICATED', message: 'Sign in', details: null, request_id: 'e2e' },
    }),
  );
}).listen(STUB_PORT, '127.0.0.1');
