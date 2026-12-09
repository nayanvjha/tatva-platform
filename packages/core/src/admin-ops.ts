/**
 * P14 admin operations rules shared by the API, the console and the 7.10 RBAC suite (P14-PLAN §5,
 * 08 §5 permission matrix, 12 §2.4 and §6.1). Plain values only, so this package stays free of
 * framework and schema imports.
 */

export type StaffRole = 'ops' | 'support' | 'super_admin';
export const STAFF_ROLES: readonly StaffRole[] = ['ops', 'support', 'super_admin'];

/** A allowed, S allowed with a narrower scope (the note says how), D refused with 403. */
export type Grant = 'A' | 'S' | 'D';

/** Staff reason levels (12 §3): R any reason, C1 confirm, C2 destructive (10 characters), AR access reason. */
export type ReasonRule = 'none' | 'R' | 'C1' | 'C2' | 'AR' | 'AR_PHONE' | 'by_action';

export interface AdminRoute {
  /** The 08 §5 row number. */
  row: number;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT';
  /** OpenAPI path with `{id}` parameters. */
  path: string;
  grants: Readonly<Record<StaffRole, Grant>>;
  reason: ReasonRule;
  /** Audit actions the route writes (none for counts-only reads). */
  audit: readonly string[];
  /** A route-specific limit; every other route uses the default admin limit. */
  limit?: { id: string; perHour: number };
  /** What "S" means for Support. */
  scope?: string;
}

/**
 * The P14 rows of the 08 §5 matrix, as built (P14-PLAN §5). Row 23 is the existing image review
 * decision (`POST /admin/files/{id}/moderation`, D-P14-09) rather than a second held-image route.
 */
export const ADMIN_OPS_ROUTES: readonly AdminRoute[] = [
  {
    row: 3,
    method: 'GET',
    path: '/admin/dashboard',
    grants: { ops: 'A', support: 'S', super_admin: 'A' },
    reason: 'none',
    audit: [],
    scope: 'category_density is null',
  },
  {
    row: 13,
    method: 'GET',
    path: '/admin/users',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  {
    row: 14,
    method: 'POST',
    path: '/admin/users/search',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'AR_PHONE',
    audit: ['user.search_phone'],
  },
  {
    row: 15,
    method: 'GET',
    path: '/admin/users/{id}',
    grants: { ops: 'A', support: 'S', super_admin: 'A' },
    reason: 'AR',
    audit: ['user.read_private'],
    scope: 'no verification case detail',
  },
  {
    row: 16,
    method: 'POST',
    path: '/admin/users/{id}/reveal',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'AR',
    audit: ['user.reveal_phone', 'user.reveal_email'],
    limit: { id: 'L-31', perHour: 30 },
  },
  {
    row: 17,
    method: 'POST',
    path: '/admin/users/{id}/suspend',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'C2',
    audit: ['user.suspend'],
  },
  {
    row: 18,
    method: 'POST',
    path: '/admin/users/{id}/reinstate',
    grants: { ops: 'S', support: 'D', super_admin: 'S' },
    reason: 'C1',
    audit: ['user.reinstate'],
    scope: 'never the staff member whose suspension stands',
  },
  {
    row: 19,
    method: 'POST',
    path: '/admin/users/{id}/sessions/revoke',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'C1',
    audit: ['user.sessions_revoke'],
  },
  {
    row: 20,
    method: 'GET',
    path: '/admin/reports',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  {
    row: 20,
    method: 'GET',
    path: '/admin/reports/{id}',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'AR',
    audit: ['report.read_private'],
  },
  {
    row: 21,
    method: 'PATCH',
    path: '/admin/reports/{id}',
    grants: { ops: 'A', support: 'S', super_admin: 'A' },
    reason: 'R',
    audit: ['report.assign', 'report.severity_change'],
    scope: 'assign and take, never severity',
  },
  {
    row: 22,
    method: 'POST',
    path: '/admin/reports/{id}/decision',
    grants: { ops: 'A', support: 'S', super_admin: 'A' },
    reason: 'by_action',
    audit: ['report.decide', 'user.suspend'],
    scope:
      'dismiss, hide, warn; never suspend; never a dismiss that restores an auto-hidden target',
  },
  {
    row: 23,
    method: 'POST',
    path: '/admin/files/{id}/moderation',
    grants: { ops: 'A', support: 'S', super_admin: 'A' },
    reason: 'by_action',
    audit: ['file.moderation_decided'],
    scope: 'remove only; release is a restore',
  },
  {
    row: 24,
    method: 'POST',
    path: '/admin/moderation/hide',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'C1',
    audit: ['moderation.hide'],
  },
  {
    row: 25,
    method: 'POST',
    path: '/admin/moderation/restore',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'C1',
    audit: ['moderation.restore'],
  },
  {
    row: 26,
    method: 'POST',
    path: '/admin/professionals/{id}/publishing',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'by_action',
    audit: ['professional.publishing_suspend', 'professional.publishing_reinstate'],
  },
  {
    row: 42,
    method: 'GET',
    path: '/admin/settings/maintenance',
    grants: { ops: 'D', support: 'D', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  {
    row: 42,
    method: 'PUT',
    path: '/admin/settings/maintenance',
    grants: { ops: 'D', support: 'D', super_admin: 'A' },
    reason: 'C2',
    audit: ['settings.update'],
  },
  // EC-003 Feature status (EC-A-01, EC-A-10): a read for every staff role; no member data, keys as
  // yes or no only. Changes go through `settings:set features.flags` (C1, audited).
  {
    row: 103,
    method: 'GET',
    path: '/admin/features',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  // Project record Part 1 (PR1.4, ADM-PR-01, D-PR1-52): read only, every staff role, each read audited
  // with the access reason. Rows 101 and 102 sit outside the 08 §5 numbering, which predates projects.
  {
    row: 101,
    method: 'GET',
    path: '/admin/projects',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'AR',
    audit: ['project.list'],
  },
  {
    row: 102,
    method: 'GET',
    path: '/admin/projects/{id}',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'AR',
    audit: ['project.view'],
  },
  // W0.03 (Scenario 2): jobs waiting for a home project, the staff link (the one admin write to a
  // job: it only fills an empty `home_project_id`), and the spine integrity counts. Rows 112 to 114
  // sit outside the 08 §5 numbering, like 101 to 104.
  {
    row: 112,
    method: 'GET',
    path: '/admin/projects/home-links',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'AR',
    audit: ['project.home_links_view'],
  },
  {
    row: 113,
    method: 'POST',
    path: '/admin/projects/{id}/home-project',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'C1',
    audit: ['project.home_project_link'],
  },
  {
    row: 114,
    method: 'GET',
    path: '/admin/projects/integrity',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  // Scenario 2 W4.01: ADM-PR-02, overdue snags and issues on every job (read only, the support role
  // reads it as it reads ADM-PR-01). Row 115 sits outside the 08 §5 numbering, like 101 to 114.
  {
    row: 115,
    method: 'GET',
    path: '/admin/projects/overdue-issues',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'AR',
    audit: ['project.overdue_issues_view'],
  },
  // MVP-T34: the weekly funnel and KPI counts (signed in, project, plan, enquiry, estimate,
  // accepted). Counts only, no names; an Ops read like Tatva AI spend, so not audited. Row 116 sits
  // outside the 08 §5 numbering, like 101 to 115.
  {
    row: 116,
    method: 'GET',
    path: '/admin/kpi/weekly',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  // MVP-T17: the console project list, every job with filters and paging. Every staff role reads
  // it, as ADM-PR-01; it needs the access reason and is audited `project.list` like the per-enquiry
  // list. Row 117 sits outside the 08 §5 numbering, like 101 to 116.
  {
    row: 117,
    method: 'GET',
    path: '/admin/projects/browse',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'AR',
    audit: ['project.list'],
  },
  // SI-008 (D-SI-16): the Spatial Intelligence calibration record. Super admin only, because it
  // decides (with the founder's sign-off) when the index may be called a professional assessment.
  // A read is not audited; a change is C1 and audited `settings.update`. Row 104 sits outside the
  // 08 §5 numbering, like 101 to 103.
  {
    row: 104,
    method: 'GET',
    path: '/admin/spatial/calibration',
    grants: { ops: 'D', support: 'D', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  {
    row: 104,
    method: 'PUT',
    path: '/admin/spatial/calibration',
    grants: { ops: 'D', support: 'D', super_admin: 'A' },
    reason: 'C1',
    audit: ['settings.update'],
  },
  // G-24: credits. A person's balance and ledger is a read with an access reason (as the person
  // record); a grant or revoke is super admin only, C1 and audited `credits.grant` or `credits.revoke`;
  // prices are read by ops and changed by super admin only (C1, audited `credits.price_update`).
  // Rows 105 and 106 sit outside the 08 section 5 numbering, like 101 to 104.
  {
    row: 105,
    method: 'GET',
    path: '/admin/credits/{id}',
    grants: { ops: 'A', support: 'A', super_admin: 'A' },
    reason: 'AR',
    audit: ['credits.view'],
  },
  {
    row: 105,
    method: 'POST',
    path: '/admin/credits/{id}/grants',
    grants: { ops: 'D', support: 'D', super_admin: 'A' },
    reason: 'C1',
    audit: ['credits.grant', 'credits.revoke'],
  },
  {
    row: 106,
    method: 'GET',
    path: '/admin/credits/prices',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  {
    row: 106,
    method: 'PUT',
    path: '/admin/credits/prices/{capability}',
    grants: { ops: 'D', support: 'D', super_admin: 'A' },
    reason: 'C1',
    audit: ['credits.price_update'],
  },
  // G-25: console reads. AI spend and the queues are ops reads (support refused: no member work
  // there); the audit log is super admin only and its read is itself audited `audit.query`.
  {
    row: 107,
    method: 'GET',
    path: '/admin/ai/spend',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  {
    row: 108,
    method: 'GET',
    path: '/admin/ops/queues',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  {
    row: 109,
    method: 'GET',
    path: '/admin/audit',
    grants: { ops: 'D', support: 'D', super_admin: 'A' },
    reason: 'R',
    audit: ['audit.query'],
  },
  // G-26: the dead-letter list. Ops read; a retry or discard is ops or super admin, C1 reason, audited.
  {
    row: 110,
    method: 'GET',
    path: '/admin/ops/job-failures',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'none',
    audit: [],
  },
  {
    row: 110,
    method: 'POST',
    path: '/admin/ops/job-failures/{id}/retry',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'C1',
    audit: ['job_failure.retry'],
  },
  {
    row: 110,
    method: 'POST',
    path: '/admin/ops/job-failures/{id}/discard',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'C1',
    audit: ['job_failure.discard'],
  },
  // G-25 gap: the provider check (a model lookup with the stored key; no prompt). Ops and super admin.
  {
    row: 111,
    method: 'POST',
    path: '/admin/ai/providers/{name}/health',
    grants: { ops: 'A', support: 'D', super_admin: 'A' },
    reason: 'R',
    audit: ['ai.provider_health'],
  },
];

export interface AdminCliCommand {
  /** The `apps/api` package script. */
  script: string;
  roles: readonly StaffRole[];
  reason: ReasonRule;
  audit: readonly string[];
}

/**
 * The audited CLI for functions without screens (DS §20, P14-PLAN §8, built in 7.5). `data:resolve`
 * narrows Ops by resolution and its reason is C1 or C2 by resolution (08 §4.7.2); `settings:set`
 * is C2 for maintenance, limits, the verification standard and the grace period.
 */
export const ADMIN_CLI_COMMANDS: readonly AdminCliCommand[] = [
  {
    script: 'data:list',
    roles: ['ops', 'super_admin'],
    reason: 'none',
    audit: ['data_request.list'],
  },
  {
    script: 'data:resolve',
    roles: ['ops', 'super_admin'],
    reason: 'by_action',
    audit: [
      'data_request.exception_resolve',
      'data_request.cancel',
      'data_request.complete_manual',
    ],
  },
  {
    script: 'account:restore',
    roles: ['support', 'ops', 'super_admin'],
    reason: 'C1',
    audit: ['deletion.restored_by_staff'],
  },
  { script: 'audit:query', roles: ['super_admin'], reason: 'R', audit: ['audit.query'] },
  { script: 'settings:get', roles: ['ops', 'super_admin'], reason: 'none', audit: [] },
  {
    script: 'settings:set',
    roles: ['super_admin'],
    reason: 'by_action',
    audit: ['settings.update'],
  },
];

/** The staff roles that may call a route at all (A or S), for `@Access({ staffRoles })`. */
export function rolesFor(method: AdminRoute['method'], path: string): StaffRole[] {
  const route = ADMIN_OPS_ROUTES.find((r) => r.method === method && r.path === path);
  if (!route) throw new Error(`no admin route ${method} ${path}`);
  return STAFF_ROLES.filter((role) => route.grants[role] !== 'D');
}

// ---------------------------------------------------------------------------------------------
// Report decisions (08 §4.6.4; 12 §4.6, §5.4; SRS J-A08)

export type ReportTargetType =
  | 'user'
  | 'message'
  | 'portfolio_project'
  | 'portfolio_image'
  | 'board'
  | 'ai_output'
  /** TC-15 (D-EV-01): a hide removes the library file, as an AI design's (no member to tell). */
  | 'library_design'
  /** BF-140 / DS-060: a plan comment; staff decisions on it are DS-066 (not hideable here yet). */
  | 'plan_comment'
  /** Scenario 2 W4.01: a job; never hidden (D-PR-18), the other person may be warned or suspended. */
  | 'project';
export type DecisionAction = 'dismiss' | 'hide' | 'warn' | 'suspend';

/** The reason level each decision needs (08 §4.6.4). */
export const DECISION_REASON_LEVEL: Readonly<Record<DecisionAction, 'R' | 'C1' | 'C2'>> = {
  dismiss: 'R',
  hide: 'C1',
  warn: 'C1',
  suspend: 'C2',
};

/** Targets a `hide` decision applies to; a user is warned or suspended, never hidden. */
const HIDEABLE: ReadonlySet<ReportTargetType> = new Set([
  'message',
  'portfolio_project',
  'portfolio_image',
  'board',
  'ai_output',
  'library_design',
]);

/**
 * The decisions a staff member may take on one report (08 §5 row 22, MVP-D-033, MVP-D-079).
 * `autoHidden`: a dismiss would restore the target, which only Ops and Super admin may do.
 * `subjectSuspended`: suspending an already suspended person is not applicable.
 */
export function allowedDecisions(
  role: StaffRole,
  target: ReportTargetType,
  state: { autoHidden: boolean; hasSubject: boolean; subjectSuspended: boolean },
): DecisionAction[] {
  const out: DecisionAction[] = [];
  if (role !== 'support' || !state.autoHidden) out.push('dismiss');
  if (HIDEABLE.has(target)) out.push('hide');
  if (state.hasSubject) out.push('warn');
  if (role !== 'support' && state.hasSubject && !state.subjectSuspended) out.push('suspend');
  return out;
}

export type DecisionRefusal = 'STAFF_ROLE_REQUIRED' | 'ACTION_NOT_APPLICABLE' | null;

/** Why a decision is refused, or null when it may go ahead. Role refusals come first (403). */
export function decisionRefusal(
  role: StaffRole,
  target: ReportTargetType,
  action: DecisionAction,
  state: { autoHidden: boolean; hasSubject: boolean; subjectSuspended: boolean },
): DecisionRefusal {
  if (role === 'support' && action === 'suspend') return 'STAFF_ROLE_REQUIRED';
  if (role === 'support' && action === 'dismiss' && state.autoHidden) return 'STAFF_ROLE_REQUIRED';
  return allowedDecisions(role, target, state).includes(action) ? null : 'ACTION_NOT_APPLICABLE';
}

/** Who hears about a decision (11 NTF-32 to NTF-35, SRS J-A08). */
export interface DecisionNotices {
  /** Every distinct reporter of the closed reports, once. */
  reporters: 'NTF-32';
  /** The subject's notice, or null when the subject is not told. */
  subject: 'NTF-15' | 'NTF-33' | 'NTF-34' | 'NTF-35' | null;
}

export function decisionNotices(action: DecisionAction, target: ReportTargetType): DecisionNotices {
  if (action === 'dismiss') return { reporters: 'NTF-32', subject: null };
  if (action === 'warn') return { reporters: 'NTF-32', subject: 'NTF-34' };
  if (action === 'suspend') return { reporters: 'NTF-32', subject: 'NTF-35' };
  return { reporters: 'NTF-32', subject: target === 'portfolio_project' ? 'NTF-15' : 'NTF-33' };
}

/** The report status a decision leaves (08 §4.6.4): dismiss is `dismissed`, the rest `actioned`. */
export const decidedStatus = (action: DecisionAction) =>
  action === 'dismiss' ? ('dismissed' as const) : ('actioned' as const);

/** NTF-32's outcome phrase (11 NTF-32): never details (FND-SAFE-4). */
export const reportOutcomePhrase = (action: DecisionAction) =>
  action === 'dismiss' ? 'did not find a breach of our rules' : 'took action';

// ---------------------------------------------------------------------------------------------
// Suspension (08 §4.5.5, §4.5.6; 12 §4.7; MVP-D-080; P14-PLAN D-P14-21)

/**
 * What a suspension changes, in order, inside one transaction; reinstatement reverses only the
 * entries marked `reversed`. Conversations are not touched: a suspended member keeps read-only
 * messages (MVP-D-080), and the public profile follows `users.status` through the visibility
 * helpers, so neither needs a write.
 */
export const SUSPENSION_EFFECTS = [
  { effect: 'users.status = suspended, suspended_at, suspension_reason_code', reversed: true },
  { effect: 'every session revoked (devices go with them)', reversed: false },
  { effect: 'public profile and projects hidden by the visibility rule', reversed: true },
  { effect: 'moderation_actions suspend row', reversed: false },
  { effect: 'audit user.suspend with the blast radius', reversed: false },
  { effect: 'NTF-35 to the member', reversed: false },
  { effect: 'user_suspended staff event', reversed: false },
] as const;

/** Whether this staff member may reinstate (12 §2.4): never the one whose suspension stands. */
export const mayReinstate = (staffId: string, suspendedByStaffId: string | null) =>
  suspendedByStaffId === null || suspendedByStaffId !== staffId;

/** Whole days between two instants, never negative (`days_suspended`, `days_open`). */
export function wholeDays(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

/** Whole hours between two instants, never negative (`hours_since_created`). */
export function wholeHours(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 3_600_000));
}

// ---------------------------------------------------------------------------------------------
// The reports queue (08 §4.6.1; P14-PLAN D-P14-06, D-P14-11)

const SEVERITY_RANK: Readonly<Record<'high' | 'normal' | 'low', number>> = {
  high: 0,
  normal: 1,
  low: 2,
};

/** Queue order: high severity first, then oldest first, then id for a stable tie-break. */
export function compareQueueItems(
  a: { severity: 'high' | 'normal' | 'low'; createdAt: Date; id: string },
  b: { severity: 'high' | 'normal' | 'low'; createdAt: Date; id: string },
): number {
  return (
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.id.localeCompare(b.id)
  );
}

/** Past SLA: older than `slaHours` (12 §8.4, `moderation.sla_hours`, 24). */
export const isPastSla = (createdAt: Date, now: Date, slaHours: number) =>
  now.getTime() - createdAt.getTime() > slaHours * 3_600_000;

// ---------------------------------------------------------------------------------------------
// People (08 §4.5.2; ADM-04 frames)

/** "+91 XXXXX X3210" from an E.164 Indian mobile, as ADM-04 and ADM-25 draw it. */
export function maskIndianPhone(e164: string): string {
  return `+91 XXXXX X${e164.slice(-4)}`;
}

/** A name search that is all digits is a phone in the wrong field ("Name field holds a number"). */
export const looksLikePhone = (name: string) => /^[+\d\s-]{7,}$/.test(name.trim());

// ---------------------------------------------------------------------------------------------
// Member-facing reason words (11 NTF-34, NTF-35, NTF-54 "Reason: {reason_text}")

/**
 * Plain words for `moderation_reason_code`, completing "Reason: ...". Codes are never shown to a
 * member (12 §5.5). The suspension words match A-17 (`apps/mobile/src/app/suspended.tsx`,
 * D-P3-28); the rest are PROPOSED (D-P14-36). Words such as banned or violation are never used.
 */
export const MODERATION_REASON_TEXT: Readonly<Record<string, string>> = {
  spam: 'reports of spam from other members',
  abuse: 'reports of abusive behaviour from other members',
  fake: 'information that did not look genuine',
  copyright: 'a copyright complaint',
  inappropriate: 'content that does not follow our rules',
  unsafe_image: 'an image that does not follow our rules',
  fake_identity: 'concerns about the identity on the account',
  copyright_repeat: 'repeated copyright complaints',
  fraud_suspected: 'a suspected fraud',
  verification_revoked: 'the withdrawal of your verification',
  no_violation: 'a review by our team',
  other: 'a review by our team',
};

export const reasonText = (code: string) => MODERATION_REASON_TEXT[code] ?? 'a review by our team';
