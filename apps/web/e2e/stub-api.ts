// Test double for the API in the web smoke: answers the server-side reads of the console
// (GET /api/v1/admin/me, the ADM-14 and ADM-15 lists, the image queue, the verification counts and
// GET /api/v1/app/status)
// with fixed rows. The real endpoints are covered by apps/api/test. The cookie value picks the
// staff role; an "expired" value answers 401 SESSION_EXPIRED with its reason, anything else 401.
// Browser-side writes are intercepted per test with page.route (see the specs).
import { createServer, type ServerResponse } from 'node:http';

export const STUB_PORT = 4100;
export const E2E_SESSION = 'e2e-staff-session';

const ROLES: Record<string, 'super_admin' | 'ops' | 'support'> = {
  [E2E_SESSION]: 'super_admin',
  'e2e-ops-session': 'ops',
  'e2e-support-session': 'support',
};
const NAMES = { super_admin: 'E2E Staff', ops: 'Meera Nair', support: 'Kabir Sethi' } as const;

const me = (role: 'super_admin' | 'ops' | 'support') => ({
  id: '00000000-0000-4000-8000-000000000e2e',
  name: NAMES[role],
  email: 'e2e@tatva.local',
  role,
  status: 'active',
  totp_enrolled: true,
  session_expires_at: '2099-01-01T00:00:00.000Z',
  idle_expires_at: '2099-01-01T00:00:00.000Z',
  active_grants: [],
});

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const category = (
  n: number,
  name: string,
  status: 'draft' | 'active' | 'inactive',
  extra: Record<string, unknown> = {},
) => ({
  id: id(n),
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  description: null,
  status,
  requires_registration: null,
  target_count: status === 'active' ? 40 : null,
  version: status === 'draft' ? 1 : 2,
  published_at: status === 'draft' ? null : '2026-10-01T04:30:00.000Z',
  sort_order: n,
  services_count: 0,
  verified_count: 0,
  updated_at: '2026-10-01T04:30:00.000Z',
  ...extra,
});
const locality = (n: number, name: string, extra: Record<string, unknown> = {}) => ({
  id: id(100 + n),
  city_slug: 'gurugram',
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  zone: 'Golf Course Road',
  pincode: null,
  sort_order: n,
  active: true,
  verified_professionals: 0,
  ...extra,
});

const CATEGORIES = [
  category(1, 'Interior Designers', 'active'),
  category(2, 'Solar Installers', 'draft'),
  category(3, 'Architect', 'active', {
    requires_registration: 'coa',
    version: 3,
    published_at: '2026-10-03T06:00:00.000Z',
    target_count: 20,
  }),
  category(4, 'Furniture', 'inactive'),
];
const SERVICES = [
  {
    id: id(201),
    category_id: id(3),
    slug: 'residential-architecture',
    name: 'Residential architecture',
    sort_order: 0,
    active: true,
    professionals_count: 0,
  },
];

const READS: Record<string, unknown> = {
  '/api/v1/admin/taxonomy/categories': { data: CATEGORIES },
  [`/api/v1/admin/taxonomy/services?category_id=${id(1)}`]: { data: [] },
  [`/api/v1/admin/taxonomy/services?category_id=${id(2)}`]: { data: [] },
  [`/api/v1/admin/taxonomy/services?category_id=${id(3)}`]: { data: SERVICES },
  [`/api/v1/admin/taxonomy/services?category_id=${id(4)}`]: { data: [] },
  '/api/v1/admin/locations': {
    data: [
      locality(1, 'Sector 43'),
      locality(2, 'DLF Phase 5', { pincode: '122009', verified_professionals: 4 }),
      locality(3, 'Sushant Lok Phase 1', { active: false }),
    ],
  },
  '/api/v1/admin/files/review': {
    data: [
      {
        file_id: id(31),
        purpose: 'portfolio',
        moderation_status: 'pending',
        owner_user_id: id(32),
        owner_name: 'Sharma Woodworks',
        width: 800,
        height: 600,
        created_at: '2026-10-15T08:00:00.000Z',
        project: { id: id(33), title: 'Kitchen in Sector 56', status: 'draft' },
      },
      {
        file_id: id(34),
        purpose: 'cover',
        moderation_status: 'pending',
        owner_user_id: id(35),
        owner_name: 'Asha Rao',
        width: 800,
        height: 600,
        created_at: '2026-10-16T08:00:00.000Z',
        project: null,
      },
    ],
    total: 2,
  },
};

// ADM-03 queue rows (route 6), relative to the time of the request. The pending count (3, one
// past 24 hours) is also the rail badge (D-P7-55). Search "stub-error" answers 500.
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
function queueRows() {
  const row = (
    n: number,
    name: string,
    category: string,
    status: 'pending' | 'needs_more' | 'verified' | 'rejected',
    submittedMs: number,
    extra: Record<string, unknown> = {},
  ) => ({
    id: id(n),
    kind: 'initial',
    status,
    professional: {
      id: id(n + 100),
      display_name: name,
      business_name: null,
      primary_category: { id: id(n + 200), name: category },
    },
    submitted_at: ago(submittedMs),
    waiting_s: Math.floor(submittedMs / 1000),
    sla_due_at: ago(submittedMs - 24 * HOUR),
    sla_breached: status === 'pending' && submittedMs > 24 * HOUR,
    replaced_at: null,
    documents_count: 2,
    documents_scanning: 0,
    possible_duplicate: false,
    requires_coa: false,
    decided_at: null,
    decided_by_name: null,
    ...extra,
  });
  return [
    row(51, 'Anil Verma Interiors', 'Interior Designer', 'pending', 31 * HOUR),
    row(52, 'Sharma Woodworks', 'Carpenter', 'pending', 6 * HOUR, { replaced_at: ago(6 * HOUR) }),
    row(53, 'Deepak Yadav', 'Tile and stone contractor', 'pending', 42 * 60_000, {
      professional: {
        id: id(153),
        display_name: 'Deepak Yadav',
        business_name: 'Gurugram Tile and Stone Works',
        primary_category: { id: id(253), name: 'Tile and stone contractor' },
      },
      possible_duplicate: true,
      documents_scanning: 1,
    }),
    row(54, 'Ritu Malhotra Design', 'Interior Designer', 'needs_more', 70 * HOUR, {
      decided_at: ago(43 * HOUR),
      decided_by_name: 'Meera Nair',
    }),
    row(55, 'Meera Krishnan Design Studio', 'Interior Designer', 'verified', 30 * HOUR, {
      decided_at: ago(20 * HOUR),
      decided_by_name: 'Meera Nair',
    }),
    row(56, 'Decor Point Gurugram', 'Interior Designer', 'rejected', 50 * HOUR, {
      decided_at: ago(40 * HOUR),
      decided_by_name: 'Kabir Sethi',
    }),
  ];
}

function queue(search: URLSearchParams) {
  const all = queueRows();
  const status = search.get('status') ?? 'pending';
  const kind = search.get('kind');
  const q = search.get('q')?.toLowerCase();
  let items = all.filter((r) => r.status === status);
  if (kind === 're_review') items = items.filter((r) => r.kind === 're_review' || r.replaced_at);
  if (kind === 'initial') items = items.filter((r) => r.kind === 'initial' && !r.replaced_at);
  if (search.get('past_24h') === 'true') items = items.filter((r) => r.sla_breached);
  if (q) {
    items = items.filter((r) =>
      [r.professional.display_name, r.professional.business_name].some((v) =>
        v?.toLowerCase().includes(q),
      ),
    );
  }
  const open = status === 'pending' || status === 'needs_more';
  if (open && search.get('sort') === 'newest') items = [...items].reverse();
  return {
    items,
    counts: {
      pending: all.filter((r) => r.status === 'pending').length,
      needs_more: all.filter((r) => r.status === 'needs_more').length,
      past_24h: all.filter((r) => r.sla_breached).length,
    },
    total: items.length,
    page: Number(search.get('page') ?? 1),
  };
}

const STATUS = {
  maintenance: { enabled: false, message_key: null, starts_at: null, ends_at: null },
  server_time: '2026-10-16T00:00:00.000Z',
  min_supported_version: { ios: '1.0.0', android: '1.0.0' },
  latest_version: { ios: '1.0.0', android: '1.0.0' },
};

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const error = (code: string, details: Record<string, unknown> = {}) => ({
  error: { code, message: code, details, request_id: 'e2e' },
});

createServer((req, res) => {
  if (req.url === '/healthz') return res.writeHead(200).end('ok');
  if (req.method === 'GET' && req.url === '/api/v1/app/status') return json(res, 200, STATUS);
  const cookie = /__Host-tatva_admin=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
  if (cookie.startsWith('e2e-expired-')) {
    return json(
      res,
      401,
      error('SESSION_EXPIRED', { reason: cookie.slice('e2e-expired-'.length) }),
    );
  }
  const role = ROLES[cookie];
  if (!role) return json(res, 401, error('UNAUTHENTICATED'));
  if (req.method === 'GET' && req.url === '/api/v1/admin/me') return json(res, 200, me(role));
  if (req.method === 'GET' && req.url === '/api/v1/admin/taxonomy/categories') {
    // Support never sees the internal target (12 §8.5 item 3).
    const rows = CATEGORIES.map((c) => (role === 'support' ? { ...c, target_count: null } : c));
    return json(res, 200, { data: rows });
  }
  const url = new URL(req.url ?? '/', 'http://stub');
  if (req.method === 'GET' && url.pathname === '/api/v1/admin/verifications') {
    if (role === 'support') return json(res, 403, error('STAFF_ROLE_REQUIRED'));
    if (url.searchParams.get('q') === 'stub-error') return json(res, 500, error('INTERNAL_ERROR'));
    return json(res, 200, queue(url.searchParams));
  }
  const read = READS[req.url ?? ''];
  if (req.method === 'GET' && read) return json(res, 200, read);
  json(res, 404, error('NOT_FOUND'));
}).listen(STUB_PORT, '127.0.0.1');
