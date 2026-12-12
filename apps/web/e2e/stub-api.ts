// Test double for the API in the web smoke: answers the server-side reads of the console
// (GET /api/v1/admin/me, the ADM-14 and ADM-15 lists, the image queue, the verification counts and
// GET /api/v1/app/status)
// with fixed rows. The real endpoints are covered by apps/api/test. The cookie value picks the
// staff role; an "expired" value answers 401 SESSION_EXPIRED with its reason, anything else 401.
// Browser-side writes are intercepted per test with page.route (see the specs).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export const STUB_PORT = 4100;
export const E2E_SESSION = 'e2e-staff-session';

const ROLES: Record<string, 'super_admin' | 'ops' | 'support'> = {
  [E2E_SESSION]: 'super_admin',
  'e2e-ops-session': 'ops',
  'e2e-support-session': 'support',
  // P14 7.6: Today scenarios for the server-rendered frames (operations.spec.ts).
  'e2e-ops-clear-session': 'ops',
  'e2e-ops-partial-session': 'ops',
  'e2e-ops-down-session': 'ops',
  'e2e-super-maint-session': 'super_admin',
  'e2e-ops-maint-session': 'ops',
  // P14 7.7: a session that goes idle in 90 seconds (the idle warning).
  'e2e-ops-idle-session': 'ops',
};
type Scenario = 'default' | 'clear' | 'partial' | 'down' | 'maint';
const scenarioOf = (cookie: string): Scenario =>
  cookie.includes('-clear-')
    ? 'clear'
    : cookie.includes('-partial-')
      ? 'partial'
      : cookie.includes('-down-')
        ? 'down'
        : cookie.includes('-maint-')
          ? 'maint'
          : 'default';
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

const style = (n: number, name: string, status: string, projects: number) => ({
  id: id(n),
  slug: name.toLowerCase(),
  name,
  descriptor: null,
  status,
  sort_order: n,
  replacement_id: null,
  introduced_in: 3,
  retired_in: null,
  projects_count: projects,
  updated_at: '2026-10-20T05:00:00.000Z',
});
const idea = (n: number, title: string, excludedAt: string | null) => ({
  portfolio_image_id: id(n),
  file_id: id(n + 100),
  project_id: id(n + 200),
  project_title: title,
  professional_id: id(32),
  professional_name: 'Sharma Woodworks',
  room_type: 'Kitchen',
  styles: ['Modern'],
  tags: [{ tag_id: id(n + 300), name: 'Island', kind: 'feature', source: 'professional' }],
  excluded_at: excludedAt,
});
// TC2.4 Studio console fixtures.
const studioCategory = (
  n: number,
  slug: string,
  name: string,
  status: 'draft' | 'active' | 'inactive',
  counts: [number, number],
) => ({
  id: id(n),
  slug,
  name,
  descriptor: null,
  room_types: slug === 'pooja-corners' ? ['pooja'] : ['living'],
  status,
  sort_order: n,
  designs_count: counts[0],
  published_count: counts[1],
  updated_at: '2026-11-03T05:00:00.000Z',
});
const studioDesign = (
  n: number,
  title: string,
  status: 'draft' | 'published' | 'hidden',
  extra: Record<string, unknown> = {},
) => ({
  id: id(n),
  status,
  title,
  summary: null,
  category: { id: id(71), slug: 'living-rooms', name: 'Living rooms', status: 'active' },
  portfolio_image_id: id(n + 100),
  eligible: true,
  project_title: 'Courtyard bungalow',
  professional_name: 'Kavya Interiors',
  room_type: 'living',
  is_seed: false,
  published_at: status === 'draft' ? null : '2026-11-01T05:00:00.000Z',
  updated_at: '2026-11-03T05:00:00.000Z',
  ...extra,
});
const removal = (n: number, kind: string, extra: Record<string, unknown> = {}) => ({
  id: id(n),
  target_kind: 'file',
  target_id: id(31),
  kind,
  reference: null,
  received_at: '2026-10-20T04:00:00.000Z',
  due_at: '2026-10-20T07:00:00.000Z',
  acknowledge_due_at: null,
  acknowledged_at: null,
  resolved_at: null,
  resolution: null,
  resolution_note: null,
  status: 'open',
  overdue: false,
  staff_id: id(70),
  created_at: '2026-10-20T04:05:00.000Z',
  ...extra,
});

// MB-8 T18: one AI run row as GET /admin/ai/runs answers it (AdminAiRunRow, no output).
const aiRun = (
  n: number,
  capability: string,
  status: string,
  extra: Record<string, unknown> = {},
) => ({
  id: id(n),
  capability,
  status,
  provider: 'fake',
  model_id: 'fake-image-1',
  region: 'ap-south-1',
  prompt_version: `${capability}@3`,
  data_left_india: false,
  attempt: 1,
  tokens_in: 1200,
  tokens_out: 300,
  images_out: 0,
  cost_paise: 35,
  latency_ms: 4200,
  error_code: null,
  created_at: '2026-10-26T09:30:00.000Z',
  finished_at: '2026-10-26T09:30:04.000Z',
  ...extra,
});

// TC3.5 library console fixtures (ADM-30 to ADM-32).
const libraryCounts = (over: Record<string, number>) => ({
  research_reference: 0,
  awaiting_permission: 0,
  permission_granted: 0,
  licensed: 0,
  uploaded: 0,
  metadata_pending: 0,
  under_review: 0,
  approved: 0,
  published: 0,
  rejected: 0,
  expired: 0,
  takedown_requested: 0,
  removed: 0,
  ...over,
});
const libraryAsset = (
  n: number,
  title: string | null,
  status: string,
  extra: Record<string, unknown> = {},
) => ({
  id: id(n),
  status,
  source_id: id(201),
  licence_id: id(211),
  file_id: id(n + 100),
  reference_url: null,
  original_creator: null,
  provider_asset_id: null,
  title,
  summary: null,
  room_type: 'balcony',
  // EC-007 part 1 (migration 0044): the three tag bands, none set on these fixtures.
  home_type_band: null,
  budget_band: null,
  room_size_band: null,
  category_id: id(71),
  research_notes: null,
  trend_label: null,
  content_kind: 'editorial',
  product: null,
  quality: null,
  checklist: null,
  studio_design_id: null,
  approved_by_staff: null,
  published_at: null,
  expires_at: null,
  removed_at: null,
  created_by_staff: null,
  created_at: '2026-11-05T05:00:00.000Z',
  updated_at: '2026-11-05T05:00:00.000Z',
  ...extra,
});
const librarySource = {
  id: id(201),
  channel: 'tatva_editorial',
  name: 'Tatva editorial',
  agreement_ref: 'TATVA-ED-1',
  professional_id: null,
  status: 'active',
  notes: null,
  created_by_staff: null,
  created_at: '2026-11-05T05:00:00.000Z',
  updated_at: '2026-11-05T05:00:00.000Z',
};
const libraryLicence = {
  id: id(211),
  source_id: id(201),
  licence_type: 'tatva-assignment',
  rights_holder: 'Tatva Environment',
  creator_name: null,
  original_source_url: null,
  allowed_display: true,
  allowed_commercial: true,
  allowed_edit: true,
  allowed_ai_features: false,
  allowed_ai_training: false,
  attribution_required: true,
  attribution_text: 'Photo for Tatva (staging test image)',
  attribution_url: null,
  hotlink_only: false,
  starts_at: '2026-11-05T05:00:00.000Z',
  expires_at: null,
  review_due_at: '2027-11-05T05:00:00.000Z',
  takedown_contact: null,
  evidence_file_id: null,
  created_by_staff: null,
  created_at: '2026-11-05T05:00:00.000Z',
  updated_at: '2026-11-05T05:00:00.000Z',
};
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
    oldest_waiting_at: '2026-11-30T06:00:00.000Z',
  },
  // MB-6 content screens (styles, Ideas, removal requests, duplicates).
  '/api/v1/admin/files/review?filter=duplicates': {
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
        duplicate_of: [{ file_id: id(36), kind: 'exact', distance: 0 }],
      },
    ],
    total: 1,
    oldest_waiting_at: '2026-11-30T06:00:00.000Z',
  },
  '/api/v1/admin/taxonomy/styles': {
    data: [
      style(41, 'Modern', 'active', 4),
      style(42, 'Japandi', 'draft', 0),
      { ...style(43, 'Colonial', 'inactive', 0), replacement_id: id(41), retired_in: 5 },
    ],
  },
  '/api/v1/admin/ideas?state=eligible&page=1': {
    data: [idea(51, 'Kitchen in Sector 56', null)],
    total: 1,
    page: 1,
  },
  '/api/v1/admin/ideas?state=excluded&page=1': {
    data: [idea(52, 'Bathroom in DLF Phase 5', '2026-10-21T05:00:00.000Z')],
    total: 1,
    page: 1,
  },
  '/api/v1/admin/studio/categories': {
    data: [
      studioCategory(71, 'living-rooms', 'Living rooms', 'active', [2, 1]),
      studioCategory(72, 'pooja-corners', 'Pooja corners', 'active', [1, 1]),
      studioCategory(73, 'courtyards', 'Courtyards', 'draft', [0, 0]),
    ],
  },
  '/api/v1/admin/studio/designs?page=1': {
    data: [
      studioDesign(81, 'Lime plaster living room', 'draft'),
      studioDesign(82, 'Carved pooja niche', 'published', {
        category: { id: id(72), slug: 'pooja-corners', name: 'Pooja corners', status: 'active' },
        room_type: 'pooja',
      }),
      studioDesign(83, 'Cane bench corner', 'draft', { eligible: false }),
    ],
    total: 3,
    page: 1,
    counts: { draft: 2, published: 1, hidden: 0 },
  },
  '/api/v1/admin/studio/library/sources': { data: [librarySource] },
  '/api/v1/admin/studio/library/licences': { data: [libraryLicence] },
  '/api/v1/admin/studio/library/assets?page=1': {
    data: [
      libraryAsset(221, 'Planted balcony', 'approved'),
      libraryAsset(222, null, 'research_reference', {
        file_id: null,
        licence_id: null,
        source_id: null,
        reference_url: 'https://www.pinterest.com/pin/12345',
      }),
    ],
    total: 2,
    page: 1,
    counts: libraryCounts({ approved: 1, research_reference: 1 }),
  },
  '/api/v1/admin/studio/library/assets?status=published&page=1': {
    data: [],
    total: 0,
    page: 1,
    counts: libraryCounts({ approved: 1, research_reference: 1 }),
  },
  [`/api/v1/admin/studio/library/assets/${id(221)}`]: {
    asset: libraryAsset(221, 'Planted balcony', 'approved', { checklist: {} }),
    source: librarySource,
    licence: libraryLicence,
    file: {
      id: id(321),
      source_kind: 'tatva_owned',
      scan_status: 'clean',
      moderation_status: 'approved',
      width: 1600,
      height: 1179,
      rights: null,
      rights_complete: true,
      rights_missing: [],
    },
    events: [
      {
        id: 1,
        asset_id: id(221),
        from_status: 'under_review',
        to_status: 'approved',
        actor_type: 'staff',
        staff_id: id(9),
        reason: 'Checked the photo and the licence.',
        details: null,
        created_at: '2026-11-05T05:00:00.000Z',
      },
    ],
  },
  [`/api/v1/admin/studio/library/assets/${id(222)}`]: {
    asset: libraryAsset(222, null, 'research_reference', {
      file_id: null,
      licence_id: null,
      source_id: null,
      reference_url: 'https://www.pinterest.com/pin/12345',
    }),
    source: null,
    licence: null,
    file: null,
    events: [],
  },
  '/api/v1/admin/studio/library/duplicates?page=1': { data: [], total: 0, page: 1 },
  '/api/v1/admin/studio/candidates?page=1': {
    data: [
      {
        portfolio_image_id: id(91),
        project_title: 'Kitchen in Sector 56',
        professional_name: 'Sharma Woodworks',
        room_type: 'kitchen',
        caption: 'Olive shutters',
        published_at: '2026-10-30T05:00:00.000Z',
      },
    ],
    total: 1,
    page: 1,
  },
  '/api/v1/admin/removal-requests?status=open': {
    data: [
      removal(61, 'government_order', { reference: 'MEITY-2026-114', overdue: true }),
      removal(62, 'rights_holder', {
        reference: 'DMCA-7',
        due_at: '2099-01-04T04:00:00.000Z',
        acknowledge_due_at: '2099-01-02T04:00:00.000Z',
      }),
    ],
    overdue_count: 1,
  },
  '/api/v1/admin/removal-requests?status=overdue': {
    data: [removal(61, 'government_order', { reference: 'MEITY-2026-114', overdue: true })],
    overdue_count: 1,
  },
  '/api/v1/admin/removal-requests?status=resolved': { data: [], overdue_count: 1 },
  // MB-8 T18: the AI runs list, provenance only (no `output` without `include=output`).
  '/api/v1/admin/ai/runs?limit=50': {
    data: [
      aiRun(81, 'room_redesign', 'done', { images_out: 2, cost_paise: 120 }),
      aiRun(82, 'room_analysis', 'blocked_policy', { data_left_india: true }),
    ],
    next_cursor: null,
  },
  // ARD 12: the eval runs list, one fake run with two pairs (the same row as e2e/eval-fixtures.ts,
  // which the review spec uses for the browser calls; kept inline so this file has no imports).
  '/api/v1/admin/ai/eval-runs': {
    data: [
      {
        id: id(121),
        capability: 'room_redesign',
        set_version: 'room-image/v1',
        created_at: '2026-11-25T06:00:00.000Z',
        case_count: 2,
        pair_count: 2,
        rated_by_me: 0,
        real: false,
      },
    ],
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

// ---------------------------------------------------------------------------------------------
const pid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-09-08T05:30:00.000Z';
export const PUBLIC_PROJECT = pid(9501);
export const HELD_PROJECT = pid(9599);

const ref = (n: number, name: string) => ({
  id: pid(n),
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  name,
});
const img = (n: number, extra: Record<string, unknown> = {}) => ({
  id: pid(9600 + n),
  file_id: pid(9700 + n),
  url: `http://127.0.0.1:4100/img/${n}.jpg`,
  width: 1600,
  height: 1200,
  alt: `Photo ${n} of 4, Compact modular kitchen for a 3 BHK`,
  caption: null,
  crop: null,
  pair: null,
  ...extra,
});

export const PROFILE = {
  id: pid(9001),
  slug: 'rohit-bansal',
  display_name: 'Rohit Bansal',
  business_name: 'Studio Aangan',
  headline: null,
  bio: 'We design calm, practical homes for families in Gurugram.',
  primary_category: ref(9100, 'Interior Designer'),
  categories: [ref(9100, 'Interior Designer'), ref(9101, 'Modular kitchens')],
  services: [ref(9200, 'Full-home interiors'), ref(9201, 'Wardrobes and storage')],
  localities: [ref(9300, 'Sushant Lok'), ref(9301, 'DLF Phase 2'), ref(9302, 'Golf Course Road')],
  years_experience: 12,
  team_size: 6,
  cover: {
    file_id: pid(9800),
    url: 'http://127.0.0.1:4100/img/cover.jpg',
    width: 2048,
    height: 1536,
    alt: 'Work by Rohit Bansal: Compact modular kitchen for a 3 BHK',
  },
  verification: {
    verified_at: AT,
    checked_doc_types: ['gov_photo_id', 'gst_certificate'],
    coa_checked_at: null,
    references_confirmed: 0,
    checks: [
      { kind: 'gov_photo_id', doc_type: 'gov_photo_id', count: null, checked_at: AT },
      { kind: 'business_proof', doc_type: 'gst_certificate', count: null, checked_at: AT },
    ],
  },
  first_reply_median_s: null,
  is_sample: false,
  projects: [
    {
      id: PUBLIC_PROJECT,
      title: 'Compact modular kitchen for a 3 BHK',
      room_type: 'kitchen',
      cover: {
        file_id: pid(9701),
        url: 'http://127.0.0.1:4100/img/1.jpg',
        width: 1600,
        height: 1200,
        alt: 'Work by Rohit Bansal: Compact modular kitchen for a 3 BHK',
      },
      image_count: 4,
      ai_edited: true,
      first_published_at: AT,
    },
  ],
  share_url: 'http://localhost:3000/professionals/rohit-bansal',
  viewer: null,
};

const HINDI = {
  ...PROFILE,
  slug: 'rohit-hindi',
  display_name: 'रोहित बंसल',
  business_name: 'स्टूडियो आँगन',
  cover: null,
  projects: [],
};

const PROJECT = {
  id: PUBLIC_PROJECT,
  title: 'Compact modular kitchen for a 3 BHK',
  room_type: 'kitchen',
  locality: ref(9301, 'DLF Phase 2'),
  year: 2025,
  description: 'A 9 by 11 foot kitchen that needed room for two cooks.',
  ai_edited: true,
  first_published_at: AT,
  professional: {
    id: PROFILE.id,
    slug: PROFILE.slug,
    display_name: PROFILE.display_name,
    primary_category: PROFILE.primary_category,
  },
  images: [
    img(1, { caption: 'Tall storage around the door.' }),
    img(2),
    img(3, { pair: { key: pid(9900), role: 'before', with_image_id: pid(9604) } }),
    img(4, { pair: { key: pid(9900), role: 'after', with_image_id: pid(9603) } }),
  ],
  cover_image_id: pid(9601),
  is_sample: false,
  viewer: null,
};

const SITEMAPS: Record<string, unknown> = {
  listings: { entries: [] },
  professionals: { entries: [{ path: '/professionals/rohit-bansal', lastmod: AT }] },
  projects: {
    entries: [{ path: `/professionals/rohit-bansal/work/${PUBLIC_PROJECT}`, lastmod: AT }],
  },
};

const send = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};
const notFound = (res: ServerResponse) =>
  send(res, 404, {
    error: { code: 'NOT_FOUND', message: 'NOT_FOUND', details: {}, request_id: 'e2e' },
  });

/** Answers a public read; false when the path is not one of these routes. */
/** MB-2 stand-ins for the versioned public image: a fixed version and a few WebP-looking bytes. */
export const STUB_IMAGE_VERSION = 'abcdef12';
const STUB_WEBP = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 stub-image-bytes');

export function publicRoute(path: string, res: ServerResponse, ifNoneMatch?: string): boolean {
  let m = /^\/api\/v1\/professionals\/([a-z0-9-]+)$/.exec(path);
  if (m) {
    const slug = m[1];
    if (slug === PROFILE.slug) send(res, 200, PROFILE);
    else if (slug === HINDI.slug) send(res, 200, HINDI);
    else if (slug === 'studio-aangan-old')
      send(
        res,
        301,
        { canonical_slug: PROFILE.slug },
        { location: `/api/v1/professionals/${PROFILE.slug}` },
      );
    else if (slug === 'broken-pro')
      send(res, 500, {
        error: { code: 'INTERNAL_ERROR', message: 'x', details: {}, request_id: 'e2e' },
      });
    else notFound(res);
    return true;
  }
  m = /^\/api\/v1\/portfolio-projects\/([0-9a-f-]+)$/.exec(path);
  if (m) {
    if (m[1] === PUBLIC_PROJECT) send(res, 200, PROJECT);
    else notFound(res);
    return true;
  }
  // MB-2 delivery: w400 and w800 redirect to the versioned address, which streams the bytes.
  m = /^\/api\/v1\/public\/images\/([0-9a-f-]+)\/(w400|w800)$/.exec(path);
  if (m) {
    res.writeHead(302, {
      location: `/api/v1/public/images/${m[1]}/${m[2]}/${STUB_IMAGE_VERSION}`,
      'cache-control': 'no-store',
    });
    res.end();
    return true;
  }
  m = /^\/api\/v1\/public\/images\/([0-9a-f-]+)\/(w400|w800)\/([0-9a-f]{8})$/.exec(path);
  if (m) {
    if (m[3] !== STUB_IMAGE_VERSION) notFound(res);
    else {
      const etag = `"${m[2]}-${STUB_IMAGE_VERSION}"`;
      const headers = { 'cache-control': 'public, max-age=31536000, immutable', etag };
      if (ifNoneMatch === etag) res.writeHead(304, headers).end();
      else
        res
          .writeHead(200, {
            ...headers,
            'content-type': 'image/webp',
            'content-length': STUB_WEBP.length,
          })
          .end(STUB_WEBP);
    }
    return true;
  }
  m = /^\/api\/v1\/public\/images\/([0-9a-f-]+)\/(display|thumb)$/.exec(path);
  if (m) {
    // A stand-in for the signed storage link: a same-origin brand image the CSP allows.
    res.writeHead(302, { location: '/brand/tatva-share.png', 'cache-control': 'no-store' });
    res.end();
    return true;
  }
  m = /^\/api\/v1\/seo\/sitemap\/(\w+)$/.exec(path);
  if (m) {
    const body = SITEMAPS[m[1]!];
    if (body) send(res, 200, body);
    else
      send(res, 400, {
        error: { code: 'VALIDATION_FAILED', message: 'x', details: {}, request_id: 'e2e' },
      });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// P14 7.6: ADM-02 Today, ADM-04 browse (server reads). Browser writes and the ADM-25 record are
// routed per test (operations.spec.ts).

const MAINT_ON = {
  enabled: true,
  message_key: null,
  starts_at: '2026-10-28T06:00:00.000Z',
  ends_at: null,
};
const MAINT_OFF = { enabled: false, message_key: null, starts_at: null, ends_at: null };

function dashboard(role: 'super_admin' | 'ops' | 'support', scenario: Scenario) {
  const pending = queueRows().filter((r) => r.status === 'pending');
  const clear = scenario === 'clear';
  const verifications =
    role === 'support'
      ? null
      : {
          pending: clear ? 0 : pending.length,
          needs_more: 1,
          re_review: 0,
          oldest_age_s: clear ? null : Math.max(...pending.map((r) => r.waiting_s)),
          over_sla: clear ? 0 : pending.filter((r) => r.sla_breached).length,
        };
  const reports =
    scenario === 'partial'
      ? null
      : {
          open: clear ? 0 : 2,
          in_review: 0,
          high_severity: 0,
          auto_hidden: clear ? 0 : 1,
          oldest_age_s: clear ? null : 6 * 3600,
          over_24h: 0,
        };
  return {
    total_waiting: 0,
    oldest: null,
    verifications,
    reports,
    held_images: clear ? { count: 0, oldest_age_s: null } : { count: 1, oldest_age_s: 2 * 3600 },
    data_requests: null,
    category_density:
      role === 'support'
        ? null
        : [
            {
              category_id: id(1),
              name: 'Interior Designers',
              status: 'active',
              verified: 12,
              pending: 3,
              target_count: 40,
            },
          ],
    maintenance_enabled: scenario === 'maint',
    failed_sections: scenario === 'partial' ? ['reports'] : [],
    generated_at: new Date().toISOString(),
  };
}

function reportsList(search: URLSearchParams, scenario: Scenario) {
  const filter = search.get('filter');
  const report = (n: number, target: string, reason: string, ageH: number, extra = {}) => ({
    kind: 'report',
    id: id(n),
    target_type: target,
    target_id: id(n + 50),
    reason,
    severity: 'normal',
    status: 'open',
    created_at: ago(ageH * HOUR),
    age_s: Math.round(ageH * 3600),
    auto_hidden_at: null,
    open_reports_on_target: 1,
    assigned_staff: null,
    subject: { user_id: id(n + 70), role: 'professional' },
    past_sla: false,
    ...extra,
  });
  const held = {
    kind: 'held_image',
    file_id: id(431),
    context: 'portfolio_image',
    portfolio_image_id: id(432),
    project_id: id(433),
    professional_id: id(434),
    held_at: ago(2 * HOUR),
    age_s: 2 * 3600,
    severity: 'normal',
  };
  const project = report(411, 'portfolio_project', 'copyright', 4, {
    auto_hidden_at: ago(4 * HOUR),
    open_reports_on_target: 3,
  });
  const message = report(412, 'message', 'abuse', 6, {
    severity: 'high',
    assigned_staff: { id: id(90), name: 'Kabir Sethi' },
  });
  const photo = report(413, 'portfolio_image', 'inappropriate', 2, {
    severity: 'high',
    auto_hidden_at: ago(2 * HOUR),
    open_reports_on_target: 3,
  });
  const ai = report(414, 'ai_output', 'inappropriate', 5, {
    subject: { user_id: null, role: null },
  });
  const user = report(415, 'user', 'fake', 1);
  const board = report(416, 'board', 'spam', 26, { past_sla: true });
  const all = [message, photo, project, board, ai, user, held];
  const decided = [
    report(417, 'message', 'abuse', 30, { status: 'actioned', severity: 'high' }),
    report(418, 'user', 'fake', 50, { status: 'dismissed' }),
  ];
  const tabs: Record<string, unknown[]> = {
    all,
    // Today reads this tab (today.spec.ts): the project first, then the message.
    reports: [project, message],
    auto_hidden: [photo, project],
    held_images: [held],
    high_severity: [message, photo],
    past_sla: [board],
  };
  const status = search.get('status');
  let data: Record<string, unknown>[] = (
    status ? decided.filter((d) => d.status === status) : (tabs[filter ?? 'all'] ?? all)
  ) as Record<string, unknown>[];
  const type = search.get('target_type');
  const reason = search.get('reason');
  if (type) data = data.filter((d) => d.target_type === type);
  if (reason) data = data.filter((d) => d.reason === reason);
  if (scenario === 'clear') data = [];
  const counts = Object.fromEntries(
    Object.entries(tabs).map(([k, v]) => [k, scenario === 'clear' ? 0 : v.length]),
  );
  return { data, next_cursor: null, counts };
}

const person = (n: number, name: string | null, extra: Record<string, unknown> = {}) => ({
  id: id(n),
  name,
  roles: ['professional'],
  status: 'active',
  suspended_at: null,
  verification_status: 'verified',
  created_at: '2026-09-15T06:00:00.000Z',
  last_seen_at: null,
  ...extra,
});

/** GET /admin/users: a filter-only browse (never a name or phone). */
function usersBrowse(search: URLSearchParams) {
  const rows = [
    person(461, 'Rohit Bansal', {
      status: 'suspended',
      suspended_at: '2026-10-03T06:00:00.000Z',
    }),
    person(462, 'Deepak Yadav', {
      status: 'suspended',
      suspended_at: '2026-10-01T06:00:00.000Z',
      verification_status: 'rejected',
    }),
    person(463, 'Priya Mehta', {
      roles: ['homeowner'],
      verification_status: null,
      status: 'deletion_pending',
    }),
  ];
  const status = search.get('status');
  const role = search.get('role');
  return {
    data: rows.filter((r) => (!status || r.status === status) && (!role || r.roles.includes(role))),
    next_cursor: null,
  };
}

/** Answers the P14 reads; false when the request is not one of them. */
function operationsRoute(
  url: URL,
  method: string,
  role: 'super_admin' | 'ops' | 'support',
  scenario: Scenario,
  res: ServerResponse,
): boolean {
  if (method !== 'GET') return false;
  if (url.pathname === '/api/v1/admin/dashboard') {
    if (scenario === 'down') json(res, 500, error('INTERNAL_ERROR'));
    else json(res, 200, dashboard(role, scenario));
    return true;
  }
  if (url.pathname === '/api/v1/admin/reports') {
    if (scenario === 'down') json(res, 500, error('INTERNAL_ERROR'));
    else json(res, 200, reportsList(url.searchParams, scenario));
    return true;
  }
  if (url.pathname === '/api/v1/admin/settings/maintenance') {
    if (role !== 'super_admin') json(res, 403, error('STAFF_ROLE_REQUIRED'));
    else json(res, 200, scenario === 'maint' ? MAINT_ON : MAINT_OFF);
    return true;
  }
  if (url.pathname === '/api/v1/admin/users') {
    json(res, 200, usersBrowse(url.searchParams));
    return true;
  }
  return false;
}

// ARD 13: the staff AI controls reads (run detail, metrics, settings, prompts). Writes are browser
// calls intercepted by the specs. No key value appears anywhere: adapters carry set_up only.
const AI_SETTINGS_VIEW = {
  kill_switch: false,
  paused_capabilities: [],
  envelope_paise_month: 1_500_000,
  month_spend_paise: 32_400,
  routes: {
    room_analysis: { primary: 'anthropic', model_id: 'claude-sonnet-5-5', region: 'global' },
    room_redesign: { primary: 'gemini', model_id: 'gemini-nano-banana-2.1', region: 'global' },
  },
  providers: { anthropic: { enabled: true }, gemini: { enabled: true } },
  capabilities: { room_analysis: true, room_redesign: true, room_edit: false },
  active_prompts: { room_redesign: 'c4' },
  adapters: [
    { name: 'anthropic', set_up: true },
    { name: 'gemini', set_up: false },
    { name: 'openai-image', set_up: false },
  ],
  pickup: { api_cache_ms: 30_000, worker: 'every_job' },
};
const AI_REQUEST_ID = '11111111-2222-4333-8444-555555555555';
function aiRunDetail(n: number) {
  return {
    run: {
      ...aiRun(n, 'room_redesign', 'done', { images_out: 2, cost_paise: 120 }),
      parent_run_id: null,
      started_at: '2026-10-26T09:30:01.000Z',
      nonce_set: true,
      reserved_paise: 0,
      answered_model: null,
    },
    request_id: AI_REQUEST_ID,
    params: null,
    param_keys: ['controls', 'prompt'],
    events: [
      {
        id: id(n + 300),
        step: 'provider',
        started_at: '2026-10-26T09:30:02.000Z',
        finished_at: '2026-10-26T09:30:04.000Z',
        outcome: 'ok',
        provider: 'fake',
        latency_ms: 2000,
        request_id: AI_REQUEST_ID,
        detail: { attempt: 1 },
      },
      {
        id: id(n + 301),
        step: 'storing',
        started_at: '2026-10-26T09:30:04.000Z',
        finished_at: '2026-10-26T09:30:04.500Z',
        outcome: 'ok',
        provider: null,
        latency_ms: 500,
        request_id: AI_REQUEST_ID,
        detail: {},
      },
    ],
    outputs: [
      {
        id: id(n + 400),
        variant_index: 0,
        file_id: id(n + 401),
        kept: true,
        moderation_status: 'pending',
        checks: { size: true, aspect: true },
        created_at: '2026-10-26T09:30:04.500Z',
      },
    ],
    links: { project_id: id(n + 500), edit_ids: [], turn_ids: [], version_ids: [id(n + 501)] },
  };
}
function aiMetrics(url: URL) {
  return {
    from: url.searchParams.get('from') ?? '2026-10-27',
    to: url.searchParams.get('to') ?? '2026-11-25',
    computed_at: '2026-11-25T10:00:00.000Z',
    totals: { runs: 40, failed: 4, failure_rate: 0.1, retried: 2, retry_rate: 0.05 },
    latency: [
      { capability: 'room_analysis', provider: 'anthropic', runs: 30, p50_ms: 4200, p95_ms: 9100 },
    ],
    failures: [{ error_code: 'PROVIDER_TIMEOUT', runs: 4, share: 0.1 }],
    runs_per_day: [{ day: '2026-11-24', runs: 12 }],
    images: {
      image_cost_paise: 0,
      outputs: 0,
      accepted: 0,
      cost_per_accepted_paise: null,
      definition:
        'An image output is accepted when it was kept, made the current version, used as an edit base, or exported.',
    },
    envelope: { month_spend_paise: 32_400, envelope_paise_month: 1_500_000 },
  };
}
const AI_PROMPTS = [
  { v: 'c4', active: true, n: 610 },
  { v: 'c3', active: false, n: 611 },
].map((p) => ({
  id: id(p.n),
  capability: 'room_redesign',
  version: p.v,
  owner: 'ard',
  active: p.active,
  system: `System text for ${p.v}.`,
  template: `Template text for ${p.v}.`,
  created_at: '2026-11-24T00:00:00.000Z',
}));

/** Answers the ARD 13 AI controls reads; false when the request is not one of them. */
function aiControlsRoute(
  url: URL,
  method: string,
  role: 'super_admin' | 'ops' | 'support',
  res: ServerResponse,
): boolean {
  if (method !== 'GET') return false;
  const p = url.pathname;
  const detail = /^\/api\/v1\/admin\/ai\/runs\/([0-9a-f-]{36})$/.exec(p);
  if (
    !detail &&
    !['/api/v1/admin/ai/metrics', '/api/v1/admin/ai/settings', '/api/v1/admin/ai/prompts'].includes(
      p,
    )
  )
    return false;
  if (role === 'support') {
    json(res, 403, error('STAFF_ROLE_REQUIRED'));
    return true;
  }
  if (detail) {
    if (detail[1] !== id(81)) json(res, 404, error('NOT_FOUND'));
    else json(res, 200, aiRunDetail(81));
  } else if (p.endsWith('/metrics')) json(res, 200, aiMetrics(url));
  else if (p.endsWith('/settings')) json(res, 200, AI_SETTINGS_VIEW);
  else {
    const cap = url.searchParams.get('capability');
    json(res, 200, { data: AI_PROMPTS.filter((r) => !cap || r.capability === cap) });
  }
  return true;
}

// EC-021 (D-EC-2102): stand-in answers for the guest reads behind the home design ecosystem pages
// (products, the products search and a category). They mirror staging on 21 Nov 2026, where the
// catalogue is on and empty: no supplier has a written permission on file yet, so no product is
// listed. A product, a supplier page or a shared room link the stub does not know answers 404,
// as the API does for every cause. The real routes are covered by apps/api/test.
const ecSend = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

/** `GET /app/features` as the web reads it: catalogue and text search on, photo search not. */
export const EC_FEATURES = {
  flags: {
    catalogue: { state: 'on', missing: [] },
    product_search: { state: 'on', missing: [] },
    inspiration_feed: { state: 'on', missing: [] },
    sharing: { state: 'on', missing: [] },
    web_sign_in: { state: 'on', missing: [] },
    ai_redesign: { state: 'not_set_up', missing: ['ai_key'] },
    cost_estimation: { state: 'not_set_up', missing: ['rate_source'] },
    // G-04: the editorial website on, as on staging.
    site_editorial: { state: 'on', missing: [] },
    // G-06: the console Collections group.
    design_collections_admin: { state: 'on', missing: [] },
    // G-07: the public collections pages.
    design_collections: { state: 'on', missing: [] },
    photo_analysis: { state: 'not_set_up', missing: ['ai_key'] },
  },
};

export const EC_CATEGORIES = {
  categories: [
    { category: 'bed', label: 'Beds', count: 0 },
    { category: 'wardrobe', label: 'Wardrobes', count: 0 },
    { category: 'sofa', label: 'Sofas', count: 0 },
  ],
  total: 0,
  text_search: true,
  visual_search: 'not_set_up',
  price_display: 'not_shown',
};

const EMPTY_BROWSE = (sort: string) => ({
  data: [],
  page: 1,
  total: 0,
  sort,
  facets: { brands: [], materials: [], colours: [], styles: [], categories: [] },
  price_display: 'not_shown',
});

/**
 * G-03: the server-side check a share page makes before it renders (`share-check.ts`). A test
 * registers a token's answer with `POST /__e2e/shares` (`{ path, status, body }`); a well-formed
 * token the stub was not told about answers 200 so the page loads and the browser read (stubbed per
 * test with page.route) decides, as before G-03. A malformed token answers 404, as the API does.
 */
const SHARES = new Map<string, { status: number; body: unknown }>();
const SHARE_READ = /^\/api\/v1\/(plans|rooms|design)\/shared\/([^/]+)$/;

export function registerShare(path: string, status: number, body: unknown): void {
  SHARES.set(path, { status, body });
}

// G-07: a stand-in kitchen collection (30 items, half L-shaped, half island) for the collections pages.
const C_KITCHEN = {
  id: '00000000-0000-4000-8000-00000000c7c1',
  slug: 'kitchens',
  title: 'Kitchens',
  dek: null,
  kind: 'taxonomy',
  node_path: 'rooms/kitchen',
  cover_file_id: null,
  item_count: 30,
  published_at: '2026-11-20T06:00:00.000Z',
};
const C_ITEMS = Array.from({ length: 30 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  const title = `Kitchen design ${n}${i % 2 ? ' with an island' : ' in an L shape'}`;
  return {
    id: `00000000-0000-4000-8000-0000000c71${n}`,
    design_id: `00000000-0000-4000-8000-0000000d71${n}`,
    title,
    file_id: `00000000-0000-4000-8000-0000000f71${n}`,
    made_with_ai: i === 29,
    credit: i === 29 ? null : 'Photo: Tatva Environment',
    source: i === 29 ? 'ai_concept' : 'library',
    pinned: i === 0,
    slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    chips: i === 0 ? ['12 x 10 ft · Estimated', 'Japandi'] : [],
    portfolio_image_id: null,
    child: i % 2 ? 'island' : 'l-shaped',
  };
});
const C_NODE = (slug: string, title: string, children: { slug: string; title: string }[] = []) => ({
  id: `00000000-0000-4000-8000-${slug
    .padEnd(12, '0')
    .slice(0, 12)
    .replace(/[^0-9a-f]/g, 'a')}`,
  kind: 'rooms',
  slug,
  path: `rooms/${slug}`,
  title,
  description: null,
  position: 0,
  children: children.map((c, i) => ({
    id: `00000000-0000-4000-8000-0000000b000${i}`,
    kind: 'rooms',
    slug: c.slug,
    path: `rooms/${slug}/${c.slug}`,
    title: c.title,
    description: null,
    position: i,
  })),
});

function collectionsStub(url: URL): { status: number; body: unknown } | null {
  const p = url.pathname;
  const card = (x: (typeof C_ITEMS)[number]) => {
    const { child: _c, ...rest } = x;
    return rest;
  };
  if (p === '/api/v1/taxonomy/nodes')
    return {
      status: 200,
      body: {
        data: [
          C_NODE('kitchen', 'Kitchen', [
            { slug: 'l-shaped', title: 'L-shaped' },
            { slug: 'island', title: 'Island' },
          ]),
        ],
        retired: [{ path: 'rooms/cooking-space', replacement_path: 'rooms/kitchen' }],
      },
    };
  if (p === '/api/v1/collections/home')
    return {
      status: 200,
      body: {
        sections: [
          {
            key: 'recent',
            title: 'Recently added',
            items: C_ITEMS.slice(0, 8).map(card),
            tiles: [],
            href: null,
          },
        ],
      },
    };
  if (p === '/api/v1/collections')
    return {
      status: 200,
      body: {
        data: url.searchParams.get('node') === 'rooms/kitchen' ? [C_KITCHEN] : [],
        next_cursor: null,
      },
    };
  const item = /^\/api\/v1\/collections\/items\/([0-9a-f-]{36})$/.exec(p);
  if (item) {
    const x = C_ITEMS.find((i) => i.id === item[1]);
    if (!x)
      return {
        status: 404,
        body: {
          error: {
            code: 'COLLECTION_ITEM_NOT_FOUND',
            message: 'x',
            details: {},
            request_id: 'e2e',
          },
        },
      };
    return {
      status: 200,
      body: {
        item: card(x),
        summary: null,
        collection: { slug: 'kitchens', title: 'Kitchens' },
        nodes: [{ path: 'rooms/kitchen', title: 'Kitchen' }],
        spec: x.pinned
          ? [
              { key: 'layout', label: 'Layout', value: 'L-shaped', state: 'staff' },
              { key: 'room_size', label: 'Room size', value: '12 x 10 ft', state: 'staff' },
            ]
          : [],
        label: x.made_with_ai ? 'Made with AI' : (x.credit ?? ''),
        similar: C_ITEMS.filter((i) => i.id !== x.id)
          .slice(0, 4)
          .map(card),
      },
    };
  }
  if (p === '/api/v1/collections/kitchens/items' || p === '/api/v1/collections/kitchens') {
    const q = url.searchParams;
    let list = [...C_ITEMS];
    const node = q.get('node');
    if (node) list = list.filter((i) => i.child === node);
    if (q.get('hide_ai') === 'true') list = list.filter((i) => !i.made_with_ai);
    if (q.get('sort') === 'newest') list.reverse();
    const limit = Number(q.get('limit') ?? '24');
    const page = Number(q.get('page') ?? '0');
    const start = page > 0 ? (page - 1) * limit : Number(q.get('cursor') ?? '0') || 0;
    const pageCount = page > 0 ? Math.ceil(list.length / limit) : null;
    if (page > Math.max(1, pageCount ?? 1))
      return {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'e2e' } },
      };
    const slice = list.slice(start, start + limit).map(card);
    const items = {
      data: slice,
      next_cursor: page === 0 && start + limit < list.length ? String(start + limit) : null,
      facets: {
        nodes: [
          { slug: 'l-shaped', title: 'L-shaped', count: 15 },
          { slug: 'island', title: 'Island', count: 15 },
        ],
        style: [{ slug: 'japandi', title: 'Japandi', count: 1 }],
        colour: [],
        material: [],
      },
      page_count: pageCount,
    };
    return { status: 200, body: p.endsWith('/items') ? items : { collection: C_KITCHEN, items } };
  }
  return null;
}

/** Answers the EC guest reads; false when the path is not one of them. */
export function ecPublicRoute(path: string, res: ServerResponse): boolean {
  const url = new URL(path, 'http://stub');
  // G-03: the public professionals list (empty, as staging before launch); cursor `e2e-fail`
  // answers a server error so the error boundary can be seen.
  if (url.pathname === '/api/v1/professionals') {
    if (url.searchParams.get('cursor') === 'e2e-fail')
      return (
        ecSend(res, 500, {
          error: { code: 'INTERNAL_ERROR', message: 'x', details: {}, request_id: 'e2e' },
        }),
        true
      );
    return (ecSend(res, 200, { data: [], next_cursor: null, meta: null }), true);
  }
  const share = SHARE_READ.exec(url.pathname);
  if (share) {
    const known = SHARES.get(url.pathname);
    if (known) return (ecSend(res, known.status, known.body), true);
    const ok = /^[A-Za-z0-9_-]{43}$/.test(decodeURIComponent(share[2]!));
    return (
      ecSend(
        res,
        ok ? 200 : 404,
        ok
          ? {}
          : { error: { code: 'NOT_FOUND', message: 'Not found.', details: {}, request_id: 'e2e' } },
      ),
      true
    );
  }
  // G-13: with STUB_CANVAS=on (the canvas run only), the web canvas is on and its routes answer from an
  // in-memory store (TEST FIXTURES only).
  if (process.env.STUB_CANVAS === 'on') {
    if (url.pathname === '/api/v1/app/features')
      return (
        ecSend(res, 200, {
          flags: {
            ...EC_FEATURES.flags,
            canvas_web: { state: 'on', missing: [] },
            canvas_interior_tools: { state: 'on', missing: [] },
            canvas_export: { state: 'on', missing: [] },
            canvas_comments: { state: 'on', missing: [] },
            canvas_sharing: { state: 'on', missing: [] },
            canvas_realtime: { state: 'on', missing: [] },
          },
        }),
        true
      );
  }
  // G-10: with STUB_SPINE=on (the spine screenshot run only), the member shell and the project spine
  // are on and their reads answer with fixtures; every other spec keeps the shell off.
  if (process.env.STUB_SPINE === 'on') {
    if (url.pathname === '/api/v1/app/features')
      return (
        ecSend(res, 200, {
          flags: {
            ...EC_FEATURES.flags,
            web_member_shell: { state: 'on', missing: [] },
            project_spine: { state: 'on', missing: [] },
          },
        }),
        true
      );
    const r = spineStub(url);
    if (r) return (ecSend(res, r.status, r.body), true);
  }
  if (url.pathname === '/api/v1/app/features') return (ecSend(res, 200, EC_FEATURES), true);
  if (url.pathname.startsWith('/api/v1/collections') || url.pathname === '/api/v1/taxonomy/nodes') {
    const r = collectionsStub(url);
    if (r) return (ecSend(res, r.status, r.body), true);
  }
  // G-04: the pricing page's limit (as seed 030 stores it), popular searches and the search posts.
  if (url.pathname === '/api/v1/app/limits')
    return (
      ecSend(res, 200, { ai_designs: { count: 5, period_days: 7 }, room_analysis: null }),
      true
    );
  if (url.pathname === '/api/v1/studio/search/popular')
    return (
      ecSend(res, 200, {
        data: [
          { kind: 'room', slug: 'pooja-room', label: 'Pooja room', source: 'exact' },
          { kind: 'style', slug: 'minimal', label: 'Minimal', source: 'exact' },
        ],
      }),
      true
    );
  if (url.pathname === '/api/v1/studio/search')
    return (
      ecSend(res, 200, {
        data: [],
        next_cursor: null,
        meta: { interpreted: [], residual: '', result_count: 0, truncated: false },
      }),
      true
    );
  if (url.pathname === '/api/v1/professionals/search')
    return (ecSend(res, 200, { data: [], next_cursor: null, meta: null }), true);
  if (url.pathname === '/api/v1/catalogue/categories')
    return (ecSend(res, 200, EC_CATEGORIES), true);
  if (url.pathname === '/api/v1/catalogue/browse') {
    const sort = url.searchParams.get('sort') ?? (url.searchParams.get('q') ? 'relevance' : 'name');
    return (ecSend(res, 200, EMPTY_BROWSE(sort)), true);
  }
  // A product or supplier the stub does not know: 404 NOT_FOUND, as the API answers every cause.
  if (/^\/api\/v1\/catalogue\/(items|suppliers)\/[^/]+$/.test(url.pathname))
    return (
      ecSend(res, 404, {
        error: { code: 'NOT_FOUND', message: 'Not found.', details: {}, request_id: 'e2e' },
      }),
      true
    );
  return false;
}

// ---- ARD 04A: AI Redesign workspace ----------------------------------------------------------
// ARD 04A: a stateful stand-in for the AI Redesign workspace routes in the web smoke (stub-api.ts).
// A test picks a scenario with the cookie `e2e_ws=<scenario>.<test id>`; each cookie value keeps
// its own state, so tests run in parallel. A run moves one stage per project read. Every project,
// run and image here is a TEST FIXTURE: the "concepts" are the brand share image served by the
// stub, never real AI output, and nothing here reaches a real API.

// ARD 08: `refs` is a member with inspiration pictures on. The n-th picture added reads as ready,
// refused (a person) and failed (Try again then reads it as ready), all TEST FIXTURES.
// ARD 09: `edits` is a member with "Change one part" and tap to select on; `editnotsetup` has the
// edit flag on with no edit service. An edit moves one stage per project read; words with "fail"
// end as CHECK_FAILED (the use is given back), words with "moved" finish after the current version
// moved. The objects found are a TEST FIXTURE sofa and window.
// ARD 10: `chat` is a member with the Chat tab on. The stand-in planner reads the words: "floor"
// plans a floor edit (an edit row that moves one stage per read), "japandi" a generation, "which"
// or "part" an ask with two options, anything else saves settings. Every reply is a TEST FIXTURE.
// ARD 11: `scene` is a member with "Make an approximate room" on and a done room reading (a TEST
// FIXTURE: a window on the far wall, a door on the left, a bed and a wardrobe). The stand-in scene
// route checks the sizes, puts each included opening at a typical size (window 1200 mm, door 900 mm)
// and answers `wall_assignment_invalid` when they do not fit on one wall; it places the bed and
// lists every other piece as not placed. It never reads a number from the reading.
export type WsScenario =
  | 'guest'
  | 'member'
  | 'notsetup'
  | 'limit'
  | 'consent'
  | 'fail'
  | 'refs'
  | 'edits'
  | 'editnotsetup'
  | 'chat'
  | 'scene'
  // G-12: the Studio tools and the G-11 flags on.
  | 'welcome'
  | 'studio';

const NOW = () => new Date().toISOString();
const RESET_AT = '2026-11-30T00:00:00.000Z';

interface Concept {
  output_id: string;
  file_id: string | null;
  concept_label: string | null;
  kept: boolean;
  version_id: string | null;
  why: { text: string; cites: string[] }[];
  style_slug: string | null;
  palette: string[];
  preservation: 'strict' | 'flexible' | 'conceptual' | null;
  checks: { size: boolean; aspect: boolean; blank: boolean; unchanged: boolean } | null;
}
interface Run {
  run_id: string;
  status: string;
  stage: string;
  concept: number | null;
  of: number | null;
  error_code: string | null;
  use_returned: boolean;
  concepts: Concept[];
  spec_id: string | null;
  seed: number | null;
  seed_applied: boolean | null;
  brief_source: 'brief' | 'controls' | null;
  description_dropped: boolean;
  references_as_words: number;
  created_at: string;
}
interface Version {
  id: string;
  project_id: string;
  number: number;
  kind: 'original' | 'ai_redesign' | 'copy' | 'ai_edit';
  file_id: string;
  original_file_id: string;
  made_with_ai: boolean;
  run_id: string | null;
  source_version_id: string | null;
  note: string | null;
  /** ARD 10: the member's name for the version. */
  label?: string | null;
  is_current: boolean;
  created_at: string;
}
/** ARD 10: a stored chat turn (TEST FIXTURE words). */
interface Turn {
  id: string;
  role: 'member' | 'assistant';
  text: string;
  intent: Record<string, unknown> | null;
  planned_changes: string[] | null;
  keep?: string[];
  action?: Record<string, unknown> | null;
  status: 'planned' | 'queued' | 'done' | 'failed' | 'blocked';
  run_id: string | null;
  created_at: string;
  /** Not sent: the replay key of the member's send. */
  nonce?: string;
}
interface Reference {
  id: string;
  file_id: string;
  role: string;
  status: 'pending' | 'analysing' | 'ready' | 'refused' | 'failed';
  analysis: unknown;
  created_at: string;
  /** What the stand-in reading ends as. */
  ends: 'ready' | 'refused' | 'failed';
}
interface Edit {
  id: string;
  base_version_id: string;
  kind: string;
  scope: 'local' | 'whole';
  instruction: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'refused' | 'cancelled';
  stage: string;
  run_id: string;
  result_version_id: string | null;
  failure_code: string | null;
  use_returned: boolean;
  current_moved: boolean;
  created_at: string;
  /** Not sent: the replay key and how the stand-in ends. */
  nonce: string;
  ends: 'done' | 'failed' | 'moved';
}
interface Segments {
  state: 'off' | 'not_set_up' | 'none' | 'loading' | 'ready' | 'failed';
  run_id: string | null;
  version_id: string | null;
  items: unknown[];
}
/** ARD 11: a room made by the stand-in scene route (TEST FIXTURE geometry). */
interface SceneRoom {
  id: string;
  title: string;
  created_at: string;
  width: number;
  depth: number;
  openings: { kind: 'door' | 'window'; wall: string; offset_mm: number; width: number }[];
  objects: { label: string; x_mm: number; y_mm: number; width_mm: number; depth_mm: number }[];
}
interface Project {
  id: string;
  title: string;
  /** ARD 11: rooms made from this project, oldest first. */
  scenes: SceneRoom[];
  edits: Edit[];
  segments: Segments;
  /** ARD 10: the chat, oldest first. */
  turns: Turn[];
  references: Reference[];
  /** ARD 08: how many pictures were ever added (picks the next one's outcome). */
  added: number;
  settings: Record<string, unknown>;
  source_file_id: string;
  source_photo_set_id: string;
  runs: Run[];
  versions: Version[];
  updated_at: string;
  last_opened_at: string | null;
  deleted: boolean;
}
interface Share {
  id: string;
  version_id: string;
  version_number: number;
  created_at: string;
  expires_at: string;
}
interface State {
  scenario: WsScenario;
  signedIn: boolean;
  consentGiven: boolean;
  remaining: number;
  /** ARD 09: uses left in the room_edit bucket. */
  editRemaining: number;
  projects: Map<string, Project>;
  shares: Share[];
  exports: Map<string, number>;
  /** Every request body the browser sent, for the specs to assert on. */
  calls: { method: string; path: string; body: unknown }[];
  /** G-04 `welcome` scenario: a new member walking web onboarding. */
  ob?: {
    consent: boolean;
    name: string | null;
    role: 'homeowner' | 'professional' | null;
    area: boolean;
  };
}

const states = new Map<string, State>();

function stateFor(cookie: string): State | null {
  const m = /(?:^|;\s*)e2e_ws=([a-z]+)\.([\w-]+)/.exec(cookie);
  if (!m) return null;
  const key = `${m[1]}.${m[2]}`;
  let s = states.get(key);
  if (!s) {
    const scenario = m[1] as WsScenario;
    s = {
      scenario,
      signedIn: scenario !== 'guest',
      consentGiven: scenario !== 'consent',
      remaining: scenario === 'limit' ? 0 : 5,
      editRemaining: 10,
      projects: new Map(),
      shares: [],
      exports: new Map(),
      calls: [],
      ...(scenario === 'welcome'
        ? { ob: { consent: false, name: null, role: null, area: false } }
        : {}),
    };
    states.set(key, s);
  }
  return s;
}

const err = (code: string, details: Record<string, unknown> = {}) => ({
  error: { code, message: code, details, request_id: 'e2e' },
});

function wsMe() {
  return {
    id: '00000000-0000-4000-8000-00000000e2e1',
    name: null,
    phone_last2: '04',
    email: null,
    email_verified: false,
    email_pending: false,
    locale: 'en-IN',
    roles: ['homeowner'],
    active_role: 'homeowner',
    status: 'active',
    push_quiet_hours: false,
    contact_warning_seen: false,
    consent: { required: false, reason: null, notice_ids: [] },
    onboarding: {
      name_done: true,
      role_done: true,
      homeowner_done: true,
      professional_step: null,
      professional_done: null,
    },
    suspension: null,
    deletion: null,
    professional: null,
    created_at: '2026-11-01T00:00:00.000Z',
  };
}

const WELCOME_NOTICE = {
  id: '00000000-0000-4000-8000-0000000000f1',
  kind: 'privacy',
  version: '1.0',
  language: 'en',
  body_url: 'https://example.test/privacy',
  summary: {},
  purposes: ['account'],
  material_change: false,
  is_placeholder: false,
  effective_at: '2026-11-01T00:00:00.000Z',
};
const WELCOME_PLACE = {
  id: '00000000-0000-4000-8000-0000000000f2',
  slug: 'sector-56',
  name: 'Sector 56',
  zone: null,
  sort_order: 1,
};

/** G-04: a new member's `/me` as each onboarding step is saved. */
function welcomeMe(ob: NonNullable<State['ob']>) {
  const me = wsMe();
  return {
    ...me,
    name: ob.name,
    roles: ob.role ? [ob.role] : [],
    active_role: ob.role,
    consent: { required: !ob.consent, reason: ob.consent ? null : 'first_consent', notice_ids: [] },
    onboarding: {
      name_done: ob.name !== null,
      role_done: ob.role !== null,
      homeowner_done: ob.role === 'homeowner' ? ob.area : null,
      professional_step: null,
      professional_done: ob.role === 'professional' ? false : null,
    },
  };
}

function welcomeRoute(
  ob: NonNullable<State['ob']>,
  method: string,
  path: string,
  body: unknown,
): Reply | null {
  const b = (body ?? {}) as Record<string, unknown>;
  if (path === '/me' && method === 'GET') return { status: 200, body: welcomeMe(ob) };
  if (path === '/legal/notices/current') return { status: 200, body: { data: [WELCOME_NOTICE] } };
  if (path === '/locations') return { status: 200, body: { data: [WELCOME_PLACE] } };
  if (path === '/me/consents' && method === 'POST') {
    ob.consent = true;
    return { status: 201, body: { consents: [], me: welcomeMe(ob), next: 'name' } };
  }
  if (path === '/me' && method === 'PATCH') {
    ob.name = String(b.name);
    return { status: 200, body: welcomeMe(ob) };
  }
  if (path === '/me/roles' && method === 'PATCH') {
    ob.role = b.add === 'professional' ? 'professional' : 'homeowner';
    return { status: 200, body: { user: welcomeMe(ob), session: { expires_at: RESET_AT } } };
  }
  if (path === '/me/homeowner-profile' && method === 'PATCH') {
    ob.area = true;
    return {
      status: 200,
      body: {
        locality: b.locality_id
          ? { id: WELCOME_PLACE.id, slug: WELCOME_PLACE.slug, name: WELCOME_PLACE.name }
          : null,
        interest_category_ids: [],
        stage: null,
        home_type: null,
        budget_band: null,
        onboarded_at: RESET_AT,
        budget_bands_available: false,
      },
    };
  }
  return null;
}

function features(s: State) {
  const on = { state: 'on', missing: [] };
  const off = { state: 'off', missing: [] };
  const redesign = s.scenario === 'notsetup' ? { state: 'not_set_up', missing: ['ai_key'] } : on;
  return {
    flags: {
      ai: on,
      room_upload: on,
      photo_analysis: on,
      ai_redesign: redesign,
      redesign_variations: on,
      sharing: on,
      design_exports: on,
      ai_workspace: on,
      ai_workspace_references: s.scenario === 'refs' ? on : off,
      ai_workspace_edits:
        s.scenario === 'edits'
          ? on
          : s.scenario === 'editnotsetup'
            ? { state: 'not_set_up', missing: ['ai_key'] }
            : off,
      ai_workspace_chat: s.scenario === 'chat' ? on : off,
      ai_workspace_segmentation: s.scenario === 'edits' ? on : off,
      ai_workspace_scene: s.scenario === 'scene' ? on : off,
      // G-12: the `studio` scenario turns the Studio tools and the G-11 flags on (TEST FIXTURES only).
      ...(s.scenario === 'studio'
        ? {
            studio_workspace_v2: on,
            image_edit: on,
            image_generate: on,
            image_outpaint: on,
            image_enhance: on,
            image_upscale: on,
          }
        : {}),
    },
  };
}

function aiStatus(s: State) {
  return {
    enabled: true,
    paused: false,
    consent: {
      required: !s.consentGiven,
      given_at: s.consentGiven ? '2026-11-20T10:00:00.000Z' : null,
      notice_id: '00000000-0000-4000-8000-00000000e2e9',
      notice_version: '1',
    },
    active_run_id: null,
    capabilities: { room_redesign: { enabled: true, remaining: s.remaining, reset_at: RESET_AT } },
    data_processing_regions: ['global'],
  };
}

/** ARD 07: `WorkspaceStyleList` (a TEST FIXTURE subset of the 15 styles, same fields and words). */
const STYLES = {
  items: [
    {
      id: '00000000-0000-4000-8000-00000000e304',
      slug: 'contemporary-indian',
      display_name: 'Contemporary Indian',
      summary: 'TEST FIXTURE summary',
      swatch: ['#f3eee5', '#a9825f', '#c5903f', '#3b5e58'],
      swatch_label: 'Ivory, teak brown, brass, teal',
      materials: ['teak', 'linen', 'terrazzo'],
      best_room_types: ['living', 'dining'],
    },
    {
      id: '00000000-0000-4000-8000-00000000e302',
      slug: 'modern-indian',
      display_name: 'Modern Indian',
      summary: 'TEST FIXTURE summary',
      swatch: ['#f6efe0', '#c2410c', '#0f6b6b', '#e0a526'],
      swatch_label: 'Ivory, burnt orange, teal, saffron',
      materials: ['cane', 'sheesham', 'brass'],
      best_room_types: ['living', 'pooja'],
    },
    {
      id: '00000000-0000-4000-8000-00000000e301',
      slug: 'japandi',
      display_name: 'Japandi',
      summary: 'TEST FIXTURE summary',
      swatch: ['#e9dfcf', '#b9a184', '#55604a', '#2c2a25'],
      swatch_label: 'Cream, beige, moss green, charcoal',
      materials: ['light-oak', 'ash', 'rice-paper'],
      best_room_types: ['bedroom_master', 'study_home_office'],
    },
    {
      id: '00000000-0000-4000-8000-00000000e303',
      slug: 'minimal',
      display_name: 'Minimalist',
      summary: 'TEST FIXTURE summary',
      swatch: ['#fbfbfa', '#b3b7bb', '#6c7075', '#26292c'],
      swatch_label: 'White, light grey, slate grey, charcoal',
      materials: ['microcement', 'matte-lacquer', 'frosted-glass'],
      best_room_types: ['bedroom_guest'],
    },
  ],
  auto: {
    label: 'Auto',
    description: 'Tatva picks styles that suit your room and what you have kept.',
  },
};

/** ARD 07: TEST FIXTURE Vastu panel words (the API builds them from VASTU_PREFERENCES). */
const VASTU_FOOTER = 'Tatva cannot tell directions from a photo, so this is not checked.';
const VASTU_LINES: Record<string, string[]> = {
  pooja: ['TEST FIXTURE: Commonly cited in Vastu: a line for the pooja room.'],
};

const ROOM_TYPES = {
  items: [
    ['auto', 'Auto'],
    ['living', 'Living room'],
    ['bedroom_master', 'Master bedroom'],
    ['bedroom_kids', 'Kids bedroom'],
    ['bedroom_guest', 'Guest bedroom'],
    ['kitchen_modular', 'Modular kitchen'],
    ['dining', 'Dining'],
    ['pooja', 'Pooja room or corner'],
    ['study_home_office', 'Study or home office'],
    ['balcony', 'Balcony'],
    ['utility', 'Utility'],
    ['bathroom', 'Bathroom'],
    ['foyer', 'Foyer'],
    ['multi_purpose', 'Multi-purpose room'],
  ].map(([value, label], order) => ({ value, label, order })),
};

const isActive = (r: Run) => ['queued', 'running', 'partial'].includes(r.status);

function payload(s: State, p: Project) {
  const runs = [...p.runs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const current = p.versions.find((v) => v.is_current) ?? null;
  return {
    id: p.id,
    title: p.title,
    room_type: (p.settings.room_type as string | undefined) ?? 'auto',
    thumbnail_file_id: current?.file_id ?? p.source_file_id,
    current_version_id: current?.id ?? null,
    updated_at: p.updated_at,
    last_opened_at: p.last_opened_at,
    active_run: runs.some(isActive),
    settings: p.settings,
    source_photo_set_id: p.source_photo_set_id,
    source_file_id: p.source_file_id,
    versions: p.versions,
    runs,
    references: p.references.map(({ ends: _ends, ...r }) => r),
    references_state: s.scenario === 'refs' ? 'on' : 'off',
    turns: p.turns.slice(-100).map((x) => turnView(p, x)),
    chat_state: s.scenario === 'chat' ? 'on' : 'off',
    uses: { remaining: s.remaining, limit: 5, reset_at: RESET_AT, period_days: 7 },
    limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3, edit_feather_px: 8 },
    edits_state:
      s.scenario === 'edits' ? 'on' : s.scenario === 'editnotsetup' ? 'not_set_up' : 'off',
    edits: [...p.edits]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 20)
      .map(({ nonce: _n, ends: _e, ...e }) => e),
    edit_uses: { remaining: s.editRemaining, limit: 10, reset_at: RESET_AT, period_days: 7 },
    segments:
      s.scenario === 'edits'
        ? p.segments
        : {
            state: s.scenario === 'editnotsetup' ? 'not_set_up' : 'off',
            run_id: null,
            version_id: null,
            items: [],
          },
    seed_supported: false,
    reading: s.scenario === 'scene' ? sceneReading() : null,
    scene_state: s.scenario === 'scene' ? 'on' : 'off',
    scene_projects: [...p.scenes].reverse().map((r) => ({
      id: r.id,
      title: r.title,
      created_at: r.created_at,
      readiness: 'concept_only',
    })),
    // ARD 06: Improve can run for a signed-in member (not while AI is not set up).
    prompt_assist: s.scenario !== 'notsetup',
    // ARD 07: the Vastu panel only when the person turned it on.
    vastu:
      p.settings.vastu === 'on'
        ? {
            lines: VASTU_LINES[(p.settings.room_type as string | undefined) ?? 'auto'] ?? [],
            footer: VASTU_FOOTER,
          }
        : null,
  };
}

/** ARD 06: TEST FIXTURE names, reasons and palettes for the stub's concepts (never AI output). */
const CONCEPT_FIXTURES = [
  {
    label: 'Warm teak',
    why: [
      { text: 'TEST FIXTURE: teak and cream warm the daylight', cites: ['direction.palette[0]'] },
      { text: 'TEST FIXTURE: low seating keeps it open', cites: ['room.circulation'] },
    ],
    palette: ['#8b5a2b', '#f2e8dc', '#b08d57'],
  },
  {
    label: 'Calm stone',
    why: [{ text: 'TEST FIXTURE: grey stone cools a sunny room', cites: ['direction.palette[0]'] }],
    palette: ['#7d7d7d', '#e6e2dc', '#3f4a52'],
  },
  {
    label: 'Bold accents',
    why: [
      { text: 'TEST FIXTURE: one deep red wall gives a focus', cites: ['direction.palette[0]'] },
    ],
    palette: ['#8e2b2b', '#f5efe6', '#2b2b2b', '#c9a227'],
  },
  {
    label: 'Light and airy',
    why: [
      { text: 'TEST FIXTURE: white and pale oak open the room', cites: ['direction.materials'] },
    ],
    palette: ['#ffffff', '#d9c7a7', '#9fb3a6'],
  },
];

/**
 * One stage per read (ARD 06): queued, preparing the brief, then for each concept "making" and
 * "checking" (the concept and its unkept version arrive after the check), then saving, then done
 * (or failed).
 */
/** ARD 11: a done room reading v3 (TEST FIXTURE words, never AI output). */
function sceneReading() {
  const c = (level: 'high' | 'medium' | 'low', score: number) => ({ level, score });
  const v3 = {
    room_type_guess: 'bedroom',
    space_impression: 'medium',
    walls: [],
    windows: [
      {
        kind: 'window',
        wall: 'back',
        horizontal: 'right',
        box: [0.6, 0.2, 0.8, 0.5],
        covering: null,
        confidence: c('high', 0.8),
      },
    ],
    doors: [
      {
        kind: 'door',
        wall: 'left',
        horizontal: 'left',
        box: [0.05, 0.1, 0.15, 0.9],
        covering: null,
        confidence: c('medium', 0.5),
      },
    ],
    ceiling: { type: 'flat', finish: null, fixtures: [], confidence: c('medium', 0.5) },
    floor: { material: null, finish: 'matte', pattern: null, confidence: c('high', 0.7) },
    features: [],
    furniture: [
      { category: 'bed', material: null, condition: 'good', box: null, confidence: c('high', 0.9) },
      {
        category: 'wardrobe',
        material: null,
        condition: 'good',
        box: null,
        confidence: c('high', 0.9),
      },
    ],
    materials: [],
    lighting: {
      sources: [],
      natural_light_direction: 'from_left',
      time_of_day_guess: 'day',
      confidence: c('high', 0.8),
    },
    camera: {
      height: 'eye_level',
      lens: 'wide',
      position: 'corner',
      horizon_y: 0.46,
      confidence: c('medium', 0.6),
    },
    occlusions: [],
    relationships: [],
    field_confidence: {
      room_type: c('high', 0.9),
      walls: c('high', 0.8),
      openings: c('high', 0.75),
      ceiling: c('medium', 0.5),
      floor: c('high', 0.78),
      furniture: c('high', 0.85),
      lighting: c('high', 0.8),
      camera: c('medium', 0.6),
    },
    uncertainty_notes: [],
    extensions: { segmentation: null, depth: null },
  };
  return {
    run_id: '00000000-0000-4000-8000-00000000e311',
    status: 'done',
    version: 3,
    prompt_version: 'p3',
    v3,
    findings: null,
    edits: {},
    summary: ['TEST FIXTURE: a bedroom seen at eye level from a corner.'],
    provenance: null,
    refusal: null,
    error_code: null,
    use_returned: false,
    can_retry: false,
  };
}

const SCENE_BOUNDS = {
  width_mm: [1_000, 20_000],
  depth_mm: [1_000, 20_000],
  ceiling_height_mm: [2_100, 6_000],
} as const;

/** ARD 11: the stand-in `POST /workspace/projects/:id/scene` (TEST FIXTURE geometry). */
function makeScene(p: Project, body: unknown): Reply {
  const b = (body ?? {}) as {
    name?: string;
    dimensions?: Record<string, number>;
    openings?: { analysis_ref: string; wall: string; include: boolean }[];
    furniture?: { analysis_ref: string; include: boolean }[];
    source_version_id?: string;
  };
  const bad = (reason: string, extra: Record<string, unknown> = {}): Reply => ({
    status: 422,
    body: err('WORKSPACE_SCENE_INVALID', { reason, ...extra }),
  });
  if (!p.versions.some((v) => v.id === b.source_version_id))
    return { status: 404, body: err('NOT_FOUND') };
  const d = b.dimensions;
  if (!d || SCENE_BOUNDS_KEYS.some((k) => typeof d[k] !== 'number'))
    return bad('dimensions_required');
  if (SCENE_BOUNDS_KEYS.some((k) => d[k]! < SCENE_BOUNDS[k][0] || d[k]! > SCENE_BOUNDS[k][1]))
    return bad('dimensions_out_of_range');
  const W = d.width_mm!;
  const D = d.depth_mm!;
  const openings: SceneRoom['openings'] = [];
  const placed: string[] = [];
  const byWall = new Map<string, { ref: string; kind: 'door' | 'window'; width: number }[]>();
  for (const o of b.openings ?? []) {
    if (!o.include || o.wall === 'not_in_room') continue;
    const kind = o.analysis_ref.startsWith('window') ? 'window' : 'door';
    const list = byWall.get(o.wall) ?? [];
    list.push({ ref: o.analysis_ref, kind, width: kind === 'window' ? 1_200 : 900 });
    byWall.set(o.wall, list);
  }
  for (const [wall, list] of byWall) {
    const length = wall === 'north' || wall === 'south' ? W : D;
    const total = list.reduce((a, o) => a + o.width, 0) + 100 * (list.length - 1);
    if (total > length) return bad('wall_assignment_invalid', { analysis_ref: list.at(-1)!.ref });
    let at = Math.round((length - total) / 2);
    for (const o of list) {
      openings.push({ kind: o.kind, wall, offset_mm: at, width: o.width });
      placed.push(o.ref);
      at += o.width + 100;
    }
  }
  const objects: SceneRoom['objects'] = [];
  const notPlaced: string[] = [];
  for (const f of b.furniture ?? []) {
    if (!f.include) continue;
    if (f.analysis_ref === 'furniture-0' && W >= 2_000 && D >= 2_400) {
      objects.push({
        label: 'Demo bed',
        x_mm: W / 2,
        y_mm: D / 2,
        width_mm: 1_600,
        depth_mm: 2_000,
      });
      placed.push(f.analysis_ref);
    } else notPlaced.push(f.analysis_ref);
  }
  const room: SceneRoom = {
    id: randomUUID(),
    title: b.name ?? 'Room',
    created_at: NOW(),
    width: W,
    depth: D,
    openings,
    objects,
  };
  p.scenes.push(room);
  return {
    status: 201,
    body: {
      design_project_id: room.id,
      readiness: 'concept_only',
      placed,
      not_placed: notPlaced,
      labels: { approximate: true },
    },
  };
}
const SCENE_BOUNDS_KEYS = ['width_mm', 'depth_mm', 'ceiling_height_mm'] as const;

/** ARD 11: `GET /design/projects/:id` for a stand-in room (only the fields the preview reads). */
function sceneProject(s: State, id: string): Reply | null {
  for (const p of s.projects.values()) {
    const r = p.scenes.find((x) => x.id === id);
    if (!r) continue;
    const m = (v: number) => ({ value_mm: v, state: 'estimated', source: 'typed_by_user' });
    return {
      status: 200,
      body: {
        id: r.id,
        title: r.title,
        scene: {
          schema_version: 2,
          room: {
            width: m(r.width),
            depth: m(r.depth),
            openings: r.openings.map((o, i) => ({
              id: `opening-${i}`,
              kind: o.kind,
              wall: o.wall,
              offset_mm: o.offset_mm,
              width: { value_mm: o.width, state: 'estimated', source: 'assumed' },
            })),
          },
          objects: r.objects.map((o, i) => ({ id: `object-${i}`, rotation_deg: 0, ...o })),
          origin: { kind: 'from_photo' },
        },
      },
    };
  }
  return null;
}

/** ARD 08: a TEST FIXTURE reading of a member inspiration picture. */
function refAnalysis(refusal: 'person' | null) {
  return {
    palette: ['#f2ead8', '#8a5a3b', '#2f4a3a', '#c9a227'],
    materials: ['light-oak', 'cane'],
    furniture: ['low-sofa'],
    lighting: ['warm'],
    style_words: ['calm', 'earthy'],
    style_match: null,
    composition: { view: 'wide', height: 'eye_level' },
    mood: ['calm'],
    contains_people: refusal === 'person',
    contains_text: false,
    contains_logo_or_brand: false,
    refusal,
    notes: [],
    flags: { injection_suspected: false },
  };
}

/** ARD 08: each project read moves a picture one step: pending, analysing, then its end. */
function advanceRefs(p: Project) {
  for (const r of p.references) {
    if (r.status === 'pending') r.status = 'analysing';
    else if (r.status === 'analysing') {
      r.status = r.ends;
      r.analysis =
        r.ends === 'ready'
          ? refAnalysis(null)
          : r.ends === 'refused'
            ? refAnalysis('person')
            : null;
    }
  }
}

/** ARD 09: a TEST FIXTURE hit grid (96 columns) that is on inside a normalised box. */
function fixtureGrid(x0: number, y0: number, x1: number, y1: number) {
  const cols = 96;
  const rows = 72;
  const runs: number[] = [];
  let on = false;
  let count = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) / cols;
      const y = (r + 0.5) / rows;
      const v = x >= x0 && x <= x1 && y >= y0 && y <= y1;
      if (v === on) count += 1;
      else {
        runs.push(count);
        on = v;
        count = 1;
      }
    }
  runs.push(count);
  return { cols, rows, runs };
}

const EDIT_STAGES = [
  'queued',
  'preparing_mask',
  'calling_provider',
  'compositing',
  'checking',
  'saving',
] as const;

/** ARD 09: each project read moves an edit one stage, and the object search to ready. */
function advanceEdits(s: State, p: Project) {
  if (p.segments.state === 'loading')
    p.segments = {
      ...p.segments,
      state: 'ready',
      items: [
        {
          label: 'sofa',
          file_id: randomUUID(),
          score: 0.9,
          bounds: { x0: 0.1, y0: 0.5, x1: 0.5, y1: 0.95 },
          hit_grid: fixtureGrid(0.1, 0.5, 0.5, 0.95),
        },
        {
          label: 'window',
          file_id: randomUUID(),
          score: 0.8,
          bounds: { x0: 0.6, y0: 0.05, x1: 0.95, y1: 0.45 },
          hit_grid: fixtureGrid(0.6, 0.05, 0.95, 0.45),
        },
      ],
    };
  for (const e of p.edits) {
    if (e.status !== 'queued' && e.status !== 'running') continue;
    const at = EDIT_STAGES.indexOf(e.stage as (typeof EDIT_STAGES)[number]);
    if (e.ends === 'failed' && e.stage === 'checking') {
      Object.assign(e, {
        status: 'failed',
        stage: 'failed',
        failure_code: 'CHECK_FAILED',
        use_returned: true,
      });
      s.editRemaining += 1;
    } else if (at >= 0 && at < EDIT_STAGES.length - 1) {
      Object.assign(e, { status: 'running', stage: EDIT_STAGES[at + 1] });
    } else {
      const moved = e.ends === 'moved';
      const id = randomUUID();
      const base = p.versions.find((v) => v.id === e.base_version_id)!;
      if (!moved) for (const v of p.versions) v.is_current = false;
      p.versions.push({
        id,
        project_id: p.id,
        number: p.versions.length + 1,
        kind: 'ai_edit',
        file_id: randomUUID(),
        original_file_id: base.original_file_id,
        made_with_ai: true,
        run_id: e.run_id,
        source_version_id: base.id,
        note: null,
        is_current: !moved,
        created_at: NOW(),
      });
      Object.assign(e, {
        status: 'done',
        stage: 'done',
        result_version_id: id,
        current_moved: moved,
      });
    }
  }
}

function advance(s: State, p: Project) {
  advanceRefs(p);
  advanceEdits(s, p);
  for (const r of p.runs) {
    if (!isActive(r)) continue;
    const of = r.of ?? 1;
    if (r.status === 'queued') {
      Object.assign(r, { status: 'running', stage: 'preparing_brief', concept: null });
    } else if (r.stage === 'preparing_brief' && s.scenario !== 'fail') {
      const prompt = typeof p.settings.prompt === 'string' ? p.settings.prompt : '';
      Object.assign(r, {
        stage: 'generating',
        concept: 1,
        brief_source: prompt ? 'brief' : 'controls',
        // A description that reads like an instruction to the AI is not used (the API decides).
        description_dropped: /ignore (all|previous)/i.test(prompt),
      });
    } else if (s.scenario === 'fail') {
      Object.assign(r, {
        status: 'failed',
        stage: 'failed',
        error_code: 'PROVIDER_UNAVAILABLE',
        use_returned: true,
        concept: null,
      });
      s.remaining += 1;
    } else if (r.stage === 'generating') {
      r.stage = 'checking';
    } else if (r.stage === 'checking') {
      const n = r.concepts.length;
      const f = CONCEPT_FIXTURES[n % CONCEPT_FIXTURES.length]!;
      const fileId = randomUUID();
      const versionId = randomUUID();
      // ARD 06: a stored concept is an unkept version at once; keep makes it current.
      p.versions.push({
        id: versionId,
        project_id: p.id,
        number: p.versions.length + 1,
        kind: 'ai_redesign',
        file_id: fileId,
        original_file_id: p.source_file_id,
        made_with_ai: true,
        run_id: r.run_id,
        source_version_id: null,
        note: null,
        is_current: false,
        created_at: NOW(),
      });
      r.concepts.push({
        output_id: randomUUID(),
        file_id: fileId,
        concept_label: f.label,
        kept: false,
        version_id: versionId,
        why: f.why,
        style_slug: null,
        palette: f.palette,
        preservation:
          (p.settings.preservation as 'strict' | 'flexible' | 'conceptual' | undefined) ?? 'strict',
        checks: { size: true, aspect: true, blank: true, unchanged: true },
      });
      if ((r.concept ?? 1) < of)
        Object.assign(r, { stage: 'generating', concept: (r.concept ?? 1) + 1 });
      else Object.assign(r, { stage: 'saving' });
    } else if (r.stage === 'saving') {
      Object.assign(r, { status: 'done', stage: 'done' });
    }
  }
}

/** ARD 10: a reply's status follows the edit or run it started (the API updates the row). */
function turnView(p: Project, x: Turn) {
  const { nonce: _n, ...out } = x;
  const a = x.action as { kind?: string; edit_id?: string; run_id?: string } | null | undefined;
  if (x.status !== 'queued' || !a) return out;
  if (a.kind === 'edit') {
    const e = p.edits.find((y) => y.id === a.edit_id);
    if (e?.status === 'done')
      return { ...out, status: 'done', action: { ...a, version_id: e.result_version_id } };
    if (e && e.status !== 'queued' && e.status !== 'running')
      return { ...out, status: 'failed', action: { ...a, use_returned: e.use_returned } };
  }
  if (a.kind === 'generation') {
    const r = p.runs.find((y) => y.run_id === a.run_id);
    if (r && !isActive(r)) return { ...out, status: 'done' };
  }
  return out;
}

/** ARD 10: the stand-in planner (TEST FIXTURE replies chosen by the words, never AI). */
function planTurn(s: State, p: Project, text: string, versionId: string | null): Turn {
  const base = {
    id: randomUUID(),
    role: 'assistant' as const,
    run_id: randomUUID(),
    created_at: NOW(),
    keep: [] as string[],
  };
  if (/which|part/i.test(text))
    return {
      ...base,
      text: 'TEST FIXTURE: which part should change?',
      intent: {
        kind: 'ask',
        question: 'Which part should change?',
        options: ['The whole floor', 'Only the rug'],
      },
      planned_changes: [],
      action: { kind: 'none' },
      status: 'done',
    };
  if (/floor/i.test(text)) {
    const on = versionId ?? p.versions.find((v) => v.is_current)?.id ?? p.versions[0]!.id;
    const edit: Edit = {
      id: randomUUID(),
      base_version_id: on,
      kind: 'material',
      scope: 'local',
      instruction: text,
      status: 'queued',
      stage: 'queued',
      run_id: randomUUID(),
      result_version_id: null,
      failure_code: null,
      use_returned: false,
      current_moved: false,
      created_at: NOW(),
      nonce: randomUUID(),
      ends: 'done',
    };
    p.edits.push(edit);
    return {
      ...base,
      text: 'TEST FIXTURE: I will change the floor only.',
      intent: { kind: 'edit', target: { label: 'floor' }, change: text, edit_kind: 'material' },
      planned_changes: ['TEST FIXTURE: the floor becomes light oak planks'],
      keep: ['Sofa', 'Walls', 'Window'],
      action: { kind: 'edit', edit_id: edit.id, run_id: edit.run_id },
      status: 'queued',
    };
  }
  if (/japandi/i.test(text)) {
    const run: Run = {
      run_id: randomUUID(),
      status: 'queued',
      stage: 'queued',
      concept: null,
      of: 1,
      error_code: null,
      use_returned: false,
      concepts: [],
      spec_id: randomUUID(),
      seed: null,
      seed_applied: null,
      brief_source: null,
      description_dropped: false,
      references_as_words: 0,
      created_at: NOW(),
    };
    p.runs.push(run);
    s.remaining = Math.max(0, s.remaining - 1);
    return {
      ...base,
      text: 'TEST FIXTURE: a Japandi restyle with more plants.',
      intent: { kind: 'generate', direction: text },
      planned_changes: ['TEST FIXTURE: Japandi furniture and colours', 'TEST FIXTURE: more plants'],
      action: { kind: 'generation', run_id: run.run_id },
      status: 'queued',
    };
  }
  return {
    ...base,
    text: 'TEST FIXTURE: saved that to your settings.',
    intent: { kind: 'set_controls', patch: {} },
    planned_changes: ['TEST FIXTURE: warmer evening light in your settings'],
    action: { kind: 'settings' },
    status: 'done',
  };
}

function newProject(s: State, setId: string, fileId: string): Project {
  const id = randomUUID();
  const original: Version = {
    id: randomUUID(),
    project_id: id,
    number: 1,
    kind: 'original',
    file_id: fileId,
    original_file_id: fileId,
    made_with_ai: false,
    run_id: null,
    source_version_id: null,
    note: null,
    is_current: true,
    created_at: NOW(),
  };
  const p: Project = {
    id,
    title: 'Room redesign',
    settings: {},
    source_file_id: fileId,
    source_photo_set_id: setId,
    runs: [],
    versions: [original],
    updated_at: NOW(),
    last_opened_at: null,
    deleted: false,
    references: [],
    added: 0,
    edits: [],
    segments: { state: 'none', run_id: null, version_id: null, items: [] },
    turns: [],
    scenes: [],
  };
  s.projects.set(id, p);
  return p;
}

const versionList = (p: Project) => ({
  project_id: p.id,
  project_title: p.title,
  current_version_id: p.versions.find((v) => v.is_current)?.id ?? null,
  items: p.versions,
});

function findVersion(s: State, versionId: string): [Project, Version] | null {
  for (const p of s.projects.values()) {
    const v = p.versions.find((x) => x.id === versionId);
    if (v) return [p, v];
  }
  return null;
}

const photoSets = new Map<string, string>();

/** A mixed-case base64url token of 43 characters, as the API makes them. */
function token(): string {
  const raw = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
  return `AbC${raw}`.slice(0, 43).replace(/[0-9a-f]{2}/, 'Zx');
}

type Reply = { status: number; body?: unknown };

function route(
  s: State,
  method: string,
  path: string,
  query: URLSearchParams,
  body: unknown,
): Reply | null {
  const signedOut = (): Reply => ({ status: 401, body: err('UNAUTHENTICATED') });
  if (s.ob) {
    const w = welcomeRoute(s.ob, method, path, body);
    if (w) return w;
  }
  if (path === '/auth/web/status') return { status: 200, body: { enabled: true } };
  if (path === '/app/features') return { status: 200, body: features(s) };
  if (path === '/workspace/styles') return { status: 200, body: STYLES };
  if (path === '/workspace/room-types') return { status: 200, body: ROOM_TYPES };
  if (path === '/auth/otp/request' && method === 'POST')
    return { status: 202, body: { resend_after_s: 30, expires_in_s: 300 } };
  if (path === '/auth/web/verify' && method === 'POST') {
    s.signedIn = true;
    return {
      status: 200,
      body: { user: wsMe(), is_new: false, next: 'home', session: { expires_at: RESET_AT } },
    };
  }
  if (path === '/me') return s.signedIn ? { status: 200, body: wsMe() } : signedOut();
  if (!s.signedIn) return signedOut();
  if (path === '/ai/status') return { status: 200, body: aiStatus(s) };
  if (path === '/me/consents' && method === 'POST') {
    s.consentGiven = true;
    return { status: 200, body: { consents: [], me: wsMe(), next: null } };
  }
  // ---- photo intake ----
  if (path === '/files' && method === 'POST')
    return {
      status: 201,
      body: {
        file_id: randomUUID(),
        upload: {
          url: 'http://127.0.0.1:4100/upload',
          fields: { key: 'incoming/e2e' },
          expires_at: RESET_AT,
        },
      },
    };
  const fileStatus = /^\/files\/([\w-]+)\/status$/.exec(path);
  if (fileStatus && method === 'GET')
    return {
      status: 200,
      body: {
        file_id: fileStatus[1],
        purpose: 'ai_reference',
        scan_status: 'clean',
        moderation_status: 'not_applicable',
        exif_stripped: true,
        ready: true,
        width: 1600,
        height: 1200,
      },
    };
  if (/^\/files\/[\w-]+$/.test(path) && method === 'DELETE') return { status: 204 };
  const complete = /^\/files\/([\w-]+)\/complete$/.exec(path);
  if (complete && method === 'POST')
    return {
      status: 200,
      body: {
        file_id: complete[1],
        purpose: 'ai_input',
        scan_status: 'clean',
        moderation_status: 'not_applicable',
        exif_stripped: true,
        ready: true,
        width: 1600,
        height: 1200,
      },
    };
  if (path === '/ai/room-photos' && method === 'POST') {
    const fileId = (body as { file_id: string }).file_id;
    return { status: 200, body: { file_id: fileId, result: 'ok', reasons: [] } };
  }
  if (path === '/rooms/photo-sets' && method === 'POST') {
    const fileId = (body as { file_ids: string[] }).file_ids[0]!;
    const id = randomUUID();
    photoSets.set(id, fileId);
    return {
      status: 201,
      body: {
        id,
        photos: [
          { file_id: fileId, position: 0, is_main: true, width: 1600, height: 1200, warnings: [] },
        ],
        reading_run_id: null,
        created_at: NOW(),
      },
    };
  }
  // ---- workspace projects ----
  if (path === '/workspace/projects' && method === 'GET') {
    const items = [...s.projects.values()]
      .filter((p) => !p.deleted)
      .map((p) => {
        const full = payload(s, p);
        return {
          id: full.id,
          title: full.title,
          room_type: full.room_type,
          thumbnail_file_id: full.thumbnail_file_id,
          current_version_id: full.current_version_id,
          updated_at: full.updated_at,
          last_opened_at: full.last_opened_at,
          active_run: full.active_run,
        };
      });
    void query;
    return { status: 200, body: { items, next: null } };
  }
  if (path === '/workspace/projects' && method === 'POST') {
    const b = body as { source_photo_set_id?: string };
    const setId = b.source_photo_set_id ?? randomUUID();
    const p = newProject(s, setId, photoSets.get(setId) ?? randomUUID());
    return { status: 201, body: payload(s, p) };
  }
  const one = /^\/workspace\/projects\/([\w-]+)$/.exec(path);
  if (one) {
    const p = s.projects.get(one[1]!);
    if (!p || p.deleted) return { status: 404, body: err('NOT_FOUND') };
    if (method === 'GET') {
      advance(s, p);
      p.last_opened_at = NOW();
      return { status: 200, body: payload(s, p) };
    }
    if (method === 'PATCH') {
      const b = body as { title?: string; settings?: Record<string, unknown> };
      if (b.title) p.title = b.title;
      // ARD 07: preferences are server-owned; a PATCH without them keeps the stored value.
      if (b.settings)
        p.settings =
          'preferences' in b.settings || !p.settings.preferences
            ? b.settings
            : { ...b.settings, preferences: p.settings.preferences };
      p.updated_at = NOW();
      return { status: 200, body: payload(s, p) };
    }
    if (method === 'DELETE') {
      p.deleted = true;
      return { status: 204 };
    }
  }
  // ---- ARD 11: make an approximate room ----
  const scene = /^\/workspace\/projects\/([\w-]+)\/scene$/.exec(path);
  if (scene && method === 'POST') {
    const p = s.projects.get(scene[1]!);
    if (!p || p.deleted || s.scenario !== 'scene') return { status: 404, body: err('NOT_FOUND') };
    return makeScene(p, body);
  }
  const design = /^\/design\/projects\/([\w-]+)$/.exec(path);
  if (design && method === 'GET') {
    return sceneProject(s, design[1]!) ?? { status: 404, body: err('NOT_FOUND') };
  }
  // ---- ARD 08: member inspiration pictures ----
  const refs = /^\/workspace\/projects\/([\w-]+)\/references$/.exec(path);
  if (refs && method === 'POST') {
    const p = s.projects.get(refs[1]!);
    if (!p || p.deleted) return { status: 404, body: err('NOT_FOUND') };
    if (s.scenario !== 'refs')
      return { status: 503, body: err('AI_DISABLED', { reason: 'not_set_up' }) };
    if (p.references.length >= 3)
      return {
        status: 422,
        body: err('VALIDATION_FAILED', { issues: [{ path: 'file_id', rule: 'reference_limit' }] }),
      };
    const b = body as { file_id: string; role: string };
    const ends = (['ready', 'refused', 'failed'] as const)[p.added % 3]!;
    p.added += 1;
    p.references.push({
      id: randomUUID(),
      file_id: b.file_id,
      role: b.role,
      status: 'pending',
      analysis: null,
      created_at: NOW(),
      ends,
    });
    return { status: 201, body: payload(s, p) };
  }
  const oneRef = /^\/workspace\/projects\/([\w-]+)\/references\/([\w-]+)$/.exec(path);
  if (oneRef) {
    const p = s.projects.get(oneRef[1]!);
    const r = p?.references.find((x) => x.id === oneRef[2]);
    if (!p || !r) return { status: 404, body: err('NOT_FOUND') };
    if (method === 'PATCH') {
      const b = body as { role?: string; retry?: true };
      if (b.role) r.role = b.role;
      if (b.retry && r.status === 'failed') {
        r.status = 'pending';
        r.ends = 'ready';
      }
      return { status: 200, body: payload(s, p) };
    }
    if (method === 'DELETE') {
      p.references = p.references.filter((x) => x.id !== r.id);
      return { status: 204 };
    }
  }
  const gen = /^\/workspace\/projects\/([\w-]+)\/generations$/.exec(path);
  if (gen && method === 'POST') {
    const p = s.projects.get(gen[1]!);
    if (!p) return { status: 404, body: err('NOT_FOUND') };
    if (s.scenario === 'notsetup')
      return { status: 503, body: err('AI_DISABLED', { reason: 'not_set_up' }) };
    if (s.remaining <= 0)
      return { status: 429, body: err('AI_LIMIT_REACHED', { reset_at: RESET_AT }) };
    if (!s.consentGiven) return { status: 403, body: err('AI_CONSENT_REQUIRED') };
    if (p.runs.some(isActive))
      return { status: 409, body: err('AI_RUN_IN_PROGRESS', { capability: 'room_redesign' }) };
    const b = body as { settings: Record<string, unknown>; concepts: number };
    p.settings = p.settings.preferences
      ? { ...b.settings, preferences: p.settings.preferences }
      : b.settings;
    s.remaining -= 1;
    const run: Run = {
      run_id: randomUUID(),
      status: 'queued',
      stage: 'queued',
      concept: null,
      of: b.concepts,
      error_code: null,
      use_returned: false,
      concepts: [],
      spec_id: randomUUID(),
      seed: null,
      seed_applied: null,
      brief_source: null,
      description_dropped: false,
      // ARD 08: the stand-in image service takes no pictures, so ready ones go as words.
      references_as_words: p.references.filter((r) => r.status === 'ready').length,
      created_at: NOW(),
    };
    p.runs.push(run);
    return { status: 202, body: run };
  }
  // ---- ARD 09: change one part and tap to select ----
  const edits = /^\/workspace\/projects\/([\w-]+)\/edits$/.exec(path);
  if (edits && method === 'POST') {
    const p = s.projects.get(edits[1]!);
    if (!p || p.deleted || s.scenario === 'member') return { status: 404, body: err('NOT_FOUND') };
    if (s.scenario === 'editnotsetup')
      return { status: 503, body: err('AI_DISABLED', { reason: 'not_set_up' }) };
    const b = body as {
      base_version_id: string;
      kind: string;
      instruction: string;
      selection?: unknown;
      nonce: string;
    };
    const replay = p.edits.find((e) => e.nonce === b.nonce);
    if (replay) return { status: 202, body: { edit_id: replay.id, run_id: replay.run_id } };
    if (!p.versions.some((v) => v.id === b.base_version_id))
      return { status: 404, body: err('NOT_FOUND') };
    if (!s.consentGiven) return { status: 403, body: err('AI_CONSENT_REQUIRED') };
    if (s.editRemaining <= 0)
      return { status: 429, body: err('AI_LIMIT_REACHED', { reset_at: RESET_AT }) };
    if (p.edits.some((e) => e.status === 'queued' || e.status === 'running'))
      return { status: 409, body: err('AI_RUN_IN_PROGRESS', { capability: 'room_edit' }) };
    if (b.kind !== 'lighting' && !b.selection)
      return {
        status: 400,
        body: err('VALIDATION_FAILED', {
          issues: [{ path: '$.selection', rule: 'selection_required' }],
        }),
      };
    s.editRemaining -= 1;
    const edit: Edit = {
      id: randomUUID(),
      base_version_id: b.base_version_id,
      kind: b.kind,
      scope: b.selection ? 'local' : 'whole',
      instruction: b.instruction,
      status: 'queued',
      stage: 'queued',
      run_id: randomUUID(),
      result_version_id: null,
      failure_code: null,
      use_returned: false,
      current_moved: false,
      created_at: NOW(),
      nonce: b.nonce,
      ends: /fail/i.test(b.instruction)
        ? 'failed'
        : /moved/i.test(b.instruction)
          ? 'moved'
          : 'done',
    };
    p.edits.push(edit);
    return { status: 202, body: { edit_id: edit.id, run_id: edit.run_id } };
  }
  const segs = /^\/workspace\/projects\/([\w-]+)\/segments$/.exec(path);
  if (segs && method === 'POST') {
    const p = s.projects.get(segs[1]!);
    if (!p || p.deleted || s.scenario !== 'edits') return { status: 404, body: err('NOT_FOUND') };
    const b = body as { version_id: string };
    const run = randomUUID();
    p.segments = { state: 'loading', run_id: run, version_id: b.version_id, items: [] };
    return { status: 202, body: { run_id: run } };
  }
  // ---- ARD 10: chat turns ----
  const turns = /^\/workspace\/projects\/([\w-]+)\/turns$/.exec(path);
  if (turns) {
    const p = s.projects.get(turns[1]!);
    if (!p || p.deleted || s.scenario !== 'chat') return { status: 404, body: err('NOT_FOUND') };
    if (method === 'GET') {
      const items = [...p.turns].reverse().map((x) => turnView(p, x));
      return { status: 200, body: { items: items.slice(0, 50), next: null } };
    }
    if (method === 'POST') {
      const b = body as { text?: string; version_id?: string | null; nonce?: string };
      const words = typeof b.text === 'string' ? b.text.trim() : '';
      if (!words || words.length > 1000 || !b.nonce || b.nonce.length < 16)
        return { status: 400, body: err('VALIDATION_FAILED') };
      const at = p.turns.findIndex((x) => x.nonce === b.nonce);
      if (at >= 0)
        return {
          status: 200,
          body: {
            member_turn: turnView(p, p.turns[at]!),
            assistant_turn: turnView(p, p.turns[at + 1]!),
          },
        };
      const member: Turn = {
        id: randomUUID(),
        role: 'member',
        text: words,
        intent: null,
        planned_changes: null,
        status: 'done',
        run_id: null,
        created_at: NOW(),
        nonce: b.nonce,
      };
      const reply = planTurn(s, p, words, b.version_id ?? null);
      p.turns.push(member, reply);
      return {
        status: 200,
        body: { member_turn: turnView(p, member), assistant_turn: turnView(p, reply) },
      };
    }
  }
  const keep = /^\/workspace\/projects\/([\w-]+)\/versions\/([\w-]+)\/keep$/.exec(path);
  if (keep && method === 'POST') {
    const p = s.projects.get(keep[1]!);
    const c = p?.runs
      .flatMap((r) => r.concepts.map((x) => [r, x] as const))
      .find(([, x]) => x.output_id === keep[2]);
    if (!p || !c) return { status: 404, body: err('NOT_FOUND') };
    const [, concept] = c;
    // ARD 06: the concept's version already exists (unkept); keep marks it kept and current.
    concept.kept = true;
    for (const v of p.versions) v.is_current = v.id === concept.version_id;
    return { status: 200, body: payload(s, p) };
  }
  // ARD 06 (21b): "Improve" rewrites the words. Not a use. TEST FIXTURE wording only.
  const assist = /^\/workspace\/projects\/([\w-]+)\/prompt-assist$/.exec(path);
  if (assist && method === 'POST') {
    const p = s.projects.get(assist[1]!);
    if (!p) return { status: 404, body: err('NOT_FOUND') };
    if (s.scenario === 'notsetup')
      return { status: 503, body: err('AI_DISABLED', { reason: 'not_set_up' }) };
    if (!s.consentGiven) return { status: 403, body: err('AI_CONSENT_REQUIRED') };
    const raw = (body as { prompt?: unknown }).prompt;
    const words = typeof raw === 'string' ? raw.trim() : '';
    if (!words) return { status: 400, body: err('VALIDATION_FAILED') };
    if (/policy test/i.test(words)) return { status: 422, body: err('AI_POLICY_BLOCKED') };
    return {
      status: 200,
      body: { prompt: `A calm room with ${words}, soft daylight and natural textures` },
    };
  }
  // ---- versions ----
  const restore = /^\/rooms\/versions\/([\w-]+)\/restore$/.exec(path);
  if (restore && method === 'POST') {
    const found = findVersion(s, restore[1]!);
    if (!found) return { status: 404, body: err('NOT_FOUND') };
    const [p, v] = found;
    for (const x of p.versions) x.is_current = x.id === v.id;
    return { status: 200, body: versionList(p) };
  }
  const dup = /^\/rooms\/versions\/([\w-]+)\/duplicate$/.exec(path);
  if (dup && method === 'POST') {
    const found = findVersion(s, dup[1]!);
    if (!found) return { status: 404, body: err('NOT_FOUND') };
    const [p, v] = found;
    // ARD 10 Branch: a copy in the same project, made current, under the version it came from.
    if ((body as { same_project?: boolean } | null)?.same_project) {
      for (const x of p.versions) x.is_current = false;
      p.versions.push({
        ...v,
        id: randomUUID(),
        number: p.versions.length + 1,
        kind: 'copy',
        source_version_id: v.id,
        label: null,
        is_current: true,
        created_at: NOW(),
      });
      return { status: 201, body: versionList(p) };
    }
    const copy = newProject(s, p.source_photo_set_id, p.source_file_id);
    copy.title = `${p.title} copy`;
    copy.settings = { ...p.settings };
    copy.versions[0]!.is_current = false;
    copy.versions.push({
      ...v,
      id: randomUUID(),
      project_id: copy.id,
      number: 2,
      kind: 'copy',
      is_current: true,
    });
    return { status: 201, body: versionList(copy) };
  }
  const note = /^\/rooms\/versions\/([\w-]+)$/.exec(path);
  if (note && method === 'PATCH') {
    const found = findVersion(s, note[1]!);
    if (!found) return { status: 404, body: err('NOT_FOUND') };
    const b = body as { note?: string; label?: string };
    if (b.note !== undefined) found[1].note = b.note || null;
    // ARD 10: the name, trimmed, at most 60; empty clears it.
    if (b.label !== undefined) {
      const label = b.label.trim();
      if (label.length > 60) return { status: 400, body: err('VALIDATION_FAILED') };
      found[1].label = label || null;
    }
    return { status: 200, body: found[1] };
  }
  // ---- shares and exports ----
  const sharing = /^\/rooms\/projects\/([\w-]+)\/sharing$/.exec(path);
  if (sharing && method === 'GET') {
    const p = s.projects.get(sharing[1]!);
    const ids = new Set(p?.versions.map((v) => v.id));
    return {
      status: 200,
      body: {
        project_id: sharing[1],
        approval: null,
        links: s.shares.filter((x) => ids.has(x.version_id)),
        conversations: [],
        limits: { links_per_project: 10 },
      },
    };
  }
  const share = /^\/rooms\/versions\/([\w-]+)\/shares$/.exec(path);
  if (share && method === 'POST') {
    const found = findVersion(s, share[1]!);
    if (!found) return { status: 404, body: err('NOT_FOUND') };
    const tok = token();
    const row: Share = {
      id: randomUUID(),
      version_id: found[1].id,
      version_number: found[1].number,
      created_at: NOW(),
      expires_at: RESET_AT,
    };
    s.shares.push(row);
    return {
      status: 201,
      body: {
        id: row.id,
        version_id: row.version_id,
        token: tok,
        path: `/shared/room/${tok}`,
        expires_at: RESET_AT,
      },
    };
  }
  const revoke = /^\/rooms\/versions\/([\w-]+)\/shares\/([\w-]+)$/.exec(path);
  if (revoke && method === 'DELETE') {
    s.shares = s.shares.filter((x) => x.id !== revoke[2]);
    return { status: 204 };
  }
  const exp = /^\/rooms\/versions\/([\w-]+)\/exports$/.exec(path);
  if (exp && method === 'POST') {
    const found = findVersion(s, exp[1]!);
    if (!found) return { status: 404, body: err('NOT_FOUND') };
    const id = randomUUID();
    s.exports.set(id, 0);
    return { status: 201, body: exportBody(id, found[0].id, found[1].id, false) };
  }
  const expGet = /^\/rooms\/exports\/([\w-]+)$/.exec(path);
  if (expGet && method === 'GET') {
    return { status: 200, body: exportBody(expGet[1]!, randomUUID(), randomUUID(), true) };
  }
  return null;
}

function exportBody(id: string, projectId: string, versionId: string, ready: boolean) {
  return {
    id,
    version_id: versionId,
    project_id: projectId,
    kind: 'image',
    status: ready ? 'ready' : 'preparing',
    stage: ready ? 'ready' : 'adding_mark',
    width: ready ? 1600 : null,
    height: ready ? 1200 : null,
    byte_size: ready ? 1234 : null,
    file_name: 'tatva-design-made-with-ai.png',
    url: ready ? 'http://127.0.0.1:4100/img/export.png' : null,
    url_expires_at: ready ? RESET_AT : null,
    failure_reason: null,
    created_at: NOW(),
  };
}

/**
 * Handles a request when it carries the `e2e_ws` cookie (or is the storage upload). Returns true
 * when it answered. `image` is the stand-in picture for `/api/v1/files/:id`.
 */
export function workspaceRoute(req: IncomingMessage, res: ServerResponse, image: Buffer): boolean {
  const url = new URL(req.url ?? '/', 'http://stub');
  if (url.pathname === '/e2e/ws-calls') {
    // The requests one test's cookie made, for specs that assert a body.
    const calls = states.get(url.searchParams.get('key') ?? '')?.calls ?? [];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(calls));
    return true;
  }
  if (url.pathname === '/upload') {
    // The presigned storage POST (XMLHttpRequest from the page): accept and drain it.
    req.resume();
    req.on('end', () => res.writeHead(204, { 'access-control-allow-origin': '*' }).end());
    return true;
  }
  const s = stateFor(req.headers.cookie ?? '');
  if (!s || !url.pathname.startsWith('/api/v1/')) return false;
  const path = url.pathname.slice('/api/v1'.length);
  if (/^\/files\/[\w-]+$/.test(path) && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    res.end(image);
    return true;
  }
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const text = Buffer.concat(chunks).toString('utf8');
    let body: unknown = undefined;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    s.calls.push({ method: req.method ?? 'GET', path, body });
    const reply = route(s, req.method ?? 'GET', path, url.searchParams, body) ?? {
      status: 404,
      body: err('NOT_FOUND'),
    };
    if (reply.status === 204) return res.writeHead(204).end();
    res.writeHead(reply.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.body));
  });
  return true;
}

// A stand-in for signed storage links: the brand share image, served from here.
const SIGNED_IMAGE = readFileSync(new URL('../public/brand/tatva-share.png', import.meta.url));

createServer((req, res) => {
  if (req.url === '/healthz') return res.writeHead(200).end('ok');
  // AHS-P05.2: the 3D editor test server (port 3011) reads this API under `/e3d`, where the stored
  // `editor_3d` switch answers on (so the web's stored-switch path is what turns the editor on);
  // every other route answers as it does at the root.
  if (req.url?.startsWith('/e3d/')) {
    if (req.url.split('?')[0] === '/e3d/api/v1/app/features')
      return json(res, 200, {
        flags: { ...EC_FEATURES.flags, editor_3d: { state: 'on', missing: [] } },
      });
    req.url = req.url.slice('/e3d'.length);
  }
  // G-03: a test tells the stub how one share token answers (share-links.spec.ts).
  if (req.method === 'POST' && req.url === '/__e2e/shares') {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      const b = JSON.parse(raw) as { path: string; status: number; body: unknown };
      registerShare(b.path, b.status, b.body);
      res.writeHead(204).end();
    });
    return;
  }
  // ARD 04A: the workspace routes for a test that set the `e2e_ws` cookie, and the storage upload.
  if (workspaceRoute(req, res, SIGNED_IMAGE)) return;
  // G-13: the canvas routes for the STUB_CANVAS run (any method, JSON body).
  // G-16: tickets for the realtime service the canvas run starts in this process, and switches for
  // the e2e to stop and start it (TEST FIXTURES only).
  if (
    process.env.STUB_CANVAS === 'on' &&
    (req.url === '/api/v1/realtime/tickets' || req.url?.startsWith('/e2e/realtime/'))
  ) {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      void realtimeStub(req.url!, raw).then((r) => json(res, r.status, r.body));
    });
    return;
  }
  // W0.03: a new canvas is filed under a project, so the canvas pages read the member's projects.
  if (process.env.STUB_CANVAS === 'on' && (req.url ?? '').split('?')[0] === '/api/v1/me/projects') {
    const r = spineStub(new URL(req.url!, 'http://stub'))!;
    json(res, r.status, r.body);
    return;
  }
  if (
    process.env.STUB_CANVAS === 'on' &&
    /^\/api\/v1\/(canvas\/(documents|threads|comments|exports|shares)|shared\/canvas)/.test(
      req.url ?? '',
    )
  ) {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', () => {
      const r = canvasStub(
        new URL(req.url!, 'http://stub'),
        req.method ?? 'GET',
        raw ? (JSON.parse(raw) as unknown) : null,
      );
      if (r) json(res, r.status, r.body);
      else json(res, 404, error('NOT_FOUND'));
    });
    return;
  }
  if (req.url?.startsWith('/img/')) {
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    return res.end(SIGNED_IMAGE);
  }
  if (req.method === 'GET' && req.url === '/api/v1/app/status') return json(res, 200, STATUS);
  if (req.method === 'GET') {
    const inm = req.headers['if-none-match'];
    if (publicRoute(req.url ?? '', res, typeof inm === 'string' ? inm : undefined)) return;
    if (ecPublicRoute(req.url ?? '', res)) return;
  }
  // G-04: the site search posts its text in the body (MVP-D-077); the stub answers empty lists.
  if (req.method === 'POST' && /^\/api\/v1\/(studio|professionals)\/search$/.test(req.url ?? '')) {
    req.resume();
    if (ecPublicRoute(req.url ?? '', res)) return;
  }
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
  if (req.method === 'GET' && req.url === '/api/v1/admin/me') {
    const body = me(role);
    if (cookie === 'e2e-ops-idle-session') {
      body.idle_expires_at = new Date(Date.now() + 90_000).toISOString();
    }
    return json(res, 200, body);
  }
  if (req.method === 'GET' && req.url === '/api/v1/admin/taxonomy/categories') {
    // Support never sees the internal target (12 §8.5 item 3).
    const rows = CATEGORIES.map((c) => (role === 'support' ? { ...c, target_count: null } : c));
    return json(res, 200, { data: rows });
  }
  // G-06: the console Collections reads (a stand-in launch set: drafts only, nothing live yet).
  if (req.method === 'GET' && req.url?.startsWith('/api/v1/admin/collections')) {
    const c1 = {
      id: '00000000-0000-4000-8000-00000000c0c1',
      slug: 'pooja-corners-for-small-flats',
      title: 'Pooja corners for small flats',
      dek: null,
      kind: 'editorial',
      status: 'draft',
      primary_node_id: null,
      cover_file_id: null,
      rule: null,
      starts_at: null,
      ends_at: null,
      published_at: null,
      unpublished_at: null,
      item_count: 2,
      visible_count: 2,
      updated_at: '2026-11-25T06:00:00.000Z',
    };
    const items = [1, 2].map((n) => ({
      id: `00000000-0000-4000-8000-00000000c1${n}0`,
      position: n - 1,
      pinned: n === 1,
      made_with_ai: false,
      studio_design_id: `00000000-0000-4000-8000-00000000d1${n}0`,
      library_asset_id: null,
      design_id: `00000000-0000-4000-8000-00000000d1${n}0`,
      title: n === 1 ? 'Teak pooja unit with jaali doors' : 'Marble niche in a living room',
      file_id: null,
      visible: true,
      node_ids: [],
      spec: {},
    }));
    if (req.url === '/api/v1/admin/collections')
      return json(res, 200, { data: [c1], min_live_items: 12 });
    if (req.url === '/api/v1/admin/collections/tagging')
      return json(res, 200, {
        suggestions: 'not_set_up',
        data: [
          {
            item_id: items[1]!.id,
            collection_id: c1.id,
            collection_title: c1.title,
            title: items[1]!.title,
            file_id: null,
            node_ids: [],
            ai_read_keys: ['material'],
            ai_read_values: [{ key: 'material', value: 'Marble' }],
            suggestions: [],
          },
        ],
      });
    if (req.url === '/api/v1/admin/collections/expiry')
      return json(res, 200, { warning_days: 30, data: [] });
    if (req.url === '/api/v1/admin/collections/ingestion')
      return json(res, 200, {
        provider: 'fixture_only',
        imports_allowed: false,
        sources: [
          {
            id: '00000000-0000-4000-8000-00000000e0e1',
            name: 'Tatva editorial',
            channel: 'tatva_editorial',
            status: 'active',
            licences: 1,
            assets_total: 2,
            assets_published: 2,
            last_import_at: null,
          },
        ],
      });
    if (req.url === `/api/v1/admin/collections/${c1.id}`)
      return json(res, 200, { collection: c1, items });
  }
  if (req.method === 'GET' && req.url === '/api/v1/admin/taxonomy/nodes') {
    const n = (slug: string, title: string, kind: string, parent: string | null, i: number) => ({
      id: `00000000-0000-4000-8000-0000000a${String(i).padStart(4, '0')}`,
      kind,
      slug,
      path: parent ? `${kind}/${parent}/${slug}` : `${kind}/${slug}`,
      parent_id: parent ? '00000000-0000-4000-8000-0000000a0000' : null,
      title,
      description: null,
      seo_title: null,
      seo_description: null,
      position: i,
      status: 'draft',
      replacement_id: null,
      synonyms: [],
      live_items: 0,
      filed_items: 0,
      spec_field_count: parent ? 0 : 11,
    });
    return json(res, 200, {
      min_live_items: 12,
      data: [
        n('kitchen', 'Kitchen', 'rooms', null, 0),
        n('l-shaped', 'L-shaped', 'rooms', 'kitchen', 1),
        n('island', 'Island', 'rooms', 'kitchen', 2),
        n('wardrobe', 'Wardrobe', 'modular', null, 3),
      ],
    });
  }
  const url = new URL(req.url ?? '/', 'http://stub');
  if (operationsRoute(url, req.method ?? 'GET', role, scenarioOf(cookie), res)) return;
  if (aiControlsRoute(url, req.method ?? 'GET', role, res)) return;
  if (req.method === 'GET' && url.pathname === '/api/v1/admin/verifications') {
    if (role === 'support') return json(res, 403, error('STAFF_ROLE_REQUIRED'));
    if (url.searchParams.get('q') === 'stub-error') return json(res, 500, error('INTERNAL_ERROR'));
    return json(res, 200, queue(url.searchParams));
  }
  const read = READS[req.url ?? ''];
  if (req.method === 'GET' && read) return json(res, 200, read);
  json(res, 404, error('NOT_FOUND'));
}).listen(STUB_PORT, '127.0.0.1');

// G-10: project spine fixtures for the screenshot run (STUB_SPINE=on). TEST FIXTURES only.
const SPINE_PID = '00000000-0000-4000-8000-00000000a010';
const SPINE_T = '2026-11-25T06:00:00.000Z';
function spineAsset(n: number, o: Record<string, unknown> = {}) {
  return {
    id: `00000000-0000-4000-8000-0000000b${String(n).padStart(4, '0')}`,
    project_id: SPINE_PID,
    kind: 'studio_design',
    ref_id: `00000000-0000-4000-8000-0000000d${String(n).padStart(4, '0')}`,
    plan_version: null,
    title: [
      'Sage L-shaped kitchen',
      'Walnut island kitchen',
      'Teak pooja corner',
      'Cane and linen bedroom',
    ][n % 4],
    file_id: null,
    source_kind: 'collection',
    made_with_ai: false,
    credit: 'Photo: Tatva Environment',
    available: true,
    provenance: { origin: 'collection' },
    added_by_first_name: 'Asha',
    created_at: SPINE_T,
    ...o,
  };
}
const SPINE_ASSETS = [
  spineAsset(1),
  spineAsset(2),
  spineAsset(3, {
    kind: 'plan_version',
    title: 'Ground floor plan',
    source_kind: 'plan',
    credit: null,
  }),
  spineAsset(4, {
    kind: 'redesign_version',
    title: 'Bedroom, version 2',
    source_kind: 'studio',
    made_with_ai: true,
    credit: null,
  }),
  spineAsset(5, { kind: 'board', title: 'Kitchen ideas', source_kind: 'board', credit: null }),
  spineAsset(6, {
    kind: 'file',
    title: 'Site photo, north wall',
    source_kind: 'upload',
    credit: null,
  }),
];
function spineList(data: unknown[]) {
  const counts: Record<string, number> = {};
  for (const a of data as { kind: string }[]) counts[a.kind] = (counts[a.kind] ?? 0) + 1;
  return { data, next_cursor: null, counts, viewer_role: 'owner' };
}
function spineStub(url: URL): { status: number; body: unknown } | null {
  const p = url.pathname.replace('/api/v1', '');
  if (p === '/me/projects')
    return {
      status: 200,
      body: {
        data: [
          {
            id: SPINE_PID,
            name: 'Our flat in Whitefield',
            role: 'owner',
            invite_id: null,
            cover_file_id: null,
            asset_count: SPINE_ASSETS.length,
            last_activity_at: SPINE_T,
            owner_first_name: 'Asha',
          },
          {
            id: '00000000-0000-4000-8000-00000000a011',
            name: 'My designs',
            role: 'owner',
            invite_id: null,
            cover_file_id: null,
            asset_count: 3,
            last_activity_at: '2026-11-20T06:00:00.000Z',
            owner_first_name: 'Asha',
          },
          {
            id: '00000000-0000-4000-8000-00000000a012',
            name: 'Home project',
            role: 'viewer',
            invite_id: '00000000-0000-4000-8000-00000000e012',
            cover_file_id: null,
            asset_count: 0,
            last_activity_at: SPINE_T,
            owner_first_name: 'Ravi',
          },
        ],
      },
    };
  if (p === `/home-projects/${SPINE_PID}/assets` || p === '/me/library') {
    const kind = url.searchParams.get('kind');
    const ai = url.searchParams.get('made_with_ai') === 'true';
    const all = SPINE_ASSETS.filter((a) => !ai || a.made_with_ai);
    return {
      status: 200,
      body: {
        ...spineList(all.filter((a) => !kind || a.kind === kind)),
        counts: spineList(all).counts,
      },
    };
  }
  if (p === `/home-projects/${SPINE_PID}/members`)
    return {
      status: 200,
      body: {
        owner_first_name: 'Asha',
        data: [
          {
            id: '00000000-0000-4000-8000-00000000e001',
            role: 'editor',
            status: 'active',
            first_name: 'Ravi',
            phone_last4: null,
            pending_account: false,
            created_at: SPINE_T,
          },
          {
            id: '00000000-0000-4000-8000-00000000e002',
            role: 'viewer',
            status: 'invited',
            first_name: null,
            phone_last4: '4321',
            pending_account: true,
            created_at: SPINE_T,
          },
        ],
        viewer_role: 'owner',
        viewer_member_id: null,
        max_members: 8,
      },
    };
  // W0.03: the jobs linked to the project.
  if (p === `/home-projects/${SPINE_PID}/jobs`)
    return {
      status: 200,
      body: {
        data: [
          {
            id: '00000000-0000-4000-8000-00000000a021',
            title: 'Kitchen and living room',
            status: 'active',
            professional_name: 'Sharma Interiors',
            accepted_estimate_version: 1,
            updated_at: SPINE_T,
          },
        ],
      },
    };
  if (p === `/home-projects/${SPINE_PID}/steps`)
    return {
      status: 200,
      body: {
        project_id: SPINE_PID,
        items: [
          {
            id: '00000000-0000-4000-8000-00000000c001',
            title: 'Measure the kitchen walls',
            who: null,
            due_on: null,
            done: true,
            done_at: SPINE_T,
            done_by_first_name: 'Asha',
            created_at: SPINE_T,
          },
          {
            id: '00000000-0000-4000-8000-00000000c002',
            title: 'Choose the counter stone',
            who: null,
            due_on: null,
            done: false,
            done_at: null,
            done_by_first_name: null,
            created_at: SPINE_T,
          },
        ],
        max: 50,
      },
    };
  return null;
}

// G-13: Creative Canvas fixtures for STUB_CANVAS=on. TEST FIXTURES only; documents live in memory.
// G-14: import panel candidates by tab (TEST FIXTURES only; the names are invented).
const CANVAS_CANDIDATES: Record<
  string,
  { source: string; id: string; title: string; hex?: string; credit?: string }[]
> = {
  catalogue: [
    {
      source: 'catalogue_product',
      id: '00000000-0000-4000-8000-0000000c4001',
      title: 'Teak dining table',
    },
    {
      source: 'catalogue_finish',
      id: '00000000-0000-4000-8000-0000000c4101',
      title: 'Natural oak',
      hex: '#C8A27A',
      credit: 'wood',
    },
    {
      source: 'catalogue_finish',
      id: '00000000-0000-4000-8000-0000000c4102',
      title: 'Terracotta',
      hex: '#B5543A',
      credit: 'tile',
    },
  ],
  boards: [
    {
      source: 'board_item',
      id: '00000000-0000-4000-8000-0000000c4201',
      title: 'Sage',
      hex: '#A3B18A',
    },
  ],
};
const CANVAS_T = '2026-11-25T06:00:00.000Z';
export const CANVAS_PERF_ID = '00000000-0000-4000-8000-00000000c0de';
type StubEl = Record<string, unknown> & { id: string };
const canvasDocs = new Map<string, { title: string; version: number; els: Map<string, StubEl> }>();
function perfDoc() {
  const els = new Map<string, StubEl>();
  for (let i = 0; i < 2000; i++) {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const kind = i % 4;
    els.set(id, {
      id,
      type: kind === 0 ? 'sticky' : kind === 1 ? 'text' : 'shape',
      parent_id: null,
      z: i,
      x: (i % 50) * 220,
      y: Math.floor(i / 50) * 220,
      w: 200,
      h: 160,
      rotation: 0,
      props:
        kind === 0
          ? { text: `Note ${i}`, colour: 'sand' }
          : kind === 1
            ? { text: `Label ${i}`, size: 'm' }
            : { shape: kind === 2 ? 'rectangle' : 'ellipse', fill: 'sage' },
      locked: false,
      version: 1,
      file_id: null,
    });
  }
  return { title: 'Large board', version: 1, els };
}
function canvasDocView(
  id: string,
  d: { title: string; version: number; els: Map<string, StubEl> },
) {
  return {
    id,
    project_id: null,
    title: d.title,
    kind: 'infinite',
    source_board_id: null,
    version: d.version,
    role: 'owner',
    element_count: d.els.size,
    updated_at: CANVAS_T,
  };
}
// G-16: the real realtime service (apps/realtime, built) in this process, on port 4101, with an
// in-memory API over `canvasDocs`. TEST FIXTURES only: the secret is made per run.
/** The built service (`pnpm --filter @tatva/realtime build`), loaded at run time. */
const RT_DIST = '../../realtime/dist/';
const RT_SECRET = randomBytesB64();
function randomBytesB64(): string {
  return Buffer.from(Array.from({ length: 32 }, () => Math.floor(Math.random() * 256))).toString(
    'base64',
  );
}
let rtServer: { listen: () => Promise<unknown>; destroy: () => Promise<void> } | null = null;
let rtSign: ((secret: string, payload: object) => string) | null = null;
async function startRealtime(): Promise<void> {
  if (rtServer) return;
  const srv = (await import(RT_DIST + 'server.js')) as unknown as {
    createRealtimeServer: (o: object) => {
      server: { listen: () => Promise<unknown>; destroy: () => Promise<void> };
    };
  };
  const tok = (await import(RT_DIST + 'token.js')) as unknown as {
    signToken: (s: string, p: object) => string;
  };
  rtSign = tok.signToken;
  const api = {
    load: (id: string) => {
      const d = canvasDocs.get(id);
      return Promise.resolve({
        version: d?.version ?? 1,
        ydoc_state: null,
        elements: d ? [...d.els.values()] : [],
      });
    },
    store: (
      id: string,
      body: {
        ops: {
          op: string;
          element?: StubEl;
          id?: string;
          fields?: Record<string, unknown>;
          z?: number;
        }[];
      },
    ) => {
      const d = canvasDocs.get(id);
      if (!d) return Promise.reject(new Error('missing'));
      for (const o of body.ops) {
        if (o.op === 'create' && o.element)
          d.els.set(o.element.id, { ...o.element, version: 1, file_id: null });
        if (o.op === 'delete' && o.id) d.els.delete(o.id);
        if (o.op === 'update' && o.id && d.els.has(o.id))
          d.els.set(o.id, { ...d.els.get(o.id)!, ...o.fields });
        if (o.op === 'reorder' && o.id && d.els.has(o.id))
          d.els.set(o.id, { ...d.els.get(o.id)!, z: o.z });
      }
      d.version += 1;
      return Promise.resolve({ version: d.version, merged: false });
    },
  };
  rtServer = srv.createRealtimeServer({
    secret: RT_SECRET,
    api,
    config: {
      maxMessageBytes: 1_048_576,
      maxConnectionsPerDocument: 20,
      idleDisconnectSeconds: 600,
      origins: [],
      debounceMs: 300,
      maxDebounceMs: 1000,
    },
    log: { info: () => undefined, warn: () => undefined },
    port: 4101,
  }).server;
  await rtServer.listen();
}
async function realtimeStub(url: string, raw: string): Promise<{ status: number; body: unknown }> {
  if (url === '/e2e/realtime/stop') {
    await rtServer?.destroy();
    rtServer = null;
    return { status: 200, body: { stopped: true } };
  }
  if (url === '/e2e/realtime/start') {
    await startRealtime();
    return { status: 200, body: { started: true } };
  }
  await startRealtime().catch(() => undefined);
  const docId = (JSON.parse(raw || '{}') as { document_id?: string }).document_id ?? '';
  const exp = Math.floor(Date.now() / 1000) + 120;
  const n = ['Asha', 'Ravi'][Math.floor(Math.random() * 2)]!;
  return {
    status: 201,
    body: {
      ticket: rtSign!(RT_SECRET, {
        v: 1,
        u: '00000000-0000-4000-8000-0000000ce101',
        d: docId,
        a: 'edit',
        n,
        exp,
      }),
      url: 'ws://127.0.0.1:4101',
      access: 'edit',
      expires_at: new Date(exp * 1000).toISOString().replace(/\.\d{3}Z$/, '.000Z'),
      name: n,
      fallback_after_seconds: 3,
    },
  };
}

// G-15: versions, threads, exports and share links for the canvas run (TEST FIXTURES only; names invented).
type StubThread = {
  id: string;
  doc: string;
  x: number;
  y: number;
  resolved_at: string | null;
  comments: { id: string; author_name: string; body: string }[];
};
const canvasThreads: StubThread[] = [];
const canvasVersions = new Map<string, { number: number; label: string | null }[]>();
const canvasShares = new Map<string, { id: string; role: string; revoked: boolean }[]>();
const canvasExports = new Map<string, { id: string; doc: string; format: string; polls: number }>();
function threadView(t: StubThread) {
  return {
    id: t.id,
    anchor_kind: 'point',
    element_id: null,
    orphaned: false,
    x: t.x,
    y: t.y,
    made_on_version: 1,
    resolved_at: t.resolved_at,
    created_at: CANVAS_T,
    last_activity_at: CANVAS_T,
    unread: false,
    comments: t.comments.map((c) => ({
      ...c,
      mine: true,
      mentions: [],
      created_at: CANVAS_T,
      edited_at: null,
    })),
  };
}
function canvasCollabStub(
  p: string,
  method: string,
  body: unknown,
): { status: number; body: unknown } | null {
  const b = (body ?? {}) as Record<string, unknown>;
  let m =
    /^\/canvas\/documents\/([0-9a-f-]{36})\/(threads|threads\/read|people|versions|exports|shares)$/.exec(
      p,
    );
  if (m) {
    const [, doc, what] = m as unknown as [string, string, string];
    if (what === 'people')
      return {
        status: 200,
        body: { data: [{ user_id: '00000000-0000-4000-8000-0000000c5001', name: 'Ravi' }] },
      };
    if (what === 'threads/read') return { status: 204, body: null };
    if (what === 'threads' && method === 'GET') {
      const data = canvasThreads.filter((t) => t.doc === doc).map(threadView);
      return { status: 200, body: { data, unread_count: 0 } };
    }
    if (what === 'threads') {
      const a = b.anchor as { x?: number; y?: number };
      const t: StubThread = {
        id: crypto.randomUUID(),
        doc,
        x: a.x ?? 0,
        y: a.y ?? 0,
        resolved_at: null,
        comments: [{ id: crypto.randomUUID(), author_name: 'Asha', body: String(b.body) }],
      };
      canvasThreads.push(t);
      return { status: 201, body: threadView(t) };
    }
    if (what === 'versions' && method === 'GET') {
      const list = [...(canvasVersions.get(doc) ?? [])].reverse();
      return {
        status: 200,
        body: {
          data: list.map((v) => ({
            ...v,
            element_count: 3,
            made_by_name: 'Asha',
            restored_from: null,
            created_at: CANVAS_T,
          })),
        },
      };
    }
    if (what === 'versions') {
      const list = canvasVersions.get(doc) ?? [];
      const v = { number: list.length + 1, label: typeof b.label === 'string' ? b.label : null };
      canvasVersions.set(doc, [...list, v]);
      return {
        status: 201,
        body: {
          ...v,
          element_count: 3,
          made_by_name: 'Asha',
          restored_from: null,
          created_at: CANVAS_T,
        },
      };
    }
    if (what === 'exports') {
      const id = crypto.randomUUID();
      canvasExports.set(id, { id, doc, format: String(b.format), polls: 0 });
      return {
        status: 202,
        body: {
          id,
          document_id: doc,
          format: b.format,
          status: 'queued',
          stage: null,
          progress: 0,
          page_count: null,
          download_url: null,
          error_code: null,
          created_at: CANVAS_T,
        },
      };
    }
    if (what === 'shares' && method === 'GET') {
      return {
        status: 200,
        body: {
          data: (canvasShares.get(doc) ?? []).map((x) => ({
            id: x.id,
            role: x.role,
            created_at: CANVAS_T,
            expires_at: '2026-12-26T06:00:00.000Z',
            revoked: x.revoked,
            last_used_at: null,
          })),
        },
      };
    }
    if (what === 'shares') {
      const x = { id: crypto.randomUUID(), role: String(b.role), revoked: false };
      canvasShares.set(doc, [...(canvasShares.get(doc) ?? []), x]);
      return {
        status: 201,
        body: {
          id: x.id,
          role: x.role,
          created_at: CANVAS_T,
          expires_at: '2026-12-26T06:00:00.000Z',
          revoked: false,
          last_used_at: null,
          token: 'e2eShareToken0123456789abcdefghijklmnopqrstu',
        },
      };
    }
  }
  m = /^\/canvas\/exports\/([0-9a-f-]{36})$/.exec(p);
  if (m) {
    const e = canvasExports.get(m[1]!);
    if (!e) return null;
    e.polls += 1;
    const ready = e.polls > 1;
    return {
      status: 200,
      body: {
        id: e.id,
        document_id: e.doc,
        format: e.format,
        status: ready ? 'ready' : 'rendering',
        stage: ready ? null : 'drawing',
        progress: ready ? 100 : 60,
        page_count: ready ? 1 : null,
        download_url: ready ? 'http://127.0.0.1:4100/e2e/export.pdf' : null,
        error_code: null,
        created_at: CANVAS_T,
      },
    };
  }
  m = /^\/canvas\/threads\/([0-9a-f-]{36})\/(comments|resolve)$/.exec(p);
  if (m) {
    const t = canvasThreads.find((x) => x.id === m[1]);
    if (!t) return null;
    if (m[2] === 'comments')
      t.comments.push({ id: crypto.randomUUID(), author_name: 'Asha', body: String(b.body) });
    else t.resolved_at = b.resolved ? CANVAS_T : null;
    return { status: m[2] === 'comments' ? 201 : 200, body: threadView(t) };
  }
  return null;
}

function canvasStub(
  url: URL,
  method: string,
  body: unknown,
): { status: number; body: unknown } | null {
  const p = url.pathname.replace('/api/v1', '');
  const collab = canvasCollabStub(p, method, body);
  if (collab) return collab;
  if (!p.startsWith('/canvas/documents')) return null;
  if (!canvasDocs.has(CANVAS_PERF_ID)) canvasDocs.set(CANVAS_PERF_ID, perfDoc());
  if (p === '/canvas/documents' && method === 'GET')
    return { status: 200, body: { data: [...canvasDocs].map(([id, d]) => canvasDocView(id, d)) } };
  if (p === '/canvas/documents' && method === 'POST') {
    // W0.03: as the API, a new canvas must name its home project.
    if (!(body as { home_project_id?: string } | null)?.home_project_id)
      return {
        status: 400,
        body: {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'VALIDATION_FAILED',
            details: {},
            request_id: 'e2e',
          },
        },
      };
    const id = crypto.randomUUID();
    canvasDocs.set(id, {
      title: (body as { title?: string })?.title ?? 'Untitled canvas',
      version: 1,
      els: new Map(),
    });
    return { status: 201, body: canvasDocView(id, canvasDocs.get(id)!) };
  }
  // G-14: the import panel lists and the interior imports (finishes, a board swatch, a product card).
  const g14 = /^\/canvas\/documents\/([0-9a-f-]{36})\/(import-candidates|import)$/.exec(p);
  const gd = g14 ? canvasDocs.get(g14[1]!) : undefined;
  if (g14 && gd && g14[2] === 'import-candidates') {
    const tab = url.searchParams.get('tab') ?? 'uploads';
    return {
      status: 200,
      body: {
        tab,
        data: (CANVAS_CANDIDATES[tab] ?? []).map((c) => ({
          file_id: null,
          hex: null,
          credit: null,
          made_with_ai: false,
          ...c,
        })),
      },
    };
  }
  if (g14 && gd && g14[2] === 'import' && method === 'POST') {
    const b = body as {
      source: string;
      x: number;
      y: number;
      finish_id?: string;
      item_id?: string;
      product_id?: string;
    };
    const at = {
      parent_id: null,
      z: gd.els.size + 1,
      x: b.x,
      y: b.y,
      rotation: 0,
      locked: false,
      version: 1,
      file_id: null,
    };
    const els: StubEl[] = [];
    if (b.source === 'catalogue_finish') {
      const f = CANVAS_CANDIDATES.catalogue!.find((c) => c.id === b.finish_id)!;
      els.push({
        id: crypto.randomUUID(),
        type: 'swatch',
        ...at,
        w: 160,
        h: 200,
        props: { name: f.title, hex: String(f.hex).toLowerCase(), family: f.credit },
      });
    } else if (b.source === 'board_item')
      els.push({
        id: crypto.randomUUID(),
        type: 'swatch',
        ...at,
        w: 160,
        h: 200,
        props: { name: 'Sage', hex: '#a3b18a' },
      });
    else if (b.source === 'catalogue_product')
      els.push({
        id: crypto.randomUUID(),
        type: 'product',
        ...at,
        w: 240,
        h: 320,
        props: {
          product_id: b.product_id,
          file_id: null,
          name: 'Teak dining table',
          size_line: '180 x 90 x 75 cm · Estimated',
          from: 'catalogue',
          caption: true,
        },
      });
    else
      return {
        status: 404,
        body: {
          error: { code: 'NOT_FOUND', message: 'Not found.', details: {}, request_id: 'e2e' },
        },
      };
    for (const e of els) gd.els.set(e.id, e);
    gd.version += 1;
    return { status: 201, body: { version: gd.version, merged: false, elements: els } };
  }
  const m = /^\/canvas\/documents\/([0-9a-f-]{36})(\/ops)?$/.exec(p);
  const d = m ? canvasDocs.get(m[1]!) : undefined;
  if (!m || !d)
    return {
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'Not found.', details: {}, request_id: 'e2e' } },
    };
  if (!m[2] && method === 'GET')
    return {
      status: 200,
      body: { document: canvasDocView(m[1]!, d), elements: [...d.els.values()] },
    };
  if (m[2] && method === 'POST') {
    const b = body as {
      ops: {
        op: string;
        element?: StubEl;
        id?: string;
        fields?: Record<string, unknown>;
        z?: number;
      }[];
    };
    for (const o of b.ops) {
      if (o.op === 'create' && o.element)
        d.els.set(o.element.id, { ...o.element, version: 1, file_id: null });
      if (o.op === 'delete' && o.id) d.els.delete(o.id);
      if (o.op === 'update' && o.id && d.els.has(o.id))
        d.els.set(o.id, { ...d.els.get(o.id)!, ...o.fields });
      if (o.op === 'reorder' && o.id && d.els.has(o.id))
        d.els.set(o.id, { ...d.els.get(o.id)!, z: o.z });
    }
    d.version += 1;
    return { status: 200, body: { version: d.version, merged: false, elements: [] } };
  }
  return null;
}
