import { UserRole, UserStatus } from './auth';
import { ReportReason, ReportSeverity, ReportStatus, ReportTarget } from './safety';
import { ProfessionalVerificationStatus, RevocationReasonCode } from './verification';
import { z } from './zod';

/**
 * P14 admin operations (08 §4.3, §4.5, §4.6, §4.12; batch A16; P14-PLAN §5). Staff routes use the
 * staff session cookie. Names and phone numbers never travel in a query string (10 C-5): person
 * search is a POST body. Responses carry masked phones only, except the audited reveal, which is
 * answered `Cache-Control: no-store`. No message body leaves the report case excerpt.
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const cursor = z.string().min(1).max(512);
const note = z.string().trim().min(1).max(1000);

// ---------------------------------------------------------------------------------------------
// Enums

/** `moderation_reason_code` (07 §4, 0001): the same twelve values as RevocationReasonCode. */
export const ModerationReasonCode = RevocationReasonCode;
export type ModerationReasonCode = z.infer<typeof ModerationReasonCode>;

/** The suspension subset (`users_suspended_ck`, 0001; 08 §4.5.5). A-17 words each value. */
export const SuspensionReasonCode = z.enum([
  'fake_identity',
  'abuse',
  'spam',
  'copyright_repeat',
  'fraud_suspected',
  'verification_revoked',
  'other',
]);
export type SuspensionReasonCode = z.infer<typeof SuspensionReasonCode>;

/** ADM-21 tabs (08 §4.6.1; MVP-D-064 puts held images in the same queue). */
export const ReportsFilter = z.enum([
  'all',
  'reports',
  'auto_hidden',
  'held_images',
  'high_severity',
  'past_sla',
]);
export type ReportsFilter = z.infer<typeof ReportsFilter>;

/** Report decisions (08 §4.6.4). Support may dismiss, hide or warn, never suspend (MVP-D-033). */
export const ReportDecisionAction = z.enum(['dismiss', 'hide', 'warn', 'suspend']);
export type ReportDecisionAction = z.infer<typeof ReportDecisionAction>;

// ---------------------------------------------------------------------------------------------
// Settings

/** `moderation.sla_hours` (seed 015; 12 §8.4: "Report queue oldest age: over 24 h"). */
export const ModerationSlaHoursSetting = z.number().int().min(1).max(168);

// ---------------------------------------------------------------------------------------------
// ADM-02 Today (08 §4.3.1). Counts only; no names.

const age = z.number().int().min(0).nullable();
const count = z.number().int().min(0);

export const DashboardQueue = z.enum(['verifications', 'reports', 'held_images', 'data_requests']);

export const AdminDashboard = z
  .object({
    total_waiting: count,
    oldest: z
      .object({ queue: DashboardQueue, age_s: z.number().int().min(0) })
      .strict()
      .nullable(),
    verifications: z
      .object({
        pending: count,
        needs_more: count,
        re_review: count,
        oldest_age_s: age,
        over_sla: count,
      })
      .strict()
      .nullable(),
    reports: z
      .object({
        open: count,
        in_review: count,
        high_severity: count,
        auto_hidden: count,
        oldest_age_s: age,
        over_24h: count,
      })
      .strict()
      .nullable(),
    held_images: z.object({ count, oldest_age_s: age }).strict().nullable(),
    data_requests: z
      .object({
        deletions_due_48h: count,
        deletion_exceptions: count,
        exports_requested: count,
        exports_failed: count,
      })
      .strict()
      .nullable(),
    /** MVP-D-047. Null for Support (08 §5 row 3). */
    category_density: z
      .array(
        z
          .object({
            category_id: id,
            name: z.string(),
            status: z.string(),
            verified: count,
            pending: count,
            target_count: z.number().int().min(0).nullable(),
          })
          .strict(),
      )
      .nullable(),
    maintenance_enabled: z.boolean(),
    /** Sections that failed to load: the others still answer ("One section failed" frame). */
    failed_sections: z.array(
      z.enum(['verifications', 'reports', 'held_images', 'data_requests', 'category_density']),
    ),
    generated_at: isoInstant,
  })
  .strict();
export type AdminDashboard = z.infer<typeof AdminDashboard>;

// ---------------------------------------------------------------------------------------------
// ADM-04 People (08 §4.5.1, §4.5.2)

/** The masked phone ADM-04 and ADM-25 draw: "+91 XXXXX X3210" (last 4 digits only). */
export const AdminPhoneMasked = z.string().regex(/^\+91 XXXXX X\d{4}$/);

export const AdminUsersQuery = z
  .object({
    status: UserStatus.exclude(['pending_consent']).optional(),
    role: UserRole.optional(),
    verification_status: ProfessionalVerificationStatus.optional(),
    cursor: cursor.optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();
export type AdminUsersQuery = z.infer<typeof AdminUsersQuery>;

export const AdminUserListItem = z
  .object({
    id,
    name: z.string().nullable(),
    roles: z.array(UserRole),
    status: UserStatus,
    suspended_at: isoInstant.nullable(),
    verification_status: ProfessionalVerificationStatus.nullable(),
    created_at: isoInstant,
    last_seen_at: isoInstant.nullable(),
    /** Last 4 digits, search results only (08 §4.5.2). */
    phone_masked: AdminPhoneMasked.optional(),
  })
  .strict();
export type AdminUserListItem = z.infer<typeof AdminUserListItem>;

export const AdminUserList = z
  .object({ data: z.array(AdminUserListItem), next_cursor: cursor.nullable() })
  .strict();
export type AdminUserList = z.infer<typeof AdminUserList>;

/** A 10-digit Indian mobile, optionally with +91 or a leading 0; normalised by the API. */
export const AdminPhoneInput = z
  .string()
  .trim()
  .regex(/^(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}$/, 'phone_invalid');

const searchLimit = z.number().int().min(1).max(50).optional();

/** Exactly one of phone, name, user_id (08 §4.5.2). Phone needs `X-Access-Reason`. */
export const AdminUserSearch = z.union([
  z.object({ phone: AdminPhoneInput, limit: searchLimit }).strict(),
  z.object({ name: z.string().trim().min(2).max(80), limit: searchLimit }).strict(),
  z.object({ user_id: id, limit: searchLimit }).strict(),
]);
export type AdminUserSearch = z.infer<typeof AdminUserSearch>;

export const AdminUserSearchResult = z.object({ data: z.array(AdminUserListItem) }).strict();
export type AdminUserSearchResult = z.infer<typeof AdminUserSearchResult>;

// ---------------------------------------------------------------------------------------------
// ADM-25 Person record (08 §4.5.3)

const reportTally = z
  .object({
    total: count,
    open: count,
    recent: z.array(
      z.object({ id, reason: ReportReason, status: ReportStatus, created_at: isoInstant }).strict(),
    ),
  })
  .strict();

export const AdminBlastRadius = z
  .object({
    open_conversations: count,
    published_projects: count,
    public_profile: z.boolean(),
    active_sessions: count,
  })
  .strict();
export type AdminBlastRadius = z.infer<typeof AdminBlastRadius>;

export const AdminPersonRecord = z
  .object({
    /** Which shape this is: Support gets no verification case detail (08 §5 row 15). */
    scope: z.enum(['full', 'support']),
    account: z
      .object({
        id,
        name: z.string().nullable(),
        phone_masked: AdminPhoneMasked.nullable(),
        email_masked: z.string().nullable(),
        email_verified: z.boolean(),
        status: UserStatus,
        suspended_at: isoInstant.nullable(),
        suspension_reason_code: SuspensionReasonCode.nullable(),
        /** The staff member whose suspension stands, so ADM-25 can show the info line (D-P14-30). */
        suspended_by_you: z.boolean(),
        roles: z.array(UserRole),
        active_role: UserRole.nullable(),
        created_at: isoInstant,
        last_seen_at: isoInstant.nullable(),
        deleted_at: isoInstant.nullable(),
      })
      .strict(),
    professional: z
      .object({
        id,
        slug: z.string().nullable(),
        display_name: z.string().nullable(),
        business_name: z.string().nullable(),
        primary_category: z.object({ id, name: z.string() }).strict().nullable(),
        verification_status: ProfessionalVerificationStatus,
        verified_at: isoInstant.nullable(),
        publishing_suspended_at: isoInstant.nullable(),
        copyright_strikes: count,
        latest_case: z
          .object({ id: id.optional(), kind: z.string().optional(), status: z.string() })
          .strict()
          .nullable(),
      })
      .strict()
      .nullable(),
    consents: z.array(
      z
        .object({
          notice_kind: z.string(),
          notice_version: z.string(),
          action: z.enum(['given', 'withdrawn']),
          purposes: z.array(z.string()),
          channel: z.enum(['app', 'website']),
          created_at: isoInstant,
        })
        .strict(),
    ),
    deletion: z
      .object({
        status: z.string(),
        requested_at: isoInstant,
        execute_after: isoInstant.nullable(),
      })
      .strict()
      .nullable(),
    reports_against: reportTally,
    reports_by: reportTally,
    moderation_history: z.array(
      z
        .object({
          action: z.string(),
          reason_code: ModerationReasonCode,
          target_type: z.string(),
          created_at: isoInstant,
          staff_name: z.string().nullable(),
        })
        .strict(),
    ),
    blast_radius: AdminBlastRadius,
    /**
     * ADM-25 Professional tab (P14 7.6, D-P14-59): the professional's projects with the status
     * staff act on. `moderation_hidden` marks a staff hide, which "Restore" undoes. Empty for a
     * homeowner.
     */
    projects: z.array(
      z
        .object({
          id,
          title: z.string(),
          status: z.enum(['draft', 'published', 'hidden', 'held_for_review']),
          photos: count,
          moderation_hidden: z.boolean(),
        })
        .strict(),
    ),
    /** ADM-25 Activity tab: counts only, never message content (12 §3.4). */
    activity: z.object({ conversations_open: count, conversations_closed: count }).strict(),
  })
  .strict();
export type AdminPersonRecord = z.infer<typeof AdminPersonRecord>;

export const AdminRevealRequest = z.object({ field: z.enum(['phone', 'email']) }).strict();
export type AdminRevealRequest = z.infer<typeof AdminRevealRequest>;

export const AdminRevealResult = z
  .object({ field: z.enum(['phone', 'email']), value: z.string() })
  .strict();
export type AdminRevealResult = z.infer<typeof AdminRevealResult>;

// ---------------------------------------------------------------------------------------------
// Account actions (08 §4.5.5 to §4.5.7, §4.6.8)

export const SuspendUser = z.object({ reason_code: SuspensionReasonCode, note }).strict();
export type SuspendUser = z.infer<typeof SuspendUser>;

export const SuspendResult = z
  .object({
    user_id: id,
    status: z.literal('suspended'),
    suspended_at: isoInstant,
    blast_radius: z
      .object({
        sessions_revoked: count,
        open_conversations: count,
        published_projects_hidden: count,
        public_profile_hidden: z.boolean(),
      })
      .strict(),
  })
  .strict();
export type SuspendResult = z.infer<typeof SuspendResult>;

export const ReinstateUser = z.object({ note }).strict();
export type ReinstateUser = z.infer<typeof ReinstateUser>;

export const ReinstateResult = z
  .object({ user_id: id, status: z.literal('active'), visible_again: z.boolean() })
  .strict();
export type ReinstateResult = z.infer<typeof ReinstateResult>;

export const RevokeSessionsResult = z
  .object({ user_id: id, sessions_revoked: z.number().int().min(1) })
  .strict();
export type RevokeSessionsResult = z.infer<typeof RevokeSessionsResult>;

export const PublishingAction = z
  .object({ action: z.enum(['suspend', 'reinstate']), note })
  .strict();
export type PublishingAction = z.infer<typeof PublishingAction>;

export const PublishingResult = z
  .object({
    professional_id: id,
    publishing_suspended_at: isoInstant.nullable(),
    copyright_strikes: count,
  })
  .strict();
export type PublishingResult = z.infer<typeof PublishingResult>;

// ---------------------------------------------------------------------------------------------
// ADM-21 Reports queue (08 §4.6.1)

export const AdminReportsQuery = z
  .object({
    filter: ReportsFilter.optional(),
    status: ReportStatus.optional(),
    target_type: ReportTarget.optional(),
    reason: ReportReason.optional(),
    assigned: z.enum(['me', 'unassigned']).optional(),
    cursor: cursor.optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();
export type AdminReportsQuery = z.infer<typeof AdminReportsQuery>;

const staffRef = z.object({ id, name: z.string() }).strict();

export const AdminQueueReportItem = z
  .object({
    kind: z.literal('report'),
    id,
    target_type: ReportTarget,
    target_id: id,
    reason: ReportReason,
    severity: ReportSeverity,
    status: ReportStatus,
    created_at: isoInstant,
    age_s: z.number().int().min(0),
    auto_hidden_at: isoInstant.nullable(),
    /** Distinct reporters with an open report on the same target (siblings are grouped). */
    open_reports_on_target: z.number().int().min(1),
    assigned_staff: staffRef.nullable(),
    subject: z.object({ user_id: id.nullable(), role: UserRole.nullable() }).strict(),
    past_sla: z.boolean(),
  })
  .strict();

export const AdminQueueHeldImageItem = z
  .object({
    kind: z.literal('held_image'),
    file_id: id,
    context: z.enum(['portfolio_image', 'cover']),
    portfolio_image_id: id.nullable(),
    project_id: id.nullable(),
    professional_id: id.nullable(),
    held_at: isoInstant,
    age_s: z.number().int().min(0),
    severity: ReportSeverity,
  })
  .strict();

export const AdminModerationQueueItem = z.discriminatedUnion('kind', [
  AdminQueueReportItem,
  AdminQueueHeldImageItem,
]);
export type AdminModerationQueueItem = z.infer<typeof AdminModerationQueueItem>;

export const AdminReportList = z
  .object({
    data: z.array(AdminModerationQueueItem),
    next_cursor: cursor.nullable(),
    /** Tab counts for FilterTabs. */
    counts: z.record(ReportsFilter, count),
  })
  .strict();
export type AdminReportList = z.infer<typeof AdminReportList>;

// ---------------------------------------------------------------------------------------------
// ADM-26 Report case (08 §4.6.2)

const excerptMessage = z
  .object({
    id,
    sender_role: UserRole,
    /** Message text, only inside the case excerpt (MSG-017, 12 §3.4). */
    body: z.string().nullable(),
    kind: z.string(),
    sent_at: isoInstant,
    is_reported: z.boolean(),
    hidden: z.boolean(),
  })
  .strict();

export const AdminReportTarget = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('user'),
      user_id: id,
      name: z.string().nullable(),
      roles: z.array(UserRole),
      status: UserStatus,
    })
    .strict(),
  z
    .object({
      type: z.literal('message'),
      conversation_id: id,
      message_id: id,
      excerpt: z.array(excerptMessage).max(11),
    })
    .strict(),
  z
    .object({
      type: z.literal('portfolio_project'),
      project_id: id,
      title: z.string().nullable(),
      status: z.string(),
      image_file_ids: z.array(id),
    })
    .strict(),
  z
    .object({
      type: z.literal('portfolio_image'),
      image_id: id,
      file_id: id,
      project_id: id,
      status: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal('board'),
      board_id: id,
      title: z.string().nullable(),
      item_count: count,
      /** Image file ids for the thumbnail strip (D-P14-31); each read is a reasoned file read. */
      preview_file_ids: z.array(id).max(12),
    })
    .strict(),
  z
    .object({
      type: z.literal('ai_output'),
      run_id: id,
      output_id: id,
      capability: z.string(),
      /** The MB-8 provenance block (D-MB8-15), never the prompt text. */
      provenance: z.record(z.string(), z.unknown()),
    })
    .strict(),
  /**
   * TC-15 (D-EV-01): a library design. The source and licence are named so staff can follow the
   * takedown path; `file_id` is a reasoned file read like every other preview. No member subject.
   */
  z
    .object({
      type: z.literal('library_design'),
      design_id: id,
      asset_id: id.nullable(),
      title: z.string(),
      source_name: z.string().nullable(),
      licence_id: id.nullable(),
      file_id: id.nullable(),
      status: z.string(),
    })
    .strict(),
  /**
   * BF-140 / DS-060: a comment on a shared plan. Staff see the comment (moderation) and whether it
   * is removed or held; never the plan. Decisions on it are DS-066.
   */
  z
    .object({
      type: z.literal('plan_comment'),
      comment_id: id,
      plan_id: id,
      body: z.string().nullable(),
      removed: z.boolean(),
      held: z.boolean(),
    })
    .strict(),
  /**
   * Scenario 2 W4.01: a job reported by one of its two people. Staff see its title and status and
   * open the read-only record (ADM-PR-01); they never edit or resolve its snags (D-PR-18).
   */
  z
    .object({
      type: z.literal('project'),
      project_id: id,
      title: z.string(),
      status: z.string(),
    })
    .strict(),
]);
export type AdminReportTarget = z.infer<typeof AdminReportTarget>;

export const AdminReportCase = z
  .object({
    report: z
      .object({
        id,
        reason: ReportReason,
        severity: ReportSeverity,
        status: ReportStatus,
        note: z.string().nullable(),
        created_at: isoInstant,
        auto_hidden_at: isoInstant.nullable(),
        assigned_staff: staffRef.nullable(),
        decided_at: isoInstant.nullable(),
        decided_by: staffRef.nullable(),
      })
      .strict(),
    reporter: z.object({ user_id: id, role: UserRole.nullable() }).strict(),
    /**
     * The person reported (P14 7.7, D-P14-67): ADM-26 names them and links "Open subject" to
     * their record. Inside the audited case read only; the queue list carries the id and role.
     * Null for an AI output its maker reported, or a report with no subject. `name` is null
     * once the account is erased ("Former member").
     */
    subject: z
      .object({
        user_id: id,
        name: z.string().nullable(),
        role: UserRole.nullable(),
        status: UserStatus,
      })
      .strict()
      .nullable(),
    target: AdminReportTarget,
    other_reports_on_target: z.array(
      z.object({ id, reason: ReportReason, created_at: isoInstant }).strict(),
    ),
    subject_history: z
      .object({
        prior_actions: z.array(
          z
            .object({
              action: z.string(),
              reason_code: ModerationReasonCode,
              created_at: isoInstant,
            })
            .strict(),
        ),
        copyright_strikes: count,
        account_status: UserStatus.nullable(),
      })
      .strict(),
    allowed_actions: z.array(ReportDecisionAction),
    /** The decision that stands, when the report is already decided (409 frame). */
    decision: z
      .object({
        action: z.string(),
        reason_code: ModerationReasonCode,
        decided_at: isoInstant,
        decided_by: staffRef.nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type AdminReportCase = z.infer<typeof AdminReportCase>;

/** At least one field (08 §4.6.3). Support may assign and take, never change severity. */
export const AdminReportPatch = z
  .object({
    assigned_staff_id: id.nullable().optional(),
    status: z.literal('in_review').optional(),
    severity: ReportSeverity.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'empty' });
export type AdminReportPatch = z.infer<typeof AdminReportPatch>;

export const AdminReportSummary = z
  .object({
    id,
    status: ReportStatus,
    severity: ReportSeverity,
    assigned_staff: staffRef.nullable(),
  })
  .strict();
export type AdminReportSummary = z.infer<typeof AdminReportSummary>;

export const AdminReportDecision = z
  .object({
    action: ReportDecisionAction,
    reason_code: ModerationReasonCode,
    note,
    suspension_reason_code: SuspensionReasonCode.optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.action === 'suspend' && !b.suspension_reason_code) {
      ctx.addIssue({ code: 'custom', path: ['suspension_reason_code'], message: 'required' });
    }
    if (b.action !== 'suspend' && b.suspension_reason_code) {
      ctx.addIssue({ code: 'custom', path: ['suspension_reason_code'], message: 'not_allowed' });
    }
    if (b.action === 'dismiss' && b.reason_code !== 'no_violation') {
      ctx.addIssue({ code: 'custom', path: ['reason_code'], message: 'dismiss_is_no_violation' });
    }
    if (b.action !== 'dismiss' && b.reason_code === 'no_violation') {
      ctx.addIssue({ code: 'custom', path: ['reason_code'], message: 'no_violation_dismiss_only' });
    }
  });
export type AdminReportDecision = z.infer<typeof AdminReportDecision>;

export const AdminReportDecisionResult = z
  .object({
    report: AdminReportSummary,
    moderation_action_id: id,
    closed_report_ids: z.array(id),
    publishing_suspended: z.boolean(),
    next_report_id: id.nullable(),
  })
  .strict();
export type AdminReportDecisionResult = z.infer<typeof AdminReportDecisionResult>;

// ---------------------------------------------------------------------------------------------
// Hide and restore outside a report (08 §4.6.6, §4.6.7)

export const AdminHide = z
  .object({
    target_type: z.enum(['portfolio_project', 'portfolio_image']),
    target_id: id,
    reason_code: ModerationReasonCode.exclude(['no_violation']),
    note,
  })
  .strict();
export type AdminHide = z.infer<typeof AdminHide>;

export const AdminHideResult = z
  .object({ target_type: z.string(), target_id: id, moderation_action_id: id })
  .strict();
export type AdminHideResult = z.infer<typeof AdminHideResult>;

export const AdminRestore = z
  .object({
    target_type: z.enum(['message', 'portfolio_project', 'portfolio_image']),
    target_id: id,
    report_id: id.optional(),
    reason_code: ModerationReasonCode,
    note,
  })
  .strict();
export type AdminRestore = z.infer<typeof AdminRestore>;

export const AdminRestoreResult = z
  .object({ target_type: z.string(), target_id: id, status: z.string() })
  .strict();
export type AdminRestoreResult = z.infer<typeof AdminRestoreResult>;

// ---------------------------------------------------------------------------------------------
// Errors the ADM-26 already-decided frame reads (08 §4.6.4: 409 INVALID_STATE)

export const ReportDecidedDetails = z
  .object({
    decision: z
      .object({ action: z.string(), decided_at: isoInstant, decided_by: staffRef.nullable() })
      .strict(),
  })
  .strict();
export type ReportDecidedDetails = z.infer<typeof ReportDecidedDetails>;

// ---------------------------------------------------------------------------------------------
// MVP-T34: the weekly funnel and KPI export (7 Dec plan, doc 06). Counts only; no names, no ids.

/** How many weeks back, this week included (India weeks start on Monday). */
export const AdminWeeklyKpiQuery = z
  .object({ weeks: z.coerce.number().int().min(1).max(26).optional() })
  .strict();
export type AdminWeeklyKpiQuery = z.infer<typeof AdminWeeklyKpiQuery>;

export const AdminWeeklyKpiWeek = z
  .object({
    /** Monday of the week, India time (YYYY-MM-DD). */
    week_start: z.iso.date(),
    /** Members with at least one new app sign-in this week. */
    signed_in: count,
    /** Accounts created this week. */
    new_members: count,
    /** Home projects created this week (deleted ones left out). */
    home_projects: count,
    /** Home plans created this week (deleted ones left out). */
    plans: count,
    /** Enquiries sent to professionals this week. */
    enquiries: count,
    /** Estimate versions sent to a homeowner this week. */
    estimates_sent: count,
    /** Estimate versions a homeowner accepted this week. */
    estimates_accepted: count,
  })
  .strict();
export type AdminWeeklyKpiWeek = z.infer<typeof AdminWeeklyKpiWeek>;

export const AdminWeeklyKpi = z
  .object({
    /** Oldest week first; the last row is the week in progress. */
    weeks: z.array(AdminWeeklyKpiWeek),
    timezone: z.literal('Asia/Kolkata'),
    generated_at: isoInstant,
  })
  .strict();
export type AdminWeeklyKpi = z.infer<typeof AdminWeeklyKpi>;
