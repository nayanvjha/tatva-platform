// Test double for the API in the web smoke: answers GET /api/v1/admin/me and the ADM-14 and
// ADM-15 reads (fixed rows; the real endpoints are covered by apps/api/test/admin-taxonomy.e2e.test.ts).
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

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const category = (n: number, name: string, status: 'draft' | 'active') => ({
  id: id(n),
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  description: null,
  status,
  requires_registration: null,
  target_count: status === 'active' ? 40 : null,
  version: status === 'active' ? 2 : 1,
  published_at: status === 'active' ? '2026-10-01T04:30:00.000Z' : null,
  sort_order: n,
  services_count: 0,
  verified_count: 0,
  updated_at: '2026-10-01T04:30:00.000Z',
});
const locality = (n: number, name: string) => ({
  id: id(100 + n),
  city_slug: 'gurugram',
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  zone: 'Golf Course Road',
  pincode: null,
  sort_order: n,
  active: true,
  verified_professionals: 0,
});
const READS: Record<string, unknown> = {
  '/api/v1/admin/taxonomy/categories': {
    data: [category(1, 'Interior Designers', 'active'), category(2, 'Solar Installers', 'draft')],
  },
  [`/api/v1/admin/taxonomy/services?category_id=${id(1)}`]: { data: [] },
  '/api/v1/admin/locations': { data: [locality(1, 'Sector 43'), locality(2, 'DLF Phase 5')] },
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
  const read = READS[req.url ?? ''];
  if (req.method === 'GET' && read && cookie.includes(`=${E2E_SESSION}`)) {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(read));
  }
  res.writeHead(401, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      error: { code: 'UNAUTHENTICATED', message: 'Sign in', details: null, request_id: 'e2e' },
    }),
  );
}).listen(STUB_PORT, '127.0.0.1');
