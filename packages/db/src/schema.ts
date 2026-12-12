/**
 * Drizzle mirror of the SQL migrations, used only for typed queries.
 * The SQL files in ../migrations are the source of truth (07 v1.1 §6); this file never
 * generates migrations. `schema.test.ts` checks it against the migrated database so the
 * two cannot drift. Each migration adds its tables here.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  doublePrecision,
  customType,
  date,
  inet,
  integer,
  jsonb,
  numeric,
  pgEnum,
  real,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const citext = customType<{ data: string }>({ dataType: () => 'citext' });
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const userRole = pgEnum('user_role', ['homeowner', 'professional']);
export const userStatus = pgEnum('user_status', [
  'pending_consent',
  'active',
  'suspended',
  'deletion_pending',
  'deleted',
]);
export const staffRole = pgEnum('staff_role', ['ops', 'support', 'super_admin']);
export const staffStatus = pgEnum('staff_status', ['invited', 'active', 'disabled']);
export const legalNoticeKind = pgEnum('legal_notice_kind', [
  'privacy',
  'terms',
  // 0020 (MB-8): the AI processing notice, its own version line (D-MB8-04).
  'ai_processing',
]);
export const moderationReasonCode = pgEnum('moderation_reason_code', [
  'spam',
  'abuse',
  'fake',
  'copyright',
  'inappropriate',
  'unsafe_image',
  'no_violation',
  'fake_identity',
  'copyright_repeat',
  'fraud_suspected',
  'verification_revoked',
  'other',
]);
export const actorType = pgEnum('actor_type', ['user', 'staff', 'system']);
export const analyticsSource = pgEnum('analytics_source', ['server', 'client']);
export const analyticsActor = pgEnum('analytics_actor', ['user', 'guest', 'staff', 'system']);
export const otpPurpose = pgEnum('otp_purpose', ['sign_in', 'step_up']);
export const clientPlatform = pgEnum('client_platform', ['web', 'android', 'ios']);
export const deliveryStatus = pgEnum('delivery_status', ['queued', 'sent', 'failed', 'suppressed']);
export const consentAction = pgEnum('consent_action', ['given', 'withdrawn']);
export const consentChannel = pgEnum('consent_channel', ['app', 'website']);
export const analyticsForwardState = pgEnum('analytics_forward_state', [
  'pending',
  'sent',
  'never',
  'held',
]);

export const dataRequestKind = pgEnum('data_request_kind', ['deletion', 'export']);
export const dataRequestStatus = pgEnum('data_request_status', [
  'pending',
  'requested',
  'processing',
  'ready',
  'completed',
  'cancelled',
  'expired',
  'failed',
  'exception',
]);
export const dataRequestResolution = pgEnum('data_request_resolution', [
  'resume',
  'legal_hold',
  'cancelled',
  'completed_manually',
  'regenerated',
]);

export const notificationChannel = pgEnum('notification_channel', [
  'push',
  'sms',
  'email',
  'in_app',
]);
export const notificationGroup = pgEnum('notification_group', [
  'security',
  'account',
  'messages',
  'consultations',
  'verification',
  'safety',
  'updates',
  'ops',
]);
export const notificationPriority = pgEnum('notification_priority', [
  'critical',
  'high',
  'normal',
  'low',
]);

export const categoryStatus = pgEnum('category_status', ['draft', 'active', 'inactive']);
export const registrationBody = pgEnum('registration_body', ['coa']);
export const homeType = pgEnum('home_type', [
  'apartment',
  'independent_house',
  'villa',
  'plot',
  'office',
]);
export const homeStage = pgEnum('home_stage', [
  'planning',
  'under_construction',
  'furnishing',
  'renovating',
  'living',
]);
export const verificationStatus = pgEnum('verification_status', [
  'not_started',
  'pending',
  'needs_more',
  'verified',
  'rejected',
  'suspended',
]);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  phone: text('phone'),
  name: text('name'),
  email: citext('email'),
  emailVerifiedAt: tstz('email_verified_at'),
  emailVerificationTokenHash: text('email_verification_token_hash'),
  emailVerificationExpiresAt: tstz('email_verification_expires_at'),
  citySlug: text('city_slug').notNull().default('gurugram'),
  activeRole: userRole('active_role'),
  status: userStatus('status').notNull().default('pending_consent'),
  suspendedAt: tstz('suspended_at'),
  suspensionReasonCode: moderationReasonCode('suspension_reason_code'),
  locale: text('locale').notNull().default('en-IN'),
  pushQuietHours: boolean('push_quiet_hours').notNull().default(true),
  homeownerOnboardedAt: tstz('homeowner_onboarded_at'),
  contactWarningSeenAt: tstz('contact_warning_seen_at'),
  lastSeenAt: tstz('last_seen_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: userRole('role').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] })],
);

export const staff = pgTable('staff', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: citext('email').notNull(),
  name: text('name').notNull(),
  role: staffRole('role').notNull(),
  status: staffStatus('status').notNull().default('invited'),
  passwordHash: text('password_hash'),
  totpSecretEncrypted: bytea('totp_secret_encrypted'),
  totpKeyVersion: smallint('totp_key_version'),
  totpEnrolledAt: tstz('totp_enrolled_at'),
  totpLastStep: bigint('totp_last_step', { mode: 'number' }),
  inviteTokenHash: text('invite_token_hash'),
  inviteExpiresAt: tstz('invite_expires_at'),
  invitedByStaffId: uuid('invited_by_staff_id'),
  failedLogins: smallint('failed_logins').notNull().default(0),
  lockedUntil: tstz('locked_until'),
  lastLoginAt: tstz('last_login_at'),
  disabledAt: tstz('disabled_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const staffSessions = pgTable('staff_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  staffId: uuid('staff_id')
    .notNull()
    .references(() => staff.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash'),
  mfaVerifiedAt: tstz('mfa_verified_at'),
  mfaAttempts: smallint('mfa_attempts').notNull().default(0),
  ip: inet('ip'),
  userAgent: text('user_agent'),
  expiresAt: tstz('expires_at').notNull(),
  lastSeenAt: tstz('last_seen_at'),
  revokedAt: tstz('revoked_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const legalNotices = pgTable('legal_notices', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: legalNoticeKind('kind').notNull(),
  version: text('version').notNull(),
  language: text('language').notNull().default('en'),
  bodyUrl: text('body_url').notNull(),
  summary: jsonb('summary').notNull(),
  purposes: text('purposes')
    .array()
    .notNull()
    .default(sql`'{}'`),
  materialChange: boolean('material_change').notNull().default(false),
  isPlaceholder: boolean('is_placeholder').notNull().default(true),
  effectiveAt: tstz('effective_at').notNull(),
  createdByStaffId: uuid('created_by_staff_id').references(() => staff.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const auditLog = pgTable('audit_log', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  actorType: actorType('actor_type').notNull(),
  actorId: uuid('actor_id'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: uuid('entity_id'),
  before: jsonb('before'),
  after: jsonb('after'),
  reason: text('reason'),
  requestId: text('request_id'),
  ip: inet('ip'),
  userAgent: text('user_agent'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  description: text('description'),
  updatedByStaffId: uuid('updated_by_staff_id').references(() => staff.id),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const analyticsEvents = pgTable('analytics_events', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  eventId: uuid('event_id').notNull(),
  name: text('name').notNull(),
  schemaVersion: smallint('schema_version').notNull(),
  source: analyticsSource('source').notNull(),
  actorType: analyticsActor('actor_type').notNull(),
  userId: uuid('user_id'),
  anonymousId: uuid('anonymous_id'),
  staffId: uuid('staff_id'),
  role: userRole('role'),
  entityId: uuid('entity_id'),
  props: jsonb('props')
    .notNull()
    .default(sql`'{}'::jsonb`),
  occurredAt: tstz('occurred_at').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  forwardState: analyticsForwardState('forward_state').notNull().default('pending'),
  forwardedAt: tstz('forwarded_at'),
});

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    key: uuid('key').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: smallint('response_status'),
    resourceType: text('resource_type'),
    resourceId: uuid('resource_id'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    expiresAt: tstz('expires_at')
      .notNull()
      .default(sql`now() + interval '24 hours'`),
  },
  (t) => [primaryKey({ columns: [t.userId, t.scope, t.key] })],
);

export const otpChallenges = pgTable('otp_challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  phoneHash: text('phone_hash').notNull(),
  purpose: otpPurpose('purpose').notNull().default('sign_in'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  stepUpAction: text('step_up_action'),
  codeHash: text('code_hash').notNull(),
  attempts: smallint('attempts').notNull().default(0),
  ip: inet('ip'),
  smsStatus: deliveryStatus('sms_status').notNull().default('queued'),
  providerRef: text('provider_ref'),
  expiresAt: tstz('expires_at').notNull(),
  consumedAt: tstz('consumed_at'),
  lockedUntil: tstz('locked_until'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  platform: clientPlatform('platform').notNull().default('web'),
  appVersion: text('app_version'),
  userAgent: text('user_agent'),
  ip: inet('ip'),
  expiresAt: tstz('expires_at').notNull(),
  lastSeenAt: tstz('last_seen_at'),
  revokedAt: tstz('revoked_at'),
  revokedReason: text('revoked_reason'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const consents = pgTable('consents', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  noticeId: uuid('notice_id')
    .notNull()
    .references(() => legalNotices.id),
  purposes: text('purposes').array().notNull(),
  action: consentAction('action').notNull(),
  channel: consentChannel('channel').notNull().default('app'),
  ip: inet('ip'),
  userAgent: text('user_agent'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const dataRequests = pgTable('data_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  kind: dataRequestKind('kind').notNull(),
  status: dataRequestStatus('status').notNull(),
  requestedAt: tstz('requested_at').notNull().defaultNow(),
  executeAfter: tstz('execute_after'),
  startedAt: tstz('started_at'),
  completedAt: tstz('completed_at'),
  cancelledAt: tstz('cancelled_at'),
  exportFileId: uuid('export_file_id'),
  readyAt: tstz('ready_at'),
  expiresAt: tstz('expires_at'),
  failureCode: text('failure_code'),
  exceptionNote: text('exception_note'),
  resolution: dataRequestResolution('resolution'),
  resolutionNote: text('resolution_note'),
  resolvedAt: tstz('resolved_at'),
  resolvedByStaffId: uuid('resolved_by_staff_id').references(() => staff.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'cascade' }),
  actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  eventCode: text('event_code').notNull(),
  eventGroup: notificationGroup('event_group').notNull(),
  priority: notificationPriority('priority').notNull().default('normal'),
  title: text('title').notNull(),
  body: text('body'),
  deepLink: text('deep_link'),
  entityType: text('entity_type'),
  entityId: uuid('entity_id'),
  dedupeKey: text('dedupe_key'),
  readAt: tstz('read_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const notificationDeliveries = pgTable('notification_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  notificationId: uuid('notification_id')
    .notNull()
    .references(() => notifications.id, { onDelete: 'cascade' }),
  channel: notificationChannel('channel').notNull(),
  templateVersion: integer('template_version'),
  status: deliveryStatus('status').notNull().default('queued'),
  attempts: smallint('attempts').notNull().default(0),
  nextAttemptAt: tstz('next_attempt_at'),
  providerRef: text('provider_ref'),
  reasonCode: text('reason_code'),
  sentAt: tstz('sent_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  /** The device a push row goes to (migration 0012, P11). */
  deviceId: uuid('device_id').references((): AnyPgColumn => devices.id, { onDelete: 'cascade' }),
  /** The Expo push ticket id, read back by the receipts job (P11.2-5). */
  providerTicket: text('provider_ticket'),
  pushTitle: text('push_title'),
  pushBody: text('push_body'),
  /** When a provider reported the email or SMS delivered (migration 0124, W4.05 and W4.06). */
  deliveredAt: tstz('delivered_at'),
  /** The provider's last status word for the row; never a body or an address (0124). */
  providerStatus: text('provider_status'),
});

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    eventGroup: notificationGroup('event_group').notNull(),
    channel: notificationChannel('channel').notNull(),
    enabled: boolean('enabled').notNull(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.eventGroup, t.channel] })],
);

export const localities = pgTable('localities', {
  id: uuid('id').primaryKey().defaultRandom(),
  citySlug: text('city_slug').notNull().default('gurugram'),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  zone: text('zone'),
  pincode: text('pincode'),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const categories = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  sortOrder: integer('sort_order').notNull().default(0),
  status: categoryStatus('status').notNull().default('draft'),
  requiresRegistration: registrationBody('requires_registration'),
  targetCount: integer('target_count'),
  version: integer('version').notNull().default(1),
  publishedAt: tstz('published_at'),
  replacementCategoryId: uuid('replacement_category_id'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const services = pgTable('services', {
  id: uuid('id').primaryKey().defaultRandom(),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => categories.id),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const roomType = pgEnum('room_type', [
  'living',
  'bedroom',
  'master_bedroom',
  'kids_bedroom',
  'kitchen',
  'dining',
  'bathroom',
  'balcony',
  'study',
  'pooja',
  'foyer',
  'utility',
  'other',
]);

export const homeownerProfiles = pgTable('homeowner_profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  localityId: uuid('locality_id').references(() => localities.id),
  interestCategoryIds: uuid('interest_category_ids')
    .array()
    .notNull()
    .default(sql`'{}'`),
  stage: homeStage('stage'),
  homeType: homeType('home_type'),
  budgetBand: text('budget_band'),
  /** MB-7 (0019): up to 3 active styles; checked in the API (an array carries no foreign key). */
  preferredStyleIds: uuid('preferred_style_ids')
    .array()
    .notNull()
    .default(sql`'{}'`),
  /** MB-7 (0019): up to 3 rooms. */
  preferredRoomTypes: roomType('preferred_room_types')
    .array()
    .notNull()
    .default(sql`'{}'`),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const professionals = pgTable('professionals', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  slug: text('slug').notNull(),
  previousSlugs: text('previous_slugs')
    .array()
    .notNull()
    .default(sql`'{}'`),
  displayName: text('display_name').notNull(),
  businessName: text('business_name'),
  headline: text('headline'),
  bio: text('bio'),
  primaryCategoryId: uuid('primary_category_id')
    .notNull()
    .references(() => categories.id),
  yearsExperience: smallint('years_experience'),
  teamSize: smallint('team_size'),
  gstin: text('gstin'),
  coaRegistrationNo: text('coa_registration_no'),
  coaCheckedAt: tstz('coa_checked_at'),
  coaCheckedByStaffId: uuid('coa_checked_by_staff_id').references(() => staff.id),
  coverFileId: uuid('cover_file_id'),
  verificationStatus: verificationStatus('verification_status').notNull().default('not_started'),
  verifiedAt: tstz('verified_at'),
  onboardingStep: text('onboarding_step'),
  onboardingCompletedAt: tstz('onboarding_completed_at'),
  profileMissingItems: text('profile_missing_items')
    .array()
    .notNull()
    .default(sql`'{}'`),
  lastPortfolioPublishedAt: tstz('last_portfolio_published_at'),
  publishingSuspendedAt: tstz('publishing_suspended_at'),
  /** Revocation by CLI (D-P7-13): set together, only while `verification_status = 'suspended'`. */
  verificationSuspendedAt: tstz('verification_suspended_at'),
  verificationSuspensionReasonCode: moderationReasonCode('verification_suspension_reason_code'),
  verificationSuspendedByStaffId: uuid('verification_suspended_by_staff_id').references(
    () => staff.id,
  ),
  firstReplyMedianS: integer('first_reply_median_s'),
  firstReplySampleSize: integer('first_reply_sample_size').notNull().default(0),
  /** 0021 (first-open, D-FO-01): a labelled staging sample, written only by `sample-content`. */
  isSample: boolean('is_sample').notNull().default(false),
  searchText: text('search_text').generatedAlwaysAs(
    sql`lower(display_name || ' ' || coalesce(business_name, ''))`,
  ),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

export const professionalCategories = pgTable(
  'professional_categories',
  {
    professionalId: uuid('professional_id')
      .notNull()
      .references(() => professionals.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.professionalId, t.categoryId] })],
);

export const professionalServices = pgTable(
  'professional_services',
  {
    professionalId: uuid('professional_id')
      .notNull()
      .references(() => professionals.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.professionalId, t.serviceId] })],
);

export const professionalLocalities = pgTable(
  'professional_localities',
  {
    professionalId: uuid('professional_id')
      .notNull()
      .references(() => professionals.id, { onDelete: 'cascade' }),
    localityId: uuid('locality_id')
      .notNull()
      .references(() => localities.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.professionalId, t.localityId] })],
);

export const filePurpose = pgEnum('file_purpose', [
  'cover',
  'portfolio',
  'verification',
  'message',
  'data_export',
  // 0013 (MB-2): own photos on boards, AI input photos, AI outputs.
  'board_photo',
  'ai_input',
  'ai_output',
  // 0024 (A4): board PDF exports, deleted after delivery (D-A4-13).
  'board_export',
  // 0030 (TC-3): content library images, server-only, owned by the library holder (D-TC-37, D-TC-52).
  'library_asset',
  // 0043 (DS-063): plan drawing sheets made by J-39, server-only, deleted after delivery (D-DS-252).
  'plan_export',
  // 0058 (BF-141 / DS-055): wall photos from a site visit, private to the owner and the visitor.
  'site_photo',
  // 0063 (EC-011a): PNGs of a redesign with the "Made with AI" mark, made by J-41, deleted after delivery.
  'redesign_export',
  // 0066 (ARD 03A): untagged private masters (never served), region masks and reference pictures.
  'ai_master',
  'ai_mask',
  'ai_reference',
  // 0069 (SI-003): a member's uploaded plan image (PDF page 1 rasterised in the browser), private.
  'plan_input',
  // 0076 (G-13): Creative Canvas pictures.
  'canvas_asset',
  // 0079 (G-15): canvas exports (PNG, JPG, PDF), server-only.
  'canvas_export',
  // 0094 (Scenario 2 W0.06): a design asset file (3D model, texture, plan reference), server-only.
  'design_asset',
  // 0099 (Scenario 2 W1.09): an issued or stamped drawing PDF, private.
  'drawing_issue',
  // 0111 (Scenario 2 W3.02): a photo of a physical sample, private, never sent to Tatva AI.
  'spec_sample',
  // 0115 (Scenario 2 W4.04): a site photo of a job, private to the job's two people.
  'project_evidence',
  // 0120 (Scenario 2 W4.02): the handover pack PDF of a job, private to the job's two people.
  'project_export',
  // 0128 (AHS-P02.4): the 3D preview of one furniture piece, private, keyed by spec hash.
  'geometry_preview',
]);
export const fileVisibility = pgEnum('file_visibility', ['public', 'private']);
export const scanStatus = pgEnum('scan_status', ['pending', 'clean', 'blocked']);
export const moderationStatus = pgEnum('moderation_status', [
  'pending',
  'approved',
  'flagged',
  'removed',
  'not_applicable',
]);

/** Keys of the stored derivatives (07 §3.6.1 `variants`). */
export interface FileVariants {
  original?: string;
  display?: string;
  thumb?: string;
  /** Private crop derivatives of a portfolio image (D-P6-20), and the crop version they show. */
  crop_display?: string;
  crop_thumb?: string;
  crop_version?: string;
  /** WebP tile rungs (MB-2, 21/04 section 3.3): 400 and 800 px on the long edge. */
  w400?: string;
  w800?: string;
}

/** Pixel and byte size of each stored derivative (D-P8-23), keyed as `FileVariants`. */
export interface DerivativeSize {
  w: number;
  h: number;
  bytes: number;
}
export type FileVariantsMeta = Partial<
  Record<
    'original' | 'display' | 'thumb' | 'crop_display' | 'crop_thumb' | 'w400' | 'w800',
    DerivativeSize
  >
>;

/** `files.rights` (MB-2, 21/07 section 9): required for licensed and Tatva-owned files. */
export interface FileRights {
  licence_id: string;
  source_url?: string;
  source_id?: string;
  author?: string;
  author_url?: string;
  attribution_text?: string;
  pulled_at?: string;
  expires_at?: string;
  review_due_at?: string;
  model_release?: boolean;
  restrictions?: string;
}

/** One `file_features.dominant_colours` entry (MB-2): lower-case hex, weight 0 to 1. */
export interface DominantColour {
  hex: string;
  weight: number;
  role: string;
}

export const files = pgTable('files', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id),
  purpose: filePurpose('purpose').notNull(),
  visibility: fileVisibility('visibility').notNull().default('private'),
  storageKey: text('storage_key').notNull().unique(),
  mime: text('mime').notNull(),
  sniffedMime: text('sniffed_mime'),
  sizeBytes: integer('size_bytes').notNull(),
  width: integer('width'),
  height: integer('height'),
  sha256: text('sha256'),
  variants: jsonb('variants').$type<FileVariants>().notNull().default({}),
  variantsMeta: jsonb('variants_meta').$type<FileVariantsMeta>().notNull().default({}),
  scanStatus: scanStatus('scan_status').notNull().default('pending'),
  moderationStatus: moderationStatus('moderation_status').notNull().default('pending'),
  exifStripped: boolean('exif_stripped').notNull().default(false),
  uploadCompletedAt: tstz('upload_completed_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
  // 0013 (MB-2): provenance and image features.
  sourceFileId: uuid('source_file_id').references((): AnyPgColumn => files.id, {
    onDelete: 'set null',
  }),
  derivation: text('derivation'),
  sourceKind: text('source_kind').notNull().default('user_upload'),
  rights: jsonb('rights').$type<FileRights>(),
  placeholderHash: text('placeholder_hash'),
  phash: bigint('phash', { mode: 'bigint' }),
});

export const portfolioStatus = pgEnum('portfolio_status', [
  'draft',
  'published',
  'hidden',
  'held_for_review',
]);
export const imagePairRole = pgEnum('image_pair_role', ['before', 'after']);

/** Normalised crop rectangle, 0 to 1 of the original (P6-PLAN §5 `ImageCrop`). */
export interface PortfolioCrop {
  x: number;
  y: number;
  w: number;
  h: number;
  aspect: '4:3' | '1:1';
}

/** EC-007 (0044): inspiration tags. Words only; NULL means not tagged (never guessed). */
export const inspirationHomeType = pgEnum('inspiration_home_type', [
  '1bhk',
  '2bhk',
  '3bhk',
  '4bhk_plus',
  'independent_house',
  'villa',
]);
export const inspirationBudgetBand = pgEnum('inspiration_budget_band', [
  'essential',
  'comfort',
  'premium',
  'luxury',
]);
export const inspirationRoomSize = pgEnum('inspiration_room_size', [
  'compact',
  'medium',
  'spacious',
]);

export const portfolioProjects = pgTable('portfolio_projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  professionalId: uuid('professional_id')
    .notNull()
    .references(() => professionals.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => categories.id),
  serviceIds: uuid('service_ids')
    .array()
    .notNull()
    .default(sql`'{}'`),
  roomType: roomType('room_type'),
  localityId: uuid('locality_id').references(() => localities.id),
  year: smallint('year'),
  description: text('description'),
  /** Foreign key to portfolio_images (ON DELETE SET NULL), added after both tables in 0007. */
  coverImageId: uuid('cover_image_id'),
  aiEdited: boolean('ai_edited').notNull().default(false),
  rightsConfirmedAt: tstz('rights_confirmed_at'),
  status: portfolioStatus('status').notNull().default('draft'),
  moderationHiddenAt: tstz('moderation_hidden_at'),
  sortOrder: integer('sort_order').notNull().default(0),
  /** Set once at first publication and never moved (G-21; the API also returns it as `first_published_at`). */
  publishedAt: tstz('published_at'),
  /** MB-4: the professional's "Show in Ideas" switch (on by default, opt out). */
  showInIdeas: boolean('show_in_ideas').notNull().default(true),
  /** EC-007 (0044): optional inspiration tags; NULL means not tagged. */
  homeTypeBand: inspirationHomeType('home_type_band'),
  budgetBand: inspirationBudgetBand('budget_band'),
  roomSizeBand: inspirationRoomSize('room_size_band'),
  /** MB-4: maintained by the portfolio service on save (PII stripped); trigram-indexed for MB-5 search. */
  searchText: text('search_text').notNull().default(''),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

export const portfolioImages = pgTable('portfolio_images', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => portfolioProjects.id, { onDelete: 'cascade' }),
  fileId: uuid('file_id')
    .notNull()
    .references(() => files.id),
  caption: text('caption'),
  pairRole: imagePairRole('pair_role'),
  pairKey: uuid('pair_key'),
  crop: jsonb('crop').$type<PortfolioCrop>(),
  sortOrder: integer('sort_order').notNull().default(0),
  moderationHiddenAt: tstz('moderation_hidden_at'),
  /** MB-4: the photo's own room, falling back to the project's room in the `ideas` view. */
  roomType: roomType('room_type'),
  /** MB-4: staff exclusion from Ideas (MB-6 adds the endpoint); the view excludes the photo while set. */
  ideasExcludedAt: tstz('ideas_excluded_at'),
  ideasExcludedBy: uuid('ideas_excluded_by').references(() => staff.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const verificationCaseKind = pgEnum('verification_case_kind', ['initial', 're_review']);
export const verificationCaseStatus = pgEnum('verification_case_status', [
  'pending',
  'needs_more',
  'verified',
  'rejected',
  'withdrawn',
]);
export const verificationDocStatus = pgEnum('verification_doc_status', [
  'pending',
  'accepted',
  'needs_more',
  'rejected',
]);
export const verificationReasonCode = pgEnum('verification_reason_code', [
  'document_unreadable',
  'document_expired',
  'document_mismatch',
  'document_missing',
  'document_type_not_accepted',
  'registration_not_found',
  'reference_unreachable',
  'reference_negative',
  'duplicate_account',
  'other',
]);
export const verificationEventKind = pgEnum('verification_event_kind', [
  'submitted',
  'resubmitted',
  'needs_more',
  'verified',
  'rejected',
  'withdrawn',
  'suspended',
  'reinstated',
  'change_submitted',
  'change_verified',
  'change_not_approved',
]);
export const coaCheckResult = pgEnum('coa_check_result', ['match', 'not_found', 'name_mismatch']);

/**
 * One reference in `verification_cases.references_data` (D-P7-10). Sealed values are base64 text
 * (AES-256-GCM, opened by the key named by `enc_key_version`). An erased item keeps its outcome
 * and relation only; the `verification_refs_valid` CHECK enforces both shapes.
 */
export interface VerificationReferenceItem {
  name_enc: string | null;
  phone_enc: string | null;
  phone_last4: string | null;
  enc_key_version: number | null;
  relation: string;
  outcome: 'pending' | 'confirmed' | 'not_confirmed' | 'unreachable';
  outcome_note: string | null;
  needs_replacement: boolean;
  contacted_at: string | null;
  contacted_by_staff_id: string | null;
  erased_at: string | null;
}

export const verificationCases = pgTable('verification_cases', {
  id: uuid('id').primaryKey().defaultRandom(),
  professionalId: uuid('professional_id')
    .notNull()
    .references(() => professionals.id),
  kind: verificationCaseKind('kind').notNull().default('initial'),
  status: verificationCaseStatus('status').notNull().default('pending'),
  requirementsVersion: text('requirements_version').notNull(),
  referencesData: jsonb('references_data')
    .$type<VerificationReferenceItem[]>()
    .notNull()
    .default(sql`'[]'`),
  /** Re-review only (D-P7-17): `{ field: { from, to } }`; the public value stays until ops verify. */
  proposedChanges: jsonb('proposed_changes').$type<Record<string, unknown>>(),
  submittedAt: tstz('submitted_at').notNull().defaultNow(),
  slaDueAt: tstz('sla_due_at').notNull(),
  slaAlertedAt: tstz('sla_alerted_at'),
  decidedAt: tstz('decided_at'),
  decidedByStaffId: uuid('decided_by_staff_id').references(() => staff.id),
  decisionReasonCode: verificationReasonCode('decision_reason_code'),
  decisionNote: text('decision_note'),
  coaResult: coaCheckResult('coa_result'),
  coaCheckedOn: date('coa_checked_on', { mode: 'string' }),
  coaCheckedByStaffId: uuid('coa_checked_by_staff_id').references(() => staff.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const verificationDocuments = pgTable('verification_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  caseId: uuid('case_id')
    .notNull()
    .references(() => verificationCases.id, { onDelete: 'cascade' }),
  slot: text('slot').notNull(),
  docType: text('doc_type').notNull(),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  /** Optional second photo of the same document (D-P7-06). */
  backFileId: uuid('back_file_id').references(() => files.id, { onDelete: 'set null' }),
  /** Business proof numbers only (D-P7-03): sealed, blind index, last 4, key version together. */
  idNumberEnc: bytea('id_number_enc'),
  idNumberHmac: bytea('id_number_hmac'),
  idNumberLast4: text('id_number_last4'),
  encKeyVersion: smallint('enc_key_version'),
  status: verificationDocStatus('status').notNull().default('pending'),
  reasonCode: verificationReasonCode('reason_code'),
  note: text('note'),
  replacedAt: tstz('replaced_at'),
  decidedAt: tstz('decided_at'),
  decidedByStaffId: uuid('decided_by_staff_id').references(() => staff.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Append-only history (D-P7-32); only the worker deletes, on account erasure. */
export const verificationEvents = pgTable('verification_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  professionalId: uuid('professional_id')
    .notNull()
    .references(() => professionals.id),
  caseId: uuid('case_id').references(() => verificationCases.id, { onDelete: 'set null' }),
  kind: verificationEventKind('kind').notNull(),
  staffId: uuid('staff_id').references(() => staff.id),
  reasonCode: text('reason_code'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const leadKind = pgEnum('lead_kind', [
  'pro_interest',
  'homeowner_interest',
  'category_waitlist',
  'contact',
]);
export const leadStatus = pgEnum('lead_status', ['new', 'contacted', 'converted', 'closed']);

/** Website form submissions (07 §3.14.4, migration 0009, P8). */
export const leads = pgTable('leads', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: leadKind('kind').notNull(),
  name: text('name'),
  phone: text('phone'),
  email: citext('email'),
  categoryId: uuid('category_id').references(() => categories.id),
  localityId: uuid('locality_id').references(() => localities.id),
  message: text('message'),
  source: text('source'),
  utm: jsonb('utm').$type<Record<string, string>>(),
  consentNoticeId: uuid('consent_notice_id')
    .notNull()
    .references(() => legalNotices.id),
  status: leadStatus('status').notNull().default('new'),
  handledByStaffId: uuid('handled_by_staff_id').references(() => staff.id),
  convertedUserId: uuid('converted_user_id').references(() => users.id),
  erasedAt: tstz('erased_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const conversationOrigin = pgEnum('conversation_origin', ['enquiry', 'consultation']);
export const conversationStatus = pgEnum('conversation_status', [
  'new',
  'active',
  'declined',
  'closed',
]);
export const messageKind = pgEnum('message_kind', ['text', 'system', 'call_link', 'board']);
export const enquiryDeclineReason = pgEnum('enquiry_decline_reason', [
  'not_my_service',
  'outside_service_area',
  'fully_booked',
  'project_size_mismatch',
  'other',
]);

/** One conversation per homeowner and professional pair (07 §3.9.1, migration 0010, P9). */
export const conversations = pgTable('conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  homeownerUserId: uuid('homeowner_user_id')
    .notNull()
    .references(() => users.id),
  professionalId: uuid('professional_id')
    .notNull()
    .references(() => professionals.id),
  origin: conversationOrigin('origin').notNull().default('enquiry'),
  status: conversationStatus('status').notNull().default('new'),
  categoryId: uuid('category_id').references(() => categories.id),
  localityId: uuid('locality_id').references(() => localities.id),
  declinedAt: tstz('declined_at'),
  declinedReasonCode: enquiryDeclineReason('declined_reason_code'),
  declinedNote: text('declined_note'),
  reopenedAt: tstz('reopened_at'),
  firstReplyAt: tstz('first_reply_at'),
  lastMessageAt: tstz('last_message_at'),
  homeownerLastReadMessageId: uuid('homeowner_last_read_message_id'),
  professionalLastReadMessageId: uuid('professional_last_read_message_id'),
  closedAt: tstz('closed_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Messages: text, system lines and call links (07 §3.9.2, migration 0010; call_link is P12). */
export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id')
    .notNull()
    .references(() => conversations.id),
  senderUserId: uuid('sender_user_id').references(() => users.id),
  kind: messageKind('kind').notNull().default('text'),
  body: text('body'),
  clientMsgId: uuid('client_msg_id'),
  systemEvent: jsonb('system_event').$type<{ type: string; reason_code?: string }>(),
  moderationHiddenAt: tstz('moderation_hidden_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  /** 0015 (MB-3): the snapshot card of a `board` message; null on every other kind (0016). */
  card: jsonb('card').$type<BoardCardSnapshot>(),
});

export const reportTarget = pgEnum('report_target', [
  'user',
  'message',
  'portfolio_project',
  'portfolio_image',
  // 0018 (MB-6): a board shared into a conversation the reporter belongs to.
  'board',
  // 0020 (MB-8): an AI output the reporter owns or received in a conversation.
  'ai_output',
  // 0038 (TC-15, D-EV-01): a library design; it has no member author.
  'library_design',
  // 0054 (BF-140 / DS-060): a comment on a plan the reporter can read.
  'plan_comment',
  // 0118 (Scenario 2 W4.01): a job the reporter is one of the two people of.
  'project',
]);
export const reportReason = pgEnum('report_reason', [
  'spam',
  'abuse',
  'fake',
  'copyright',
  'inappropriate',
  'other',
]);
export const reportStatus = pgEnum('report_status', ['open', 'in_review', 'actioned', 'dismissed']);
export const reportSeverity = pgEnum('report_severity', ['low', 'normal', 'high']);
export const moderationSource = pgEnum('moderation_source', ['staff', 'automated']);
export const moderationTarget = pgEnum('moderation_target', [
  'user',
  'professional',
  'message',
  'portfolio_project',
  'portfolio_image',
  'file',
  'board',
  'ai_output',
  // 0038 (TC-15, D-EV-01).
  'library_design',
  // 0054 (BF-140 / DS-060).
  'plan_comment',
  // 0118 (Scenario 2 W4.01).
  'project',
]);
export const moderationActionType = pgEnum('moderation_action_type', [
  'hold',
  'hide',
  'restore',
  'dismiss',
  'warn',
  'suspend',
  'reinstate',
  'suspend_publishing',
  'reinstate_publishing',
  // 0018 (MB-6): Ideas exclusion for the P14 staff queue.
  'ideas_exclude',
  'ideas_include',
]);

/** A member's block of another member, both ways in effect (07 §3.12.1, migration 0011, P10). */
export const blocks = pgTable(
  'blocks',
  {
    blockerUserId: uuid('blocker_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blockedUserId: uuid('blocked_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.blockerUserId, t.blockedUserId] })],
);

/** A member's report of a person, message, project or photo (07 §3.12.2, migration 0011, P10). */
export const reports = pgTable('reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  reporterUserId: uuid('reporter_user_id')
    .notNull()
    .references(() => users.id),
  subjectUserId: uuid('subject_user_id').references(() => users.id),
  targetType: reportTarget('target_type').notNull(),
  targetId: uuid('target_id').notNull(),
  reason: reportReason('reason').notNull(),
  severity: reportSeverity('severity').notNull().default('normal'),
  note: text('note'),
  status: reportStatus('status').notNull().default('open'),
  autoHiddenAt: tstz('auto_hidden_at'),
  assignedStaffId: uuid('assigned_staff_id').references(() => staff.id),
  decidedByStaffId: uuid('decided_by_staff_id').references(() => staff.id),
  decidedAt: tstz('decided_at'),
  reporterNotifiedAt: tstz('reporter_notified_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Automated holds now, staff decisions from P14 (07 §3.12.3, migration 0011). */
export const moderationActions = pgTable('moderation_actions', {
  id: uuid('id').primaryKey().defaultRandom(),
  reportId: uuid('report_id').references(() => reports.id),
  source: moderationSource('source').notNull(),
  staffId: uuid('staff_id').references(() => staff.id),
  subjectUserId: uuid('subject_user_id').references(() => users.id),
  targetType: moderationTarget('target_type').notNull(),
  targetId: uuid('target_id').notNull(),
  action: moderationActionType('action').notNull(),
  reasonCode: moderationReasonCode('reason_code').notNull(),
  note: text('note'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const pushPermission = pgEnum('push_permission', [
  'granted',
  'denied',
  'undetermined',
  'provisional',
]);

/**
 * One app installation of a member, Android or iPhone, registered on every launch with or without a
 * push token (migration 0012, P11, MVP-D-115, D-P11-22).
 */
export const devices = pgTable('devices', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'set null' }),
  installationId: text('installation_id').notNull(),
  platform: clientPlatform('platform').notNull(),
  pushToken: text('push_token'),
  osPermission: pushPermission('os_permission').notNull().default('undetermined'),
  appVersion: text('app_version').notNull(),
  buildNumber: text('build_number'),
  osVersion: text('os_version'),
  locale: text('locale'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  lastSeenAt: tstz('last_seen_at').notNull().defaultNow(),
});

/** 0013 (MB-2): computed image features; missing means not computed yet, never a broken file. */
export const fileFeatures = pgTable('file_features', {
  fileId: uuid('file_id')
    .primaryKey()
    .references(() => files.id, { onDelete: 'cascade' }),
  dominantColours: jsonb('dominant_colours').$type<DominantColour[]>().notNull().default([]),
  paletteVersion: smallint('palette_version').notNull().default(1),
  tagSuggestions: jsonb('tag_suggestions'),
  taggerModel: text('tagger_model'),
  taggerPromptVersion: text('tagger_prompt_version'),
  taggedAt: tstz('tagged_at'),
  computedAt: tstz('computed_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const taxonomyVersions = pgTable('taxonomy_versions', {
  version: integer('version').primaryKey(),
  publishedAt: tstz('published_at').notNull().defaultNow(),
  publishedBy: uuid('published_by').references(() => staff.id, { onDelete: 'set null' }),
  changelog: text('changelog').notNull(),
});

export const tagKind = pgEnum('tag_kind', [
  'material',
  'colour_family',
  'furniture',
  'lighting',
  'feature',
  'theme',
]);
export const tagStatus = pgEnum('tag_status', ['draft', 'active', 'inactive']);
export const tagSource = pgEnum('tag_source', [
  'professional',
  'staff',
  'confirmed',
  'model_suggested',
]);

export const tags = pgTable('tags', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: tagKind('kind').notNull(),
  slug: citext('slug').notNull(),
  name: text('name').notNull(),
  status: tagStatus('status').notNull().default('active'),
  sortOrder: integer('sort_order').notNull().default(0),
  meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
  replacementId: uuid('replacement_id').references((): AnyPgColumn => tags.id, {
    onDelete: 'set null',
  }),
  introducedIn: integer('introduced_in')
    .notNull()
    .references(() => taxonomyVersions.version),
  retiredIn: integer('retired_in').references(() => taxonomyVersions.version),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const tagSynonyms = pgTable('tag_synonyms', {
  tagId: uuid('tag_id')
    .notNull()
    .references(() => tags.id, { onDelete: 'cascade' }),
  term: citext('term').primaryKey(),
});

export const fileTags = pgTable(
  'file_tags',
  {
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'restrict' }),
    source: tagSource('source').notNull(),
    confidence: real('confidence'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'set null' }),
    reason: text('reason'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.fileId, t.tagId] })],
);

/** The card a `board` message stores (0015, MB-3): a snapshot so the card renders after edits. */
export interface BoardCardSnapshot {
  board_id: string;
  share_id: string;
  title: string;
  item_count: number;
  room_type: string | null;
  cover_file_id: string | null;
}

/** A board item's snapshot (0015, MB-3): renders the tile after its source is gone (Canvas rule 3). */
export interface BoardItemSnapshot {
  title?: string | null;
  professional_name?: string | null;
  placeholder_hash?: string | null;
  w?: number | null;
  h?: number | null;
}

export const boardPrivacy = pgEnum('board_privacy', ['private']);
export const boardItemKind = pgEnum('board_item_kind', [
  'idea',
  'product',
  'ai_design',
  'own_photo',
  'note',
  'colour_swatch',
  'material_swatch',
  'label',
  /** 0033 (TC-6a, D-TC-91): schema only; the API refuses it until posts exist. */
  'post',
  /** 0038 (TC-15, D-EV-02): a library design, resolved on read through `library_designs_eligible`. */
  'library_design',
]);
export const boardShareKind = pgEnum('board_share_kind', ['conversation', 'link']);

/** A member's private board (migration 0015, MB-3, 21/08 A.5). */
export const boards = pgTable('boards', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id),
  name: text('name').notNull(),
  roomType: roomType('room_type'),
  coverItemId: uuid('cover_item_id'),
  coverFileId: uuid('cover_file_id').references(() => files.id, { onDelete: 'set null' }),
  privacy: boardPrivacy('privacy').notNull().default('private'),
  madeWithAi: boolean('made_with_ai').notNull().default(false),
  layoutVersion: integer('layout_version').notNull().default(0),
  /** 0034 (TC-6a, D-TC-92): optional, at most 280 characters, screened for phones and links. */
  description: text('description'),
  lastEditedAt: tstz('last_edited_at').notNull().defaultNow(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

/** One item on a board; the source is resolved on read (migration 0015, MB-3). */
export const boardItems = pgTable('board_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  boardId: uuid('board_id')
    .notNull()
    .references(() => boards.id, { onDelete: 'cascade' }),
  kind: boardItemKind('kind').notNull(),
  portfolioImageId: uuid('portfolio_image_id').references(() => portfolioImages.id, {
    onDelete: 'set null',
  }),
  productId: uuid('product_id'),
  aiRunOutputId: uuid('ai_run_output_id'),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  noteText: text('note_text'),
  swatch: jsonb('swatch').$type<{ hex: string; name: string }>(),
  labelText: text('label_text'),
  snapshot: jsonb('snapshot').$type<BoardItemSnapshot>().notNull().default({}),
  layout: jsonb('layout'),
  /** 0038 (TC-15, D-EV-02): the library design of a `library_design` item; SET NULL if it goes. */
  studioDesignId: uuid('studio_design_id').references(() => studioDesigns.id, {
    onDelete: 'set null',
  }),
  /** 0038 (TC-15, D-EV-04): the optional note on any item, 1 to 280 characters, screened. */
  itemNote: text('item_note'),
  /** 0141 (design parity P1.3): what the member likes about it, a subset of five reasons. */
  likedAspects: text('liked_aspects')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  sortOrder: integer('sort_order').notNull().default(0),
  addedByUserId: uuid('added_by_user_id')
    .notNull()
    .references(() => users.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** A board shared into one conversation (link shares are not built, OD-12; migration 0015). */
export const boardShares = pgTable('board_shares', {
  id: uuid('id').primaryKey().defaultRandom(),
  boardId: uuid('board_id')
    .notNull()
    .references(() => boards.id, { onDelete: 'cascade' }),
  kind: boardShareKind('kind').notNull(),
  conversationId: uuid('conversation_id').references(() => conversations.id),
  tokenHash: text('token_hash'),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
  revokedAt: tstz('revoked_at'),
});

/** One canvas document per board (migration 0024, A4, D-A4-01); placements are validated by the API. */
export const boardCanvases = pgTable('board_canvases', {
  boardId: uuid('board_id')
    .primaryKey()
    .references(() => boards.id, { onDelete: 'cascade' }),
  version: integer('version').notNull().default(0),
  orientation: text('orientation').notNull().default('landscape'),
  background: text('background').notNull().default('ivory'),
  placements: jsonb('placements').notNull().default([]),
  updatedByUserId: uuid('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** A board PDF export made by J-25 (migration 0024, A4, D-A4-12, D-A4-13). */
export const boardExports = pgTable('board_exports', {
  id: uuid('id').primaryKey().defaultRandom(),
  boardId: uuid('board_id')
    .notNull()
    .references(() => boards.id, { onDelete: 'cascade' }),
  requestedByUserId: uuid('requested_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('queued'),
  options: jsonb('options').notNull().default({}),
  progressDone: integer('progress_done').notNull().default(0),
  progressTotal: integer('progress_total').notNull().default(0),
  pageCount: integer('page_count'),
  byteSize: integer('byte_size'),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  failureReason: text('failure_reason'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  /** 0095 (W1.01): the output level printed on the file at issue time (1 to 5). */
  outputLevel: smallint('output_level'),
});

/** Tables owned by batch M1, in creation order. Used by the schema drift test. */
export const M1_TABLES = [
  'users',
  'user_roles',
  'staff',
  'staff_sessions',
  'legal_notices',
  'audit_log',
  'settings',
  'analytics_events',
  'idempotency_keys',
] as const;

/** Tables created by migration 0002 (first part of batch M2, P3). */
export const M2_AUTH_TABLES = ['otp_challenges', 'sessions', 'consents'] as const;

/** Tables created by migration 0003 (P3 account deletion). */
export const M2_DATA_REQUEST_TABLES = ['data_requests'] as const;

/** Tables created by migration 0004 (P3 notification core). */
export const M2_NOTIFICATION_TABLES = [
  'notifications',
  'notification_deliveries',
  'notification_preferences',
] as const;

/** Tables created by migration 0005 (batch M3, P4). */
export const M3_TABLES = [
  'localities',
  'categories',
  'services',
  'homeowner_profiles',
  'professionals',
  'professional_categories',
  'professional_services',
  'professional_localities',
] as const;

/** Tables created by migration 0006 (batch M4, P5). */
export const M4_TABLES = ['files'] as const;

/** Tables created by migration 0007 (batch M4 rest, P6). */
export const M4_PORTFOLIO_TABLES = ['portfolio_projects', 'portfolio_images'] as const;

/** Tables created by migration 0008 (batch M5, P7). */
export const M5_VERIFICATION_TABLES = [
  'verification_cases',
  'verification_documents',
  'verification_events',
] as const;

/** Tables created by migration 0009 (batch M6, P8). */
export const M6_DISCOVERY_TABLES = ['leads'] as const;

/** Tables created by migration 0010 (batch M7, P9 and P12). */
export const M7_MESSAGING_TABLES = ['conversations', 'messages'] as const;

/** Tables created by migration 0012 (batch M9, P11). */
export const M9_DEVICE_TABLES = ['devices'] as const;

/** Tables created by migration 0011 (batch M8, P10). */
export const M8_SAFETY_TABLES = ['blocks', 'reports', 'moderation_actions'] as const;

/** Tables created by migration 0013 (batch M10 visual foundation, MB-2). */
export const M10_VISUAL_FOUNDATION_TABLES = [
  'file_features',
  'taxonomy_versions',
  'tags',
  'tag_synonyms',
  'file_tags',
] as const;

/** Tables created by migration 0015 (batch M10 boards, MB-3). */
export const M10_BOARD_TABLES = ['boards', 'board_items', 'board_shares'] as const;

/** Tables created by migration 0017 (batch M10 ideas, MB-4). The `ideas` view is read with raw SQL. */
export const M10_IDEAS_TABLES = ['styles', 'portfolio_project_styles'] as const;

export const styleStatus = pgEnum('style_status', ['draft', 'active', 'inactive']);

export const styles = pgTable('styles', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: citext('slug').notNull().unique(),
  name: text('name').notNull(),
  descriptor: text('descriptor'),
  status: styleStatus('status').notNull().default('draft'),
  sortOrder: integer('sort_order').notNull().default(0),
  replacementId: uuid('replacement_id').references((): AnyPgColumn => styles.id, {
    onDelete: 'set null',
  }),
  introducedIn: integer('introduced_in')
    .notNull()
    .references(() => taxonomyVersions.version),
  retiredIn: integer('retired_in').references(() => taxonomyVersions.version),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  /** ARD 03A (0067): the workspace style record (P07); the workspace lists styles with a spec. */
  spec: jsonb('spec').$type<Record<string, unknown>>(),
  roomTypes: text('room_types').array().notNull().default([]),
});

export const portfolioProjectStyles = pgTable(
  'portfolio_project_styles',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => portfolioProjects.id, { onDelete: 'cascade' }),
    styleId: uuid('style_id')
      .notNull()
      .references(() => styles.id, { onDelete: 'restrict' }),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.styleId] })],
);

/** Tables created by migration 0018 (batch M11 content operations, MB-6). */
/** Tables created by migration 0024 (A4 board editor and present). */
export const M13_BOARD_CANVAS_TABLES = ['board_canvases', 'board_exports'] as const;

export const M11_CONTENT_TABLES = ['removal_requests', 'removed_fingerprints'] as const;

/** 0020 AI platform (MB-8). */
export const M12_AI_TABLES = [
  'ai_prompts',
  'ai_runs',
  'ai_run_outputs',
  'ai_usage',
  'ai_eval_runs',
] as const;

export const removalTargetKind = pgEnum('removal_target_kind', [
  'file',
  'portfolio_project',
  'board',
]);
export const removalKind = pgEnum('removal_kind', [
  'government_order',
  'ncii',
  'rights_holder',
  'owner_withdrawal',
  'other',
]);
export const removalRequestStatus = pgEnum('removal_request_status', [
  'open',
  'acknowledged',
  'resolved',
]);
export const removalResolution = pgEnum('removal_resolution', [
  'removed',
  'rejected_with_reason',
  'withdrawn',
]);

/** A takedown case on the legal clock (21/07 section 9.3); "overdue" is derived, never stored. */
export const removalRequests = pgTable('removal_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  targetKind: removalTargetKind('target_kind').notNull(),
  targetId: uuid('target_id').notNull(),
  kind: removalKind('kind').notNull(),
  reference: text('reference'),
  receivedAt: tstz('received_at').notNull(),
  dueAt: tstz('due_at').notNull(),
  acknowledgeDueAt: tstz('acknowledge_due_at'),
  acknowledgedAt: tstz('acknowledged_at'),
  resolvedAt: tstz('resolved_at'),
  resolution: removalResolution('resolution'),
  resolutionNote: text('resolution_note'),
  status: removalRequestStatus('status').notNull().default('open'),
  staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'restrict' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** Hashes of removed content; J-12 holds a re-upload that matches (MB-6). No bytes, no names. */
export const removedFingerprints = pgTable('removed_fingerprints', {
  id: uuid('id').primaryKey().defaultRandom(),
  sha256: text('sha256').notNull(),
  phash: bigint('phash', { mode: 'bigint' }),
  removalRequestId: uuid('removal_request_id')
    .notNull()
    .references(() => removalRequests.id, { onDelete: 'restrict' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** 0025 Design Studio Phase 1; the tables are declared at the end of this file. */
export const M13_STUDIO_TABLES = ['studio_categories', 'studio_designs'] as const;
/** 0026 AI design slice (26-AI-DESIGN-PLATFORM doc 03 §4). */
export const M13_DESIGN_TABLES = ['design_projects', 'design_versions'] as const;
/** 0036 design assistant (Track B Part 9, D-TB-69). */
export const M17_DESIGN_ASSISTANT_TABLES = ['design_assistant_sessions'] as const;
/** 0039 home plans (Plan Studio PS-1, D-PS-15). */
export const M20_HOME_PLAN_TABLES = ['home_plans', 'home_plan_versions'] as const;
/** 0048 home projects (BF-081 / DS-009); declared before `homePlans`. */
export const M26_HOME_PROJECT_TABLES = ['home_projects'] as const;
/** 0043 plan exports (DS-063, D-DS-252); declared after `homePlanVersions`. */
export const M22_PLAN_EXPORT_TABLES = ['plan_exports'] as const;
/** 0053 plan sharing (BF-140 / DS-059) and 0054 plan comments (BF-140 / DS-060); declared after `planExports`. */
export const M27_PLAN_SHARING_TABLES = [
  'plan_shares',
  'plan_members',
  'plan_threads',
  'plan_comments',
  'plan_comment_reads',
] as const;
/** 0057 plan reviews and 0058 site visits and approvals (BF-141 / DS-054, DS-055); declared at the end. */
export const M29_PLAN_REVIEW_TABLES = [
  'plan_reviews',
  'plan_review_comments',
  'site_visits',
  'site_measurements',
  'site_measurement_photos',
  'execution_approvals',
] as const;
/** 0031 content library (Track C Part 3, D-TC-38); the tables are declared at the end of this file. */
export const M14_LIBRARY_TABLES = [
  'content_sources',
  'content_licences',
  'library_assets',
  'library_asset_events',
] as const;
/** 0032 search aids and facets (Track C Part 4, D-TC-67, D-TC-69); declared at the end of this file. */
export const M15_SEARCH_TABLES = ['search_chip_pairs', 'file_colour_families'] as const;
/** 0034 member controls (Track C Part 6a, D-TC-91); declared at the end of this file. */
export const M16_MEMBER_CONTROL_TABLES = ['studio_hidden', 'user_interests'] as const;
/** 0038 trust and organisation (Track C Part 15, D-EV-03); declared at the end of this file. */
export const M18_STUDIO_PREFERENCE_TABLES = ['studio_preferences'] as const;
/** 0037 professional documents (Track B Part 11, D-TB-100); declared at the end of this file. */
export const M19_PRO_DOCUMENT_TABLES = ['pro_documents'] as const;
/** 0041 project record (Track A, PR-1, D-PR1-04); declared at the end of this file. */
export const M21_PROJECT_RECORD_TABLES = [
  'projects',
  'project_estimates',
  'project_estimate_lines',
  'project_events',
] as const;

export const designVisibility = pgEnum('design_visibility', ['private', 'link']);

/** A member's private room project; the scene lives in versions (migration 0026). */
export const designProjects = pgTable('design_projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id),
  title: text('title').notNull(),
  roomType: roomType('room_type').notNull(),
  sourceIdeaId: uuid('source_idea_id').references(() => portfolioImages.id, {
    onDelete: 'set null',
  }),
  attribution: jsonb('attribution').$type<{
    professional_name: string;
    professional_slug: string;
  }>(),
  visibility: designVisibility('visibility').notNull().default('private'),
  shareTokenHash: text('share_token_hash'),
  currentVersion: integer('current_version').notNull().default(0),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
  /** EC-011 (0047): the redesign version the person is working on. */
  currentRedesignVersionId: uuid('current_redesign_version_id').references(
    (): AnyPgColumn => redesignVersions.id,
    { onDelete: 'set null' },
  ),
  /** EC-018 (0065): the one redesign version a person approved, by name (D-EC-1806); never AI. */
  approvedRedesignVersionId: uuid('approved_redesign_version_id').references(
    (): AnyPgColumn => redesignVersions.id,
    { onDelete: 'set null' },
  ),
  approvedByUserId: uuid('approved_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  approvedAt: tstz('approved_at'),
  /** W0.03 (0091): the home project this room design belongs to; SET NULL on erasure. */
  homeProjectId: uuid('home_project_id').references((): AnyPgColumn => homeProjects.id, {
    onDelete: 'set null',
  }),
  /** ARD 03A (0067, D-ARD-02): an AI Redesign workspace project is a `kind = 'workspace'` row. */
  kind: text('kind').notNull().default('design'),
  workspaceSettings: jsonb('workspace_settings')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  sourcePhotoSetId: uuid('source_photo_set_id').references(() => roomPhotoSets.id, {
    onDelete: 'set null',
  }),
  sourceFileId: uuid('source_file_id').references(() => files.id, { onDelete: 'restrict' }),
  lastOpenedAt: tstz('last_opened_at'),
  sourceWorkspaceProjectId: uuid('source_workspace_project_id').references(
    (): AnyPgColumn => designProjects.id,
    { onDelete: 'set null' },
  ),
  /** T2-7 (0087): the AI concept (workspace output) an approximate room was made from. */
  sourceOutputId: uuid('source_output_id').references((): AnyPgColumn => aiRunOutputs.id, {
    onDelete: 'set null',
  }),
});

/** One saved scene graph with the server's validation report (migration 0026). */
export const designVersions = pgTable(
  'design_versions',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => designProjects.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    scene: jsonb('scene').notNull(),
    validation: jsonb('validation').notNull(),
    errors: integer('errors').notNull(),
    warnings: integer('warnings').notNull(),
    readiness: text('readiness').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.version] })],
);

/** One design assistant conversation per project and member (migration 0036, D-TB-69). */
export const designAssistantSessions = pgTable('design_assistant_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  state: text('state').notNull().default('intake'),
  brief: jsonb('brief').notNull(),
  turns: jsonb('turns').notNull().default([]),
  openConflicts: jsonb('open_conflicts').notNull().default([]),
  version: integer('version').notNull().default(0),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** EC-007 (0044): a member's recently viewed Ideas. */
export const M23_INSPIRATION_TABLES = ['idea_views'] as const;

/** EC-008 (0045): room photo sets and the findings of a room reading. */
export const M24_ROOM_PHOTO_TABLES = [
  'room_photo_sets',
  'room_photo_set_files',
  'room_findings',
] as const;

/** EC-009 (0046): AI room redesigns tied to a design project and version. */
export const M25_ROOM_REDESIGN_TABLES = ['room_redesigns'] as const;
export const M26_REDESIGN_VERSION_TABLES = ['redesign_versions'] as const;
/** 0050 product catalogue (BF-092 / DS-032) and 0051 finish maps (DS-033); declared at the end. */
export const M27_CATALOGUE_TABLES = [
  'catalogue_makers',
  'catalogue_products',
  'catalogue_variants',
  'catalogue_finishes',
  'catalogue_variant_finishes',
  'catalogue_import_runs',
  'catalogue_prices',
  'catalogue_availability',
  'catalogue_finish_maps',
] as const;
/** EC-004 (0059): supplier organisations, sources with permission records, history, images, 3D slots. */
export const M30_CATALOGUE_SUPPLY_TABLES = [
  'catalogue_suppliers',
  'catalogue_sources',
  'catalogue_source_permissions',
  'catalogue_product_events',
  'catalogue_product_images',
  'catalogue_variant_assets',
] as const;
/** EC-005 (0060): catalogue imports, their row and photo reports, fetches and field provenance. */
export const M31_CATALOGUE_INGEST_TABLES = [
  'catalogue_ingest_jobs',
  'catalogue_ingest_rows',
  'catalogue_ingest_images',
  'catalogue_source_fetches',
  'catalogue_field_provenance',
] as const;
/** EC-010 (0062): products matched to a room redesign; declared at the end. */
export const M32_REDESIGN_PRODUCT_TABLES = [
  'room_redesign_matches',
  'room_redesign_products',
] as const;
/** EC-011a (0063): PNG downloads of a redesign version with the "Made with AI" mark; declared at the end. */
export const M33_REDESIGN_EXPORT_TABLES = ['redesign_exports'] as const;
/** EC-017 (0064): supplier members and "Ask the supplier" enquiries; declared at the end. */
export const M34_SUPPLIER_PORTAL_TABLES = [
  'catalogue_supplier_members',
  'catalogue_supplier_enquiries',
  'catalogue_supplier_enquiry_messages',
] as const;
/** EC-018 (0065): redesign version shares and the home project checklist. */
export const M35_SHARING_TABLES = ['redesign_shares', 'home_project_steps'] as const;
/** EC-012 stage 1 = DS-037 (0052): a plan room opened in the room designer. */
export const M28_PLAN_ROOM_LINK_TABLES = ['plan_room_links'] as const;
/** 0056 rate cards and vendor quote links (BF-131 / DS-058); declared at the end. */
export const M28_ESTIMATE_TABLES = [
  'rate_cards',
  'rate_card_items',
  'plan_quotes',
  'plan_quote_acceptances',
] as const;
/** ARD 03A (0067): the AI Room Design Engine tables. */
export const M36_AI_ENGINE_TABLES = [
  'workspace_specs',
  'workspace_references',
  'workspace_edits',
  'workspace_turns',
  'ai_eval_ratings',
  'ai_run_events',
] as const;
/** SI-003 (0069): the confirm-geometry record of an uploaded plan, one row per plan. */
export const M37_SPATIAL_CAPTURE_TABLES = ['spatial_captures'] as const;
/** G-05 (0071): the collections data model and browse taxonomy (D-G-02, extend). */
export const M38_COLLECTION_TABLES = [
  'taxonomy_nodes',
  'collection_spec_fields',
  'collections',
  'collection_items',
  'collection_item_nodes',
] as const;
/** G-07 (0072): one view per design, viewer and day, for Trending. */
export const M39_DESIGN_VIEW_TABLES = ['design_views'] as const;
/** G-10 (0073): the project spine, members and the shared asset library. */
export const M40_PROJECT_SPINE_TABLES = ['project_members', 'project_assets'] as const;
/** G-13 (0077): Creative Canvas documents and elements. */
export const M41_CANVAS_TABLES = ['canvas_documents', 'canvas_elements'] as const;
/** G-15 (0080): canvas versions, comments, read markers, exports and share links. */
/** AI3-03 (0088): the Tatva AI rulebook and its stored test cases. */
export const M43_AI_RULEBOOK_TABLES = ['ai_rules', 'ai_rule_tests'] as const;
/** AI3-04 (0089): the Tatva knowledge engine. */
export const M44_KNOWLEDGE_TABLES = ['knowledge_items'] as const;

export const M42_CANVAS_COLLAB_TABLES = [
  'canvas_versions',
  'canvas_threads',
  'canvas_comments',
  'canvas_comment_reads',
  'canvas_exports',
  'canvas_shares',
] as const;
/** Scenario 2 W0.04 (0093): the one append-only approvals table. */
export const M43_APPROVAL_TABLES = ['approvals'] as const;

/** Scenario 2 W0.06 (0094): one record per design asset (models, materials, environments, plan references). */
export const M50_DESIGN_ASSET_TABLES = ['design_assets'] as const;

/** Scenario 2 W1.02 (0096): the Tatva AI release scorecard, append-only. */
export const M51_SCORECARD_TABLES = ['scorecard_runs', 'scorecard_ratings'] as const;
/** Scenario 2 W1.07 (0097): the locks a plan keeps, enforced by the server. */
export const M52_PLAN_LOCK_TABLES = ['plan_locks'] as const;

/** Scenario 2 W1.09 (0099): formal drawing issues and their files. */
export const M53_DRAWING_ISSUE_TABLES = ['drawing_issues', 'drawing_issue_files'] as const;
/** AI3-06 (0104): what Tatva AI remembers about one workspace project. */
export const M54_PROJECT_MEMORY_TABLES = ['design_project_memory'] as const;

/** IE-M4 (0103): typed design relations between knowledge subjects. */
export const IE_M4_RELATION_TABLES = ['knowledge_relations'] as const;

/** AI3-09 (0106): furniture specs in a workspace project. */
export const AI3_09_FURNITURE_TABLES = ['furniture_specs'] as const;

/** AI3-10 (0107): the engineering methods library and the validation records. */
export const AI3_10_VALIDATION_TABLES = ['validation_methods', 'validation_records'] as const;

/** AI3-12 (0108): dataset signals kept only with consent. */
export const AI3_12_DATASET_TABLES = ['design_revisions', 'ai_preference_pairs'] as const;

/** Scenario 2 W3.01 (0110): exact product specification lines and sourced colour codes. */
export const W3_01_SPECIFICATION_TABLES = ['spec_colours', 'spec_items'] as const;

/** Scenario 2 W3.02 (0111): physical sample requests and recordings (decisions live in approvals). */
export const W3_02_SAMPLE_TABLES = ['spec_samples'] as const;

/** Scenario 2 W4.04 (0116): agreed milestones, their date history and photo evidence. */
export const W4_04_MILESTONE_TABLES = [
  'project_estimate_milestones',
  'project_milestones',
  'project_milestone_date_changes',
  'project_evidence',
] as const;

/** Scenario 2 W4.01 (0119): the snag list. */
export const W4_01_ISSUE_TABLES = ['project_issues'] as const;

/** Scenario 2 W4.02 (0121): the handover line checks and the handover pack exports. */
export const W4_02_HANDOVER_TABLES = ['project_handover_lines', 'project_exports'] as const;

/** AHS-P02.4 (0129): one geometry evaluation of a furniture piece's part spec. */
export const AHS_GEOMETRY_TABLES = ['geometry_jobs'] as const;
/** P2.5 design parity (0140): what a homeowner shared from a home project with an enquiry. */
export const P2_5_ENQUIRY_SHARE_TABLES = [
  'enquiry_project_shares',
  'enquiry_project_share_items',
] as const;

export const ALL_TABLES = [
  ...M1_TABLES,
  ...M2_AUTH_TABLES,
  ...M2_DATA_REQUEST_TABLES,
  ...M2_NOTIFICATION_TABLES,
  ...M3_TABLES,
  ...M4_TABLES,
  ...M4_PORTFOLIO_TABLES,
  ...M5_VERIFICATION_TABLES,
  ...M6_DISCOVERY_TABLES,
  ...M7_MESSAGING_TABLES,
  ...M8_SAFETY_TABLES,
  ...M9_DEVICE_TABLES,
  ...M10_VISUAL_FOUNDATION_TABLES,
  ...M10_BOARD_TABLES,
  ...M10_IDEAS_TABLES,
  ...M11_CONTENT_TABLES,
  ...M12_AI_TABLES,
  ...M13_BOARD_CANVAS_TABLES,
  ...M13_STUDIO_TABLES,
  ...M13_DESIGN_TABLES,
  ...M14_LIBRARY_TABLES,
  ...M15_SEARCH_TABLES,
  ...M16_MEMBER_CONTROL_TABLES,
  ...M17_DESIGN_ASSISTANT_TABLES,
  ...M18_STUDIO_PREFERENCE_TABLES,
  ...M19_PRO_DOCUMENT_TABLES,
  ...M20_HOME_PLAN_TABLES,
  ...M21_PROJECT_RECORD_TABLES,
  ...M22_PLAN_EXPORT_TABLES,
  ...M26_HOME_PROJECT_TABLES,
  ...M23_INSPIRATION_TABLES,
  ...M24_ROOM_PHOTO_TABLES,
  ...M25_ROOM_REDESIGN_TABLES,
  ...M26_REDESIGN_VERSION_TABLES,
  ...M27_CATALOGUE_TABLES,
  ...M28_PLAN_ROOM_LINK_TABLES,
  ...M27_PLAN_SHARING_TABLES,
  ...M29_PLAN_REVIEW_TABLES,
  ...M28_ESTIMATE_TABLES,
  ...M30_CATALOGUE_SUPPLY_TABLES,
  ...M31_CATALOGUE_INGEST_TABLES,
  ...M32_REDESIGN_PRODUCT_TABLES,
  ...M33_REDESIGN_EXPORT_TABLES,
  ...M34_SUPPLIER_PORTAL_TABLES,
  ...M35_SHARING_TABLES,
  ...M36_AI_ENGINE_TABLES,
  ...M37_SPATIAL_CAPTURE_TABLES,
  ...M38_COLLECTION_TABLES,
  ...M39_DESIGN_VIEW_TABLES,
  ...M40_PROJECT_SPINE_TABLES,
  ...M41_CANVAS_TABLES,
  ...M42_CANVAS_COLLAB_TABLES,
  ...M43_AI_RULEBOOK_TABLES,
  ...M44_KNOWLEDGE_TABLES,
  // 0082 and 0084 credits, 0083 job failures: defined at the end of this file (W0.01 parity fix).
  'credit_accounts',
  'credit_ledger',
  'credit_prices',
  'job_failures',
  ...M43_APPROVAL_TABLES,
  ...M50_DESIGN_ASSET_TABLES,
  ...M51_SCORECARD_TABLES,
  ...M52_PLAN_LOCK_TABLES,
  ...M53_DRAWING_ISSUE_TABLES,
  ...M54_PROJECT_MEMORY_TABLES,
  ...IE_M4_RELATION_TABLES,
  ...AI3_09_FURNITURE_TABLES,
  ...AI3_10_VALIDATION_TABLES,
  ...AI3_12_DATASET_TABLES,
  ...W3_01_SPECIFICATION_TABLES,
  ...W3_02_SAMPLE_TABLES,
  ...W4_04_MILESTONE_TABLES,
  ...W4_01_ISSUE_TABLES,
  ...W4_02_HANDOVER_TABLES,
  ...AHS_GEOMETRY_TABLES,
  ...P2_5_ENQUIRY_SHARE_TABLES,
] as const;

// ---------------------------------------------------------------------------------------------
// 0020 AI platform (MB-8, prompt 09 section 8.1, 21/08 A.6)
// ---------------------------------------------------------------------------------------------

export const aiCapability = pgEnum('ai_capability', [
  'room_analysis',
  'room_redesign',
  'design_brief',
  'moodboard',
  'pro_brief',
  'boq_draft',
  'client_update',
  'design_assistant',
  // 0066 (ARD 03A): the AI Room Design Engine steps.
  'reference_analysis',
  'design_spec',
  'room_edit',
  'room_segment',
  'design_turn',
  'room_check',
  // 0070 (SI-008): Spatial explanations; the model only rewords the engine's text.
  'spatial_explain',
  // 0074 (G-11): the image engine capabilities, and the G-18 video value.
  'image_generate',
  'image_outpaint',
  'image_enhance',
  'image_upscale',
  'image_to_video',
  // 0106 (AI3-09): the furniture spec.
  'furniture_spec',
  // 0130 (AHS-P02.7): furniture part model proposals.
  'part_model',
]);
export const aiRunStatus = pgEnum('ai_run_status', [
  'queued',
  'running',
  'partial',
  'done',
  'failed',
  'cancelled',
  'blocked_policy',
  'unclear_photo',
]);
export const aiFeedback = pgEnum('ai_feedback', [
  'liked',
  'wrong_room',
  'changed_structure',
  'wrong_style',
  'low_quality',
  'other',
]);

export const aiPrompts = pgTable('ai_prompts', {
  id: uuid('id').primaryKey().defaultRandom(),
  capability: aiCapability('capability').notNull(),
  version: text('version').notNull(),
  owner: text('owner').notNull(),
  system: text('system').notNull(),
  template: text('template').notNull(),
  schema: jsonb('schema').$type<Record<string, unknown>>().notNull(),
  active: boolean('active').notNull().default(false),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const aiRuns = pgTable('ai_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  capability: aiCapability('capability').notNull(),
  status: aiRunStatus('status').notNull().default('queued'),
  parentRunId: uuid('parent_run_id'),
  provider: text('provider'),
  modelId: text('model_id'),
  region: text('region'),
  promptVersion: text('prompt_version').notNull(),
  inputHash: text('input_hash').notNull(),
  inputFileIds: uuid('input_file_ids').array().notNull().default([]),
  /** EC-010 (0062): catalogue product photos sent as references (not the member's files). */
  referenceFileIds: uuid('reference_file_ids').array().notNull().default([]),
  params: jsonb('params').$type<Record<string, unknown>>().notNull().default({}),
  output: jsonb('output').$type<Record<string, unknown>>(),
  progress: jsonb('progress').$type<Record<string, unknown>>().notNull().default({}),
  attempt: smallint('attempt').notNull().default(0),
  tokensIn: integer('tokens_in').notNull().default(0),
  tokensOut: integer('tokens_out').notNull().default(0),
  imagesOut: smallint('images_out').notNull().default(0),
  costPaise: integer('cost_paise').notNull().default(0),
  latencyMs: integer('latency_ms'),
  errorCode: text('error_code'),
  consentVersion: text('consent_version').notNull(),
  dataLeftIndia: boolean('data_left_india').notNull(),
  cancelRequestedAt: tstz('cancel_requested_at'),
  startedAt: tstz('started_at'),
  finishedAt: tstz('finished_at'),
  reviewedAt: tstz('reviewed_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
  /** ARD 03A (0067): filled by P03C and P06. */
  nonce: text('nonce'),
  seed: bigint('seed', { mode: 'number' }),
  specId: uuid('spec_id'),
  instructionHash: text('instruction_hash'),
  baseVersionId: uuid('base_version_id'),
  reservedPaise: integer('reserved_paise').notNull().default(0),
  /** G-11 (0075): the generation record fields. */
  projectId: uuid('project_id').references(() => homeProjects.id, { onDelete: 'set null' }),
  negativePrompt: text('negative_prompt'),
  maskFileId: uuid('mask_file_id').references(() => files.id, { onDelete: 'restrict' }),
  creditsCharged: integer('credits_charged').notNull().default(0),
  // G-24 (0082): the credit price shown when the run was asked for; the charge uses it.
  creditPrice: integer('credit_price'),
  // W0.05 (0092): the model that answered when a fallback route answered (callCapability).
  answeredModel: text('answered_model'),
});

export const aiRunOutputs = pgTable('ai_run_outputs', {
  id: uuid('id').primaryKey().defaultRandom(),
  runId: uuid('run_id')
    .notNull()
    .references(() => aiRuns.id, { onDelete: 'cascade' }),
  variantIndex: smallint('variant_index').notNull(),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  kept: boolean('kept').notNull().default(false),
  keptAt: tstz('kept_at'),
  feedback: aiFeedback('feedback'),
  feedbackText: text('feedback_text'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  /** ARD 03A (0067, D-ARD-07): the untagged private master; never served. */
  masterFileId: uuid('master_file_id').references(() => files.id, { onDelete: 'set null' }),
  conceptLabel: text('concept_label'),
  seedUsed: bigint('seed_used', { mode: 'number' }),
  checks: jsonb('checks'),
});

export const aiUsage = pgTable('ai_usage', {
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  capability: aiCapability('capability').notNull(),
  periodStart: date('period_start').notNull(),
  count: integer('count').notNull().default(0),
});

export const aiEvalRuns = pgTable('ai_eval_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  capability: aiCapability('capability').notNull(),
  setVersion: text('set_version').notNull(),
  provider: text('provider').notNull(),
  modelId: text('model_id').notNull(),
  promptVersion: text('prompt_version').notNull(),
  results: jsonb('results').notNull(),
  summary: jsonb('summary').notNull(),
  runBy: text('run_by').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------------------------
// 0025 Design Studio Phase 1 (TATVA-DOCS/28-DESIGN-STUDIO doc 09)
// ---------------------------------------------------------------------------------------------

export const studioSourceKind = pgEnum('studio_source_kind', [
  'idea',
  'licensed',
  'ai_concept',
  'member_post',
]);
export const studioDesignStatus = pgEnum('studio_design_status', ['draft', 'published', 'hidden']);

export const studioCategories = pgTable('studio_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: citext('slug').notNull().unique(),
  name: text('name').notNull(),
  descriptor: text('descriptor'),
  roomTypes: roomType('room_types')
    .array()
    .notNull()
    .default(sql`'{}'`),
  status: styleStatus('status').notNull().default('draft'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** A curated card over one source; Phase 1 publishes only `idea` designs (DS-02, DS-03). */
export const studioDesigns = pgTable('studio_designs', {
  id: uuid('id').primaryKey().defaultRandom(),
  sourceKind: studioSourceKind('source_kind').notNull(),
  portfolioImageId: uuid('portfolio_image_id').references(() => portfolioImages.id, {
    onDelete: 'cascade',
  }),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'restrict' }),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => studioCategories.id, { onDelete: 'restrict' }),
  title: text('title').notNull(),
  summary: text('summary'),
  attribution: jsonb('attribution'),
  isSeed: boolean('is_seed').notNull().default(false),
  status: studioDesignStatus('status').notNull().default('draft'),
  publishedAt: tstz('published_at'),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  searchText: text('search_text').notNull().default(''),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------------------------
// 0031 content library (Track C Part 3; COMMUNITY_DATABASE_SCHEMA.md 3.6 with D-TC-38 to D-TC-41)
// The view `library_designs_eligible` (D-TC-47) is read with raw SQL and has no mirror here.
// ---------------------------------------------------------------------------------------------

/**
 * The "Tatva library" holder user created by 0031 (D-TC-52): owner of every `library_asset` file.
 * Suspended, so it can never sign in; its number `+910000099999` sits outside `SAMPLE_PHONE_PATTERN`.
 */
export const LIBRARY_HOLDER_USER_ID = '7a7e11b0-0000-4000-8000-000000000001';
/** The holder's number: no Indian mobile number starts with 0, so it can never receive a text. */
export const LIBRARY_HOLDER_PHONE = '+910000099999';

export const libraryAssetStatus = pgEnum('library_asset_status', [
  'research_reference',
  'awaiting_permission',
  'permission_granted',
  'licensed',
  'uploaded',
  'metadata_pending',
  'under_review',
  'approved',
  'published',
  'rejected',
  'expired',
  'takedown_requested',
  'removed',
]);
export const contentChannel = pgEnum('content_channel', [
  'licensed_provider',
  'professional',
  'manufacturer',
  'member',
  'ai_generated',
  'creator_direct',
  'tatva_editorial',
]);

/** Who supplies library content; Pinterest, Instagram and Houzz names are refused by a CHECK. */
export const contentSources = pgTable('content_sources', {
  id: uuid('id').primaryKey().defaultRandom(),
  channel: contentChannel('channel').notNull(),
  name: text('name').notNull(),
  agreementRef: text('agreement_ref'),
  professionalId: uuid('professional_id').references(() => professionals.id, {
    onDelete: 'set null',
  }),
  status: text('status').notNull().default('active'),
  notes: text('notes'),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** One licence with its allowed uses; terms are immutable and rows are never deleted (D-TC-41). */
export const contentLicences = pgTable('content_licences', {
  id: uuid('id').primaryKey().defaultRandom(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => contentSources.id, { onDelete: 'restrict' }),
  licenceType: text('licence_type').notNull(),
  rightsHolder: text('rights_holder').notNull(),
  creatorName: text('creator_name'),
  originalSourceUrl: text('original_source_url'),
  allowedDisplay: boolean('allowed_display').notNull().default(true),
  allowedCommercial: boolean('allowed_commercial').notNull(),
  allowedEdit: boolean('allowed_edit').notNull(),
  allowedAiFeatures: boolean('allowed_ai_features').notNull().default(false),
  allowedAiTraining: boolean('allowed_ai_training').notNull().default(false),
  // AI3-12 (0108): the evaluation purpose (42/03 section 3), off by default.
  allowedEval: boolean('allowed_eval').notNull().default(false),
  /** 0094 (W0.06): a right no licence recorded before; false until a licence says so. */
  allowedRedistribution: boolean('allowed_redistribution').notNull().default(false),
  attributionRequired: boolean('attribution_required').notNull(),
  attributionText: text('attribution_text'),
  attributionUrl: text('attribution_url'),
  hotlinkOnly: boolean('hotlink_only').notNull().default(false),
  startsAt: tstz('starts_at').notNull().defaultNow(),
  expiresAt: tstz('expires_at'),
  reviewDueAt: tstz('review_due_at').notNull(),
  takedownContact: text('takedown_contact'),
  evidenceFileId: uuid('evidence_file_id').references(() => files.id, { onDelete: 'restrict' }),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'restrict' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** A library asset on the founder's thirteen statuses (D-TC-42); one design when published. */
export const libraryAssets = pgTable('library_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  status: libraryAssetStatus('status').notNull().default('research_reference'),
  sourceId: uuid('source_id').references(() => contentSources.id, { onDelete: 'restrict' }),
  licenceId: uuid('licence_id').references(() => contentLicences.id, { onDelete: 'restrict' }),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'restrict' }),
  /** Research only: stored as text, never fetched (D-TC-57). */
  referenceUrl: text('reference_url'),
  originalCreator: text('original_creator'),
  providerAssetId: text('provider_asset_id'),
  title: text('title'),
  summary: text('summary'),
  roomType: roomType('room_type'),
  categoryId: uuid('category_id').references(() => studioCategories.id, { onDelete: 'restrict' }),
  researchNotes: text('research_notes'),
  trendLabel: text('trend_label'),
  /** EC-007 (0044): optional inspiration tags; NULL means not tagged. */
  homeTypeBand: inspirationHomeType('home_type_band'),
  budgetBand: inspirationBudgetBand('budget_band'),
  roomSizeBand: inspirationRoomSize('room_size_band'),
  contentKind: text('content_kind').notNull().default('editorial'),
  product: jsonb('product'),
  /** Width, height, bytes, duplicate_of, import provenance. */
  quality: jsonb('quality'),
  /** The approve checklist (D-TC-44). */
  checklist: jsonb('checklist'),
  studioDesignId: uuid('studio_design_id').references(() => studioDesigns.id, {
    onDelete: 'set null',
  }),
  approvedByStaff: uuid('approved_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  publishedAt: tstz('published_at'),
  expiresAt: tstz('expires_at'),
  removedAt: tstz('removed_at'),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Append-only trail of every library transition; no UPDATE or DELETE grant (D-TC-38). */
export const libraryAssetEvents = pgTable('library_asset_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  assetId: uuid('asset_id')
    .notNull()
    .references(() => libraryAssets.id, { onDelete: 'restrict' }),
  fromStatus: libraryAssetStatus('from_status'),
  toStatus: libraryAssetStatus('to_status').notNull(),
  actorType: text('actor_type').notNull(),
  staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'set null' }),
  reason: text('reason').notNull(),
  /** The checklist or the missing list; never free text from members. */
  details: jsonb('details'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------------------------
// 0032 search aids and facets (Track C Part 4, TC-4b; D-TC-67, D-TC-69)
// ---------------------------------------------------------------------------------------------

/** Chips searched together, rebuilt by J-37 from `search_chips_used`; chip keys only, never text. */
export const searchChipPairs = pgTable(
  'search_chip_pairs',
  {
    chipA: text('chip_a').notNull(),
    chipB: text('chip_b').notNull(),
    count: integer('count').notNull(),
    windowStart: date('window_start').notNull(),
    computedAt: tstz('computed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.chipA, t.chipB] })],
);

/** Colour families measured from a file's dominant colours by J-38; never a tag (D-TC-69). */
export const fileColourFamilies = pgTable(
  'file_colour_families',
  {
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    share: real('share').notNull(),
    computedAt: tstz('computed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.fileId, t.tagId] })],
);

// ---------------------------------------------------------------------------------------------
// 0034 member controls (Track C Part 6a, TC-6a; D-TC-91 to D-TC-94)
// ---------------------------------------------------------------------------------------------

export const interestAxis = pgEnum('interest_axis', [
  'room',
  'style',
  'material',
  'colour_family',
  'category',
  'maker',
]);
export const interestSource = pgEnum('interest_source', [
  'chosen',
  'save',
  'like',
  'follow',
  'search',
]);

/** A member's "Not for me" list: removes named items from their own discovery reads only. */
export const studioHidden = pgTable(
  'studio_hidden',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    itemKind: text('item_kind').$type<'idea' | 'design' | 'post'>().notNull(),
    itemId: uuid('item_id').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemKind, t.itemId] })],
);

/** Chosen interests (materials and colour families in TC-6a; source `chosen`, weight 1). */
export const userInterests = pgTable(
  'user_interests',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    axis: interestAxis('axis').notNull(),
    key: text('key').notNull(),
    weight: real('weight').notNull().default(1),
    source: interestSource('source').notNull(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.axis, t.key, t.source] })],
);

/** A member's Studio choices (0038, TC-15, D-EV-03): "Real projects only", off by default. */
export const studioPreferences = pgTable('studio_preferences', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  realProjectsOnly: boolean('real_projects_only').notNull().default(false),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** The three professional drafting tools (0037, TB-11, D-TB-100). */
export const proTool = pgEnum('pro_tool', ['client_brief', 'quotation', 'client_update']);

/**
 * A professional's document in one conversation (0037, TB-11, D-TB-100): a draft visible to its author
 * only until it is sent as a `document` card, then locked.
 */
export const proDocuments = pgTable('pro_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id')
    .notNull()
    .references(() => conversations.id),
  authorUserId: uuid('author_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tool: proTool('tool').notNull(),
  version: integer('version').notNull().default(1),
  title: text('title').notNull(),
  body: jsonb('body').notNull(),
  aiRunId: uuid('ai_run_id').references(() => aiRuns.id, { onDelete: 'set null' }),
  madeWithAi: boolean('made_with_ai').notNull().default(false),
  figuresRemoved: boolean('figures_removed').notNull().default(false),
  replacesDocumentId: uuid('replaces_document_id'),
  sentMessageId: uuid('sent_message_id').references(() => messages.id, { onDelete: 'set null' }),
  sentAt: tstz('sent_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

/** A member's whole-home plan (migration 0039, D-PS-15); versions in `home_plan_versions`. */
/** A member's home project, the list above plans (migration 0048, BF-081 / DS-009). */
export const homeProjects = pgTable('home_projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  brief: jsonb('brief'),
  requirements: jsonb('requirements'),
  design: jsonb('design'),
  archivedAt: tstz('archived_at'),
  /** G-10 (0073): the cover and the list order. */
  coverFileId: uuid('cover_file_id').references(() => files.id, { onDelete: 'set null' }),
  lastActivityAt: tstz('last_activity_at').notNull().defaultNow(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

export const homePlans = pgTable('home_plans', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  /** BF-081 / DS-009 (0048): nullable in this release; every plan gets one through the API. */
  projectId: uuid('project_id').references(() => homeProjects.id, { onDelete: 'restrict' }),
  title: text('title').notNull(),
  currentVersion: integer('current_version').notNull().default(0),
  /** BF-081 / DS-011 (0049): an alternative names the plan and version it was started from. */
  basedOnPlanId: uuid('based_on_plan_id').references((): AnyPgColumn => homePlans.id, {
    onDelete: 'set null',
  }),
  basedOnVersion: integer('based_on_version'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

/** Append-only plan versions with the server's findings and status (migration 0039). */
export const homePlanVersions = pgTable('home_plan_versions', {
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  scene: jsonb('scene').notNull(),
  findings: jsonb('findings').notNull(),
  errors: integer('errors').notNull(),
  warnings: integer('warnings').notNull(),
  status: text('status').notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  /** BF-081 / DS-011 (0049): a note, what made the version, and the version a restore came from. */
  note: text('note'),
  kind: text('kind').notNull().default('save'),
  restoredFrom: integer('restored_from'),
  /** 0097 (W1.07): the locks in force when this version was written. */
  locks: jsonb('locks').notNull().default([]),
  /** 0098 (W1.08): the name of a checkpoint version (1 to 80 characters). */
  label: text('label'),
});

/** Drawing sheets made on the server by J-39 (migration 0043, DS-063, D-DS-252). */
export const planExports = pgTable('plan_exports', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  kind: text('kind').notNull().default('sheets'),
  requestedByUserId: uuid('requested_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('queued'),
  stage: text('stage').notNull().default('queued'),
  options: jsonb('options').notNull().default({}),
  progressDone: integer('progress_done').notNull().default(0),
  progressTotal: integer('progress_total').notNull().default(0),
  pageCount: integer('page_count'),
  byteSize: integer('byte_size'),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  failureReason: text('failure_reason'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  /** 0095 (W1.01): the output level printed on the file at issue time (1 to 5). */
  outputLevel: smallint('output_level'),
  /** 0109 (Scenario 2 W2.10): the drawing issue an a3_set prints (a3_set rows only). */
  issueId: uuid('issue_id').references(() => drawingIssues.id, { onDelete: 'set null' }),
});

/**
 * SI-003 (migration 0069): the confirm-geometry record of an uploaded plan. One row per plan: the
 * four user confirmations (`state`), the stored upload (`plan_input` file) when the plan came from
 * one, and who changed it last. Nothing is scored until every confirmation is made (D-SI-05).
 */
export const spatialCaptures = pgTable('spatial_captures', {
  planId: uuid('plan_id')
    .primaryKey()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  state: jsonb('state').notNull(),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  updatedByUserId: uuid('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Plan shares (migration 0053, BF-140 / DS-059): a view-only link or a conversation share. */
export const planShares = pgTable('plan_shares', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  tokenHash: text('token_hash'),
  conversationId: uuid('conversation_id').references(() => conversations.id, {
    onDelete: 'restrict',
  }),
  expiresAt: tstz('expires_at'),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  revokedAt: tstz('revoked_at'),
});

/** Plan members (migration 0053, BF-140 / DS-059): an invitation by phone to a role. */
export const planMembers = pgTable('plan_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  invitedPhoneHash: text('invited_phone_hash'),
  invitedPhoneLast4: text('invited_phone_last4'),
  role: text('role').notNull(),
  status: text('status').notNull().default('invited'),
  invitedBy: uuid('invited_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  respondedAt: tstz('responded_at'),
  removedAt: tstz('removed_at'),
});

/** Plan comment threads (migration 0054, BF-140 / DS-060). */
export const planThreads = pgTable('plan_threads', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  madeOnVersion: integer('made_on_version').notNull(),
  anchorKind: text('anchor_kind').notNull(),
  elementKind: text('element_kind'),
  elementId: text('element_id'),
  levelId: text('level_id'),
  xMm: integer('x_mm'),
  yMm: integer('y_mm'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  resolvedAt: tstz('resolved_at'),
  resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
  lastActivityAt: tstz('last_activity_at').notNull().defaultNow(),
});

/** Plan comments (migration 0054, BF-140 / DS-060); `body` is null once removed. */
export const planComments = pgTable('plan_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  threadId: uuid('thread_id')
    .notNull()
    .references(() => planThreads.id, { onDelete: 'cascade' }),
  authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
  body: text('body'),
  mentions: uuid('mentions')
    .array()
    .notNull()
    .default(sql`'{}'`),
  createdAt: tstz('created_at').notNull().defaultNow(),
  editedAt: tstz('edited_at'),
  deletedAt: tstz('deleted_at'),
  hiddenAt: tstz('hidden_at'),
});

/** Per person comment read state on a plan (migration 0054, BF-140 / DS-060). */
export const planCommentReads = pgTable(
  'plan_comment_reads',
  {
    planId: uuid('plan_id')
      .notNull()
      .references(() => homePlans.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadAt: tstz('last_read_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.planId, t.userId] })],
);

// ---------------------------------------------------------------------------------------------
// 0041 project record (Track A, Project Record Part 1, PR1.1; D-PR1-04)
// ---------------------------------------------------------------------------------------------

export const projectStatus = pgEnum('project_status', [
  'proposed',
  'active',
  'handover',
  'closed',
  'cancelled',
]);
export const projectEstimateStatus = pgEnum('project_estimate_status', [
  'draft',
  'sent',
  'accepted',
  'declined',
  'superseded',
  'withdrawn',
]);
export const projectLineKind = pgEnum('project_line_kind', [
  'item',
  'labour',
  'material',
  'service',
  'other',
]);
export const projectEventKind = pgEnum('project_event_kind', [
  'project_proposed',
  'estimate_sent',
  'estimate_accepted',
  'estimate_declined',
  'change_sent',
  'change_accepted',
  'project_cancelled',
  'project_updated',
  // 0115 (Scenario 2 W4.04): agreed milestones.
  'milestone_started',
  'milestone_submitted',
  'milestone_confirmed',
  'milestone_date_moved',
  'evidence_added',
  // 0117 (Scenario 2 W4.01): the snag list.
  'issue_raised',
  'issue_updated',
  'issue_fixed',
  'issue_accepted',
  'issue_reopened',
  'milestone_issue_raised',
  // 0120 (Scenario 2 W4.02): structured handover.
  'handover_requested',
  'handover_line_checked',
  'handover_withdrawn',
  'handover_returned',
  // 0122 (Scenario 2 W4.03): the homeowner accepted handover and the job closed.
  'project_closed',
]);

/**
 * One home job between the homeowner and the professional of one conversation (0041). The pair is checked
 * against the conversation by a trigger; at most one `proposed` or `active` project per conversation.
 */
export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id')
    .notNull()
    .references(() => conversations.id),
  homeownerUserId: uuid('homeowner_user_id')
    .notNull()
    .references(() => users.id),
  professionalId: uuid('professional_id')
    .notNull()
    .references(() => professionals.id),
  professionalName: text('professional_name'),
  title: text('title').notNull(),
  status: projectStatus('status').notNull().default('proposed'),
  designProjectId: uuid('design_project_id'),
  designVersion: integer('design_version'),
  boardId: uuid('board_id').references(() => boards.id, { onDelete: 'set null' }),
  /** W0.03 (0091): the homeowner's home project this job hangs from; SET NULL on erasure. */
  homeProjectId: uuid('home_project_id').references(() => homeProjects.id, {
    onDelete: 'set null',
  }),
  acceptedEstimateVersion: integer('accepted_estimate_version'),
  acceptedAt: tstz('accepted_at'),
  closedAt: tstz('closed_at'),
  cancelledAt: tstz('cancelled_at'),
  cancelReason: text('cancel_reason'),
  cancelCode: text('cancel_code'),
  createdByUserId: uuid('created_by_user_id')
    .notNull()
    .references(() => users.id),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  /** W4.02 (0121): when the professional asked for handover, and their care and warranty note. */
  handoverRequestedAt: tstz('handover_requested_at'),
  handoverNote: text('handover_note'),
});

/** Each version of a project's estimate (0041); frozen once it leaves draft. */
export const projectEstimates = pgTable(
  'project_estimates',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    status: projectEstimateStatus('status').notNull().default('draft'),
    paymentTerms: text('payment_terms').notNull().default(''),
    changeReason: text('change_reason'),
    gstMode: text('gst_mode'),
    gstRatePercent: numeric('gst_rate_percent', { precision: 4, scale: 2 }),
    subtotalPaise: bigint('subtotal_paise', { mode: 'number' }).notNull().default(0),
    gstPaise: bigint('gst_paise', { mode: 'number' }),
    totalPaise: bigint('total_paise', { mode: 'number' }).notNull().default(0),
    sentAt: tstz('sent_at'),
    decidedAt: tstz('decided_at'),
    decidedByUserId: uuid('decided_by_user_id').references(() => users.id),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.version] })],
);

/** The lines of one estimate version (0041); `line_key` is stable across versions. */
export const projectEstimateLines = pgTable(
  'project_estimate_lines',
  {
    projectId: uuid('project_id').notNull(),
    version: integer('version').notNull(),
    lineNo: integer('line_no').notNull(),
    lineKey: uuid('line_key').notNull().defaultRandom(),
    room: text('room'),
    kind: projectLineKind('kind').notNull().default('item'),
    label: text('label').notNull(),
    quantity: numeric('quantity', { precision: 12, scale: 2 }).notNull(),
    unit: text('unit').notNull(),
    ratePaise: bigint('rate_paise', { mode: 'number' }).notNull(),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    spec: jsonb('spec'),
    source: jsonb('source'),
    /** 0114 (Scenario 2 W3.06): generated from a plan source (the BOQ line id and plan version). */
    sourceRef: text('source_ref').generatedAlwaysAs(
      sql`CASE WHEN source->>'kind' = 'plan' THEN source->>'boq_line_id' END`,
    ),
    sourcePlanVersion: integer('source_plan_version').generatedAlwaysAs(
      sql`CASE WHEN source->>'kind' = 'plan' THEN (source->>'plan_version')::integer END`,
    ),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.version, t.lineNo] })],
);

/** Append-only project history (0041); the API may only read and insert. */
export const projectEvents = pgTable('project_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  kind: projectEventKind('kind').notNull(),
  actorUserId: uuid('actor_user_id').references(() => users.id),
  payload: jsonb('payload').notNull().default({}),
  messageId: uuid('message_id').references(() => messages.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** EC-007 (0044): a member's recently viewed Ideas (newest 50 kept; cleared on request). */
export const ideaViews = pgTable(
  'idea_views',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    portfolioImageId: uuid('portfolio_image_id')
      .notNull()
      .references(() => portfolioImages.id, { onDelete: 'cascade' }),
    viewedAt: tstz('viewed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.portfolioImageId] })],
);

/** EC-008 (0045): a room is up to 5 photos, one the main view; saved without AI (D-EC-0801). */
export const roomPhotoSets = pgTable('room_photo_sets', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  readingRunId: uuid('reading_run_id').references(() => aiRuns.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

/** EC-008 (0045): the photos of a set, in order; `checks` holds the server's no-AI checks. */
export const roomPhotoSetFiles = pgTable(
  'room_photo_set_files',
  {
    setId: uuid('set_id')
      .notNull()
      .references(() => roomPhotoSets.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    position: smallint('position').notNull(),
    isMain: boolean('is_main').notNull().default(false),
    checks: jsonb('checks').notNull().default({}),
    addedAt: tstz('added_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.setId, t.fileId] })],
);

/** EC-008 (0045): what a room reading saw beyond `ai_runs.output`, and the person's corrections. */
export const roomFindings = pgTable('room_findings', {
  runId: uuid('run_id')
    .primaryKey()
    .references(() => aiRuns.id, { onDelete: 'cascade' }),
  details: jsonb('details').notNull(),
  userEdits: jsonb('user_edits').notNull().default({}),
  provenance: jsonb('provenance').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  /** ARD 03A (0067): room reading v3, filled by P05. */
  analysis: jsonb('analysis'),
  analysisVersion: smallint('analysis_version'),
});

/** One AI room redesign run, its design project and version, and the kept variation (0046, D-EC-0901). */
export const roomRedesigns = pgTable('room_redesigns', {
  runId: uuid('run_id')
    .primaryKey()
    .references(() => aiRuns.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  baseVersion: integer('base_version').notNull(),
  setId: uuid('set_id').references(() => roomPhotoSets.id, { onDelete: 'set null' }),
  sourceFileId: uuid('source_file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'restrict' }),
  request: jsonb('request').notNull(),
  savedFileId: uuid('saved_file_id').references(() => files.id, { onDelete: 'set null' }),
  savedAt: tstz('saved_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** EC-011 (0047): one image in a design project's redesign timeline; never overwritten. */
export const redesignVersions = pgTable('redesign_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  number: integer('number').notNull(),
  kind: text('kind').notNull(),
  fileId: uuid('file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'restrict' }),
  originalFileId: uuid('original_file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'restrict' }),
  madeWithAi: boolean('made_with_ai').notNull(),
  runId: uuid('run_id').references(() => aiRuns.id, { onDelete: 'set null' }),
  sourceVersionId: uuid('source_version_id').references((): AnyPgColumn => redesignVersions.id, {
    onDelete: 'set null',
  }),
  note: text('note'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  noteUpdatedAt: tstz('note_updated_at'),
  /** ARD 03A (0067): the edit that made an `ai_edit` version, the spec, and the member's name for it. */
  editId: uuid('edit_id'),
  specId: uuid('spec_id'),
  label: text('label'),
});

/** EC-018 (0065): one redesign version shared as an expiring link or into one conversation. */
export const redesignShares = pgTable('redesign_shares', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  versionId: uuid('version_id')
    .notNull()
    .references(() => redesignVersions.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  tokenHash: text('token_hash'),
  conversationId: uuid('conversation_id').references(() => conversations.id, {
    onDelete: 'restrict',
  }),
  expiresAt: tstz('expires_at'),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  revokedAt: tstz('revoked_at'),
});

/** EC-018 (0065): a step on a homeowner's project checklist (EC-J-06); dates only as typed. */
export const homeProjectSteps = pgTable('home_project_steps', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => homeProjects.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  title: text('title').notNull(),
  who: text('who'),
  dueOn: date('due_on'),
  doneAt: tstz('done_at'),
  doneBy: uuid('done_by').references(() => users.id, { onDelete: 'set null' }),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------------------------
// 0050 product catalogue (BF-092 / DS-032) and 0051 finish maps (DS-033)
// ---------------------------------------------------------------------------------------------

/** A maker or brand; `source_id` is the content source holding the agreement (null for demo). */
export const catalogueMakers = pgTable('catalogue_makers', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  sourceId: uuid('source_id').references(() => contentSources.id, { onDelete: 'restrict' }),
  status: text('status').notNull().default('active'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const catalogueProducts = pgTable('catalogue_products', {
  id: uuid('id').primaryKey().defaultRandom(),
  makerId: uuid('maker_id')
    .notNull()
    .references(() => catalogueMakers.id, { onDelete: 'restrict' }),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  styles: text('styles')
    .array()
    .notNull()
    .default(sql`'{}'`),
  status: text('status').notNull().default('active'),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  // EC-004 (0059): source, supplier, review and history.
  sourceId: uuid('source_id').references((): AnyPgColumn => catalogueSources.id, {
    onDelete: 'restrict',
  }),
  supplierId: uuid('supplier_id').references((): AnyPgColumn => catalogueSuppliers.id, {
    onDelete: 'restrict',
  }),
  description: text('description'),
  reviewState: text('review_state').notNull().default('in_review'),
  reviewNote: text('review_note'),
  reviewedAt: tstz('reviewed_at'),
  reviewedByStaff: uuid('reviewed_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  version: integer('version').notNull().default(1),
  mergedIntoId: uuid('merged_into_id').references((): AnyPgColumn => catalogueProducts.id, {
    onDelete: 'set null',
  }),
  // EC-006 (0061): search tags from the fixed lists (D-EC-0603).
  materials: text('materials')
    .array()
    .notNull()
    .default(sql`'{}'`),
  colours: text('colours')
    .array()
    .notNull()
    .default(sql`'{}'`),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** One size of a product with where the size came from (`manufacturer_confirmed` needs evidence). */
export const catalogueVariants = pgTable('catalogue_variants', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id')
    .notNull()
    .references(() => catalogueProducts.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  label: text('label').notNull(),
  widthMm: integer('width_mm').notNull(),
  depthMm: integer('depth_mm').notNull(),
  heightMm: integer('height_mm').notNull(),
  frontAccess: text('front_access').notNull(),
  sizeProvenance: text('size_provenance').notNull(),
  sizeEvidenceRef: text('size_evidence_ref'),
  legacyLibraryId: text('legacy_library_id').unique(),
  sourceNote: text('source_note'),
  makerSku: text('maker_sku'),
  gtin: text('gtin'),
  status: text('status').notNull().default('active'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** A finish (material); 0051 adds the surface and rendering properties. */
export const catalogueFinishes = pgTable('catalogue_finishes', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  label: text('label').notNull(),
  family: text('family').notNull(),
  tone: text('tone').notNull(),
  swatchHex: text('swatch_hex').notNull(),
  tagSlug: text('tag_slug'),
  verification: text('verification').notNull().default('demo_template'),
  surfaces: text('surfaces')
    .array()
    .notNull()
    .default(sql`'{furniture}'`),
  tileWidthMm: integer('tile_width_mm'),
  tileHeightMm: integer('tile_height_mm'),
  roughness: real('roughness'),
  metalness: real('metalness'),
  sheen: text('sheen'),
  finishNote: text('finish_note'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const catalogueVariantFinishes = pgTable(
  'catalogue_variant_finishes',
  {
    variantId: uuid('variant_id')
      .notNull()
      .references(() => catalogueVariants.id, { onDelete: 'cascade' }),
    finishId: uuid('finish_id')
      .notNull()
      .references(() => catalogueFinishes.id, { onDelete: 'restrict' }),
    isDefault: boolean('is_default').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.variantId, t.finishId] })],
);

export const catalogueImportRuns = pgTable('catalogue_import_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'set null' }),
  kind: text('kind').notNull(),
  dryRun: boolean('dry_run').notNull(),
  contentSha256: text('content_sha256').notNull(),
  rowsTotal: integer('rows_total').notNull(),
  rowsOk: integer('rows_ok').notNull(),
  rowsFailed: integer('rows_failed').notNull(),
  errors: jsonb('errors').notNull().default([]),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** A price as seen, append-only and staff-only before SD-12 (D-BF-0920). */
export const cataloguePrices = pgTable('catalogue_prices', {
  id: uuid('id').primaryKey().defaultRandom(),
  variantId: uuid('variant_id')
    .notNull()
    .references(() => catalogueVariants.id, { onDelete: 'cascade' }),
  amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
  currency: text('currency').notNull().default('INR'),
  city: text('city').notNull(),
  observedOn: date('observed_on').notNull(),
  source: text('source').notNull(),
  sourceRef: text('source_ref'),
  priceType: text('price_type').notNull(),
  importRunId: uuid('import_run_id').references(() => catalogueImportRuns.id, {
    onDelete: 'set null',
  }),
  sourceId: uuid('source_id').references((): AnyPgColumn => catalogueSources.id, {
    onDelete: 'restrict',
  }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  /** EC-005 (0060): the import the price came from. */
  ingestJobId: uuid('ingest_job_id').references((): AnyPgColumn => catalogueIngestJobs.id, {
    onDelete: 'set null',
  }),
});

export const catalogueAvailability = pgTable(
  'catalogue_availability',
  {
    variantId: uuid('variant_id')
      .notNull()
      .references(() => catalogueVariants.id, { onDelete: 'cascade' }),
    city: text('city').notNull(),
    status: text('status').notNull(),
    asOf: date('as_of').notNull(),
    source: text('source').notNull(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.variantId, t.city] })],
);

/** A texture map of a finish (0051, DS-033): a library file under a licence. */
export const catalogueFinishMaps = pgTable(
  'catalogue_finish_maps',
  {
    finishId: uuid('finish_id')
      .notNull()
      .references(() => catalogueFinishes.id, { onDelete: 'cascade' }),
    map: text('map').notNull(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    licenceId: uuid('licence_id')
      .notNull()
      .references(() => contentLicences.id, { onDelete: 'restrict' }),
    widthPx: integer('width_px').notNull(),
    heightPx: integer('height_px').notNull(),
    colourSpace: text('colour_space').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.finishId, t.map] })],
);

// EC-004 (0059): supplier organisations, sources, permission records, history, images, 3D slots.

/** A supplier organisation, onboarded by staff (D-EC-06); contact columns are staff data. */
export const catalogueSuppliers = pgTable('catalogue_suppliers', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  legalName: text('legal_name'),
  city: text('city'),
  contactName: text('contact_name'),
  contactPhone: text('contact_phone'),
  contactEmail: text('contact_email'),
  status: text('status').notNull().default('onboarding'),
  verifiedAt: tstz('verified_at'),
  verifiedByStaff: uuid('verified_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  notes: text('notes'),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  // EC-017 (0064): the public profile, a proposed change waiting for staff, the supplier's own page.
  about: text('about'),
  serviceAreas: text('service_areas').array().notNull().default([]),
  deliveryNotes: text('delivery_notes'),
  publicUrl: text('public_url'),
  publicUrlSetAt: tstz('public_url_set_at'),
  publicUrlSetByStaff: uuid('public_url_set_by_staff').references(() => staff.id, {
    onDelete: 'set null',
  }),
  profileDraft: jsonb('profile_draft'),
  profileDraftAt: tstz('profile_draft_at'),
  profileDraftBy: uuid('profile_draft_by').references(() => users.id, { onDelete: 'set null' }),
  profileNote: text('profile_note'),
  profilePublishedAt: tstz('profile_published_at'),
});

/** Where a product record comes from (D-EC-05). */
export const catalogueSources = pgTable('catalogue_sources', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  supplierId: uuid('supplier_id').references(() => catalogueSuppliers.id, {
    onDelete: 'restrict',
  }),
  makerId: uuid('maker_id').references(() => catalogueMakers.id, { onDelete: 'restrict' }),
  status: text('status').notNull().default('active'),
  notes: text('notes'),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  /** EC-005 (0060): the only web address the server may fetch from for this source (https). */
  fetchBaseUrl: text('fetch_base_url'),
  fetchPerHour: integer('fetch_per_hour').notNull().default(60),
});

/** The written-permission record of a source; revoked, never edited or deleted. */
export const catalogueSourcePermissions = pgTable('catalogue_source_permissions', {
  id: uuid('id').primaryKey().defaultRandom(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => catalogueSources.id, { onDelete: 'restrict' }),
  grantedByName: text('granted_by_name').notNull(),
  grantedByRole: text('granted_by_role'),
  grantedOn: date('granted_on').notNull(),
  evidenceRef: text('evidence_ref').notNull(),
  evidenceFileId: uuid('evidence_file_id').references(() => files.id, { onDelete: 'restrict' }),
  allowDisplay: boolean('allow_display').notNull(),
  allowDownload: boolean('allow_download').notNull(),
  allowTransform: boolean('allow_transform').notNull(),
  allowCommercial: boolean('allow_commercial').notNull(),
  allowAiTraining: boolean('allow_ai_training').notNull().default(false),
  /** EC-005 (0060): the server may fetch the supplier's feed and photos from `fetch_base_url`. */
  allowServerFetch: boolean('allow_server_fetch').notNull().default(false),
  /** 0094 (W0.06): redistribution, false until a permission says so. */
  allowRedistribution: boolean('allow_redistribution').notNull().default(false),
  attributionText: text('attribution_text'),
  expiresOn: date('expires_on'),
  removalTerms: text('removal_terms'),
  recordedByStaff: uuid('recorded_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  revokedAt: tstz('revoked_at'),
  revokedByStaff: uuid('revoked_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  revokedReason: text('revoked_reason'),
});

/** A product's history: every change, review, merge, retire and restore (append-only). */
export const catalogueProductEvents = pgTable('catalogue_product_events', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  productId: uuid('product_id')
    .notNull()
    .references(() => catalogueProducts.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  kind: text('kind').notNull(),
  staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'set null' }),
  reason: text('reason'),
  changes: jsonb('changes').notNull().default({}),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** A product image under its source's permission. */
export const catalogueProductImages = pgTable('catalogue_product_images', {
  id: uuid('id').primaryKey().defaultRandom(),
  productId: uuid('product_id')
    .notNull()
    .references(() => catalogueProducts.id, { onDelete: 'cascade' }),
  fileId: uuid('file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'restrict' }),
  permissionId: uuid('permission_id')
    .notNull()
    .references(() => catalogueSourcePermissions.id, { onDelete: 'restrict' }),
  altText: text('alt_text').notNull(),
  position: smallint('position').notNull().default(0),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** A filled 3D or plan-symbol slot of a variant. */
export const catalogueVariantAssets = pgTable(
  'catalogue_variant_assets',
  {
    variantId: uuid('variant_id')
      .notNull()
      .references(() => catalogueVariants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => catalogueSourcePermissions.id, { onDelete: 'restrict' }),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.variantId, t.kind] })],
);

/** EC-005 (0060): one catalogue import (a supplier sheet or a permitted feed). */
export const catalogueIngestJobs = pgTable('catalogue_ingest_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => catalogueSources.id, { onDelete: 'restrict' }),
  kind: text('kind').notNull(),
  format: text('format'),
  fileName: text('file_name'),
  feedUrl: text('feed_url'),
  contentSha256: text('content_sha256'),
  payload: bytea('payload'),
  mapping: jsonb('mapping').notNull().default({}),
  priceCity: text('price_city'),
  priceObservedOn: date('price_observed_on'),
  dryRun: boolean('dry_run').notNull().default(false),
  status: text('status').notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
  headers: text('headers').array().notNull().default([]),
  rowsTotal: integer('rows_total').notNull().default(0),
  rowsOk: integer('rows_ok').notNull().default(0),
  rowsWarned: integer('rows_warned').notNull().default(0),
  rowsFailed: integer('rows_failed').notNull().default(0),
  rowsDuplicate: integer('rows_duplicate').notNull().default(0),
  productsCreated: integer('products_created').notNull().default(0),
  variantsCreated: integer('variants_created').notNull().default(0),
  pricesAdded: integer('prices_added').notNull().default(0),
  errorCode: text('error_code'),
  errorDetail: text('error_detail'),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  reason: text('reason').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  // EC-017 (0064): a sheet a supplier member uploaded (D-EC-1704).
  createdByMember: uuid('created_by_member').references(() => catalogueSupplierMembers.id, {
    onDelete: 'set null',
  }),
  startedAt: tstz('started_at'),
  finishedAt: tstz('finished_at'),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** EC-005: the per-row report of an import. */
export const catalogueIngestRows = pgTable(
  'catalogue_ingest_rows',
  {
    jobId: uuid('job_id')
      .notNull()
      .references(() => catalogueIngestJobs.id, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    outcome: text('outcome').notNull(),
    productId: uuid('product_id').references(() => catalogueProducts.id, { onDelete: 'set null' }),
    matchedProductId: uuid('matched_product_id').references(() => catalogueProducts.id, {
      onDelete: 'set null',
    }),
    productName: text('product_name'),
    messages: jsonb('messages').notNull().default([]),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.rowNo] })],
);

/** EC-005: each product photo address an import found, and what happened to it. */
export const catalogueIngestImages = pgTable('catalogue_ingest_images', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobId: uuid('job_id')
    .notNull()
    .references(() => catalogueIngestJobs.id, { onDelete: 'cascade' }),
  rowNo: integer('row_no').notNull(),
  productId: uuid('product_id').references(() => catalogueProducts.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  status: text('status').notNull(),
  reason: text('reason'),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  permissionId: uuid('permission_id').references(() => catalogueSourcePermissions.id, {
    onDelete: 'restrict',
  }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** EC-005: one server fetch for a source (the per-hour limit counts these). */
export const catalogueSourceFetches = pgTable('catalogue_source_fetches', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => catalogueSources.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').references(() => catalogueIngestJobs.id, { onDelete: 'set null' }),
  kind: text('kind').notNull(),
  ok: boolean('ok').notNull(),
  httpStatus: integer('http_status'),
  fetchedAt: tstz('fetched_at').notNull().defaultNow(),
});

/** EC-005: where each field of a product or size came from. */
export const catalogueFieldProvenance = pgTable('catalogue_field_provenance', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  productId: uuid('product_id')
    .notNull()
    .references(() => catalogueProducts.id, { onDelete: 'cascade' }),
  variantId: uuid('variant_id').references(() => catalogueVariants.id, { onDelete: 'cascade' }),
  field: text('field').notNull(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => catalogueSources.id, { onDelete: 'restrict' }),
  jobId: uuid('job_id').references(() => catalogueIngestJobs.id, { onDelete: 'set null' }),
  rowNo: integer('row_no'),
  sourceColumn: text('source_column'),
  rawValue: text('raw_value'),
  how: text('how').notNull(),
  recordedAt: tstz('recorded_at').notNull().defaultNow(),
});

/** EC-012 stage 1 = DS-037 (0052): a plan room opened in the room designer; nothing syncs. */
export const planRoomLinks = pgTable('plan_room_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  planRoomId: text('plan_room_id').notNull(),
  designProjectId: uuid('design_project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  linkedPlanVersion: integer('linked_plan_version').notNull(),
  linkedDesignVersion: integer('linked_design_version').notNull(),
  reviewedPlanVersion: integer('reviewed_plan_version').notNull(),
  reviewedDesignVersion: integer('reviewed_design_version').notNull(),
  base: jsonb('base').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});
// BF-131 running DS-058 (0056): rate cards, estimate bands and vendor quote links. SD-12 B, staged.

/** A dated rate card from one source for one city (0056). Frozen once it leaves draft. */
export const rateCards = pgTable('rate_cards', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  sourceKind: text('source_kind').notNull(),
  sourceName: text('source_name').notNull(),
  sourceUrl: text('source_url').notNull(),
  edition: text('edition').notNull(),
  citySlug: text('city_slug').notNull(),
  effectiveDate: date('effective_date').notNull(),
  retrievedOn: date('retrieved_on').notNull(),
  reviewBy: date('review_by').notNull(),
  bandMethod: text('band_method').notNull(),
  licenceNote: text('licence_note').notNull(),
  status: text('status').notNull().default('draft'),
  enteredByStaffId: uuid('entered_by_staff_id').references(() => staff.id, {
    onDelete: 'set null',
  }),
  publishedByStaffId: uuid('published_by_staff_id').references(() => staff.id, {
    onDelete: 'set null',
  }),
  publishedAt: tstz('published_at'),
  withdrawnByStaffId: uuid('withdrawn_by_staff_id').references(() => staff.id, {
    onDelete: 'set null',
  }),
  withdrawnAt: tstz('withdrawn_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** One rate on a card, low and high in paise (0055). */
export const rateCardItems = pgTable('rate_card_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  cardId: uuid('card_id')
    .notNull()
    .references(() => rateCards.id, { onDelete: 'cascade' }),
  itemCode: text('item_code').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  unit: text('unit').notNull(),
  budgetBand: text('budget_band'),
  lowPaise: bigint('low_paise', { mode: 'number' }).notNull(),
  highPaise: bigint('high_paise', { mode: 'number' }).notNull(),
  notes: text('notes').notNull().default(''),
});

/** A professional's sent quotation linked to a plan version, with its snapshot (0055). */
export const planQuotes = pgTable('plan_quotes', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  planVersion: integer('plan_version').notNull(),
  proDocumentId: uuid('pro_document_id').references(() => proDocuments.id, {
    onDelete: 'set null',
  }),
  proDocumentVersion: integer('pro_document_version').notNull(),
  conversationId: uuid('conversation_id')
    .notNull()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  // W0.02 (0090): RESTRICT, so a raw delete cannot erase the homeowner's copy.
  professionalId: uuid('professional_id')
    .notNull()
    .references(() => professionals.id, { onDelete: 'restrict' }),
  professionalNameSnapshot: text('professional_name_snapshot').notNull(),
  titleSnapshot: text('title_snapshot').notNull(),
  bodySnapshot: jsonb('body_snapshot').notNull(),
  totalsSnapshot: jsonb('totals_snapshot').notNull(),
  madeWithAi: boolean('made_with_ai').notNull().default(false),
  figuresRemoved: boolean('figures_removed').notNull().default(false),
  snapshotHash: text('snapshot_hash').notNull(),
  status: text('status').notNull().default('linked'),
  linkedByUserId: uuid('linked_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  /** W0.02 (0090): the linker's name when linked; J-10 replaces it on erasure. */
  linkedByNameSnapshot: text('linked_by_name_snapshot'),
  acceptedAt: tstz('accepted_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Append-only history of accepting and withdrawing a quote (0055). */
export const planQuoteAcceptances = pgTable('plan_quote_acceptances', {
  id: uuid('id').primaryKey().defaultRandom(),
  quoteId: uuid('quote_id')
    .notNull()
    .references(() => planQuotes.id, { onDelete: 'cascade' }),
  action: text('action').notNull(),
  byUserId: uuid('by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  at: tstz('at').notNull().defaultNow(),
  wordingVersion: text('wording_version').notNull(),
  wording: text('wording').notNull().default(''),
  snapshotHash: text('snapshot_hash').notNull(),
  /** W0.02 (0090): the member's name when recorded; J-10 replaces it on erasure. */
  byNameSnapshot: text('by_name_snapshot'),
});

/** BF-141 / DS-054 (0057): a professional review of one plan version; written by the review service only. */
export const planReviews = pgTable('plan_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id),
  reviewerUserId: uuid('reviewer_user_id').references(() => users.id, { onDelete: 'set null' }),
  reviewerProfessionalId: uuid('reviewer_professional_id').references(() => professionals.id, {
    onDelete: 'set null',
  }),
  status: text('status').notNull().default('requested'),
  scope: text('scope').array().notNull(),
  requestNote: text('request_note'),
  reviewerNameSnapshot: text('reviewer_name_snapshot').notNull(),
  registrationBody: text('registration_body'),
  registrationNoSnapshot: text('registration_no_snapshot'),
  registrationCheckedAt: tstz('registration_checked_at'),
  geometryFingerprint: text('geometry_fingerprint').notNull(),
  outcome: text('outcome'),
  summary: text('summary'),
  declineReason: text('decline_reason'),
  requestedAt: tstz('requested_at').notNull().defaultNow(),
  respondedAt: tstz('responded_at'),
  submittedAt: tstz('submitted_at'),
  withdrawnAt: tstz('withdrawn_at'),
  removedByOwnerAt: tstz('removed_by_owner_at'),
  requestExpiresAt: tstz('request_expires_at').notNull(),
  reviewExpiresAt: tstz('review_expires_at'),
});

/** BF-141 / DS-054 (0057): a reviewer's comment pinned to a finding key, an element or a point. */
export const planReviewComments = pgTable('plan_review_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  reviewId: uuid('review_id')
    .notNull()
    .references(() => planReviews.id, { onDelete: 'cascade' }),
  authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
  findingKey: text('finding_key'),
  elementId: text('element_id'),
  levelId: text('level_id'),
  xMm: integer('x_mm'),
  yMm: integer('y_mm'),
  body: text('body').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

/** BF-141 / DS-055 (0058): a site visit for one plan version. */
export const siteVisits = pgTable('site_visits', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id),
  visitorUserId: uuid('visitor_user_id').references(() => users.id, { onDelete: 'set null' }),
  visitorProfessionalId: uuid('visitor_professional_id').references(() => professionals.id, {
    onDelete: 'set null',
  }),
  reviewId: uuid('review_id').references(() => planReviews.id, { onDelete: 'set null' }),
  visitorNameSnapshot: text('visitor_name_snapshot').notNull(),
  requestNote: text('request_note'),
  status: text('status').notNull().default('requested'),
  requestedAt: tstz('requested_at').notNull().defaultNow(),
  startedAt: tstz('started_at'),
  submittedAt: tstz('submitted_at'),
  withdrawnAt: tstz('withdrawn_at'),
  expiresAt: tstz('expires_at').notNull(),
  resultVersion: integer('result_version'),
  toleranceMm: integer('tolerance_mm'),
});

/** BF-141 / DS-055 (0058): one measured length on a visit. */
export const siteMeasurements = pgTable('site_measurements', {
  id: uuid('id').primaryKey().defaultRandom(),
  visitId: uuid('visit_id')
    .notNull()
    .references(() => siteVisits.id, { onDelete: 'cascade' }),
  elementKind: text('element_kind').notNull().default('wall'),
  elementId: text('element_id').notNull(),
  drawnMm: integer('drawn_mm').notNull(),
  measuredMm: integer('measured_mm').notNull(),
  note: text('note'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** BF-141 / DS-055 (0058): the photos of a measurement (`site_photo` files). */
export const siteMeasurementPhotos = pgTable(
  'site_measurement_photos',
  {
    measurementId: uuid('measurement_id')
      .notNull()
      .references(() => siteMeasurements.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.measurementId, t.fileId] })],
);

/** BF-141 / DS-055 (0058): two-party execution approval of one exact version. */
export const executionApprovals = pgTable('execution_approvals', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id),
  ownerNameSnapshot: text('owner_name_snapshot').notNull(),
  ownerApprovedAt: tstz('owner_approved_at'),
  reviewerUserId: uuid('reviewer_user_id').references(() => users.id, { onDelete: 'set null' }),
  reviewerReviewId: uuid('reviewer_review_id').references(() => planReviews.id, {
    onDelete: 'set null',
  }),
  reviewerNameSnapshot: text('reviewer_name_snapshot').notNull(),
  reviewerApprovedAt: tstz('reviewer_approved_at'),
  wordingVersion: text('wording_version').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  completedAt: tstz('completed_at'),
  withdrawnAt: tstz('withdrawn_at'),
  withdrawnBy: uuid('withdrawn_by').references(() => users.id, { onDelete: 'set null' }),
});

// ---------------------------------------------------------------------------------------------
// EC-010 (0062) product-aware redesign
// ---------------------------------------------------------------------------------------------

/** The room and categories products were matched for on one redesign (D-EC-1001). */
export const roomRedesignMatches = pgTable('room_redesign_matches', {
  runId: uuid('run_id')
    .primaryKey()
    .references(() => roomRedesigns.runId, { onDelete: 'cascade' }),
  room: text('room'),
  categories: text('categories').array().notNull().default([]),
  colour: text('colour'),
  material: text('material'),
  maxWidthMm: integer('max_width_mm'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** A product chosen for a redesign, and the photo of it sent to the model, if any (D-EC-1002). */
export const roomRedesignProducts = pgTable(
  'room_redesign_products',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => roomRedesigns.runId, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => catalogueProducts.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    position: smallint('position').notNull(),
    imageFileId: uuid('image_file_id').references(() => files.id, { onDelete: 'set null' }),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.productId] })],
);

// ---------------------------------------------------------------------------------------------
// EC-011a (0063) design exports
// ---------------------------------------------------------------------------------------------

/** A PNG of a redesign version with the "Made with AI" mark, made by J-41 (D-EC-11A01). */
export const redesignExports = pgTable('redesign_exports', {
  id: uuid('id').primaryKey().defaultRandom(),
  versionId: uuid('version_id')
    .notNull()
    .references(() => redesignVersions.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  requestedByUserId: uuid('requested_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull().default('image'),
  status: text('status').notNull().default('queued'),
  stage: text('stage').notNull().default('queued'),
  width: integer('width'),
  height: integer('height'),
  byteSize: integer('byte_size'),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  failureReason: text('failure_reason'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  /** 0095 (W1.01): the output level printed on the file at issue time (1 to 5). */
  outputLevel: smallint('output_level'),
  /** 0105 (AI3-08): the design specification a `spec_pdf` export prints (null for other kinds). */
  spec: jsonb('spec').$type<Record<string, unknown>>(),
});

// ---------------------------------------------------------------------------------------------
// EC-017 (0064) supplier portal
// ---------------------------------------------------------------------------------------------

/** A person of a supplier organisation, added by staff by phone number (D-EC-1702). */
export const catalogueSupplierMembers = pgTable('catalogue_supplier_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => catalogueSuppliers.id, { onDelete: 'restrict' }),
  phone: text('phone'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  role: text('role').notNull().default('member'),
  status: text('status').notNull().default('invited'),
  addedByStaff: uuid('added_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  linkedAt: tstz('linked_at'),
  removedAt: tstz('removed_at'),
  removedByStaff: uuid('removed_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  removedReason: text('removed_reason'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** "Ask the supplier": a member's question about a product, with their consent (D-EC-1707). */
export const catalogueSupplierEnquiries = pgTable('catalogue_supplier_enquiries', {
  id: uuid('id').primaryKey().defaultRandom(),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => catalogueSuppliers.id, { onDelete: 'restrict' }),
  productId: uuid('product_id').references(() => catalogueProducts.id, { onDelete: 'set null' }),
  productNameSnapshot: text('product_name_snapshot').notNull(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('open'),
  consentAt: tstz('consent_at').notNull(),
  consentVersion: text('consent_version').notNull(),
  memberLastReadAt: tstz('member_last_read_at'),
  supplierLastReadAt: tstz('supplier_last_read_at'),
  lastMessageAt: tstz('last_message_at').notNull().defaultNow(),
  closedAt: tstz('closed_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const catalogueSupplierEnquiryMessages = pgTable('catalogue_supplier_enquiry_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  enquiryId: uuid('enquiry_id')
    .notNull()
    .references(() => catalogueSupplierEnquiries.id, { onDelete: 'cascade' }),
  sender: text('sender').notNull(),
  senderUserId: uuid('sender_user_id').references(() => users.id, { onDelete: 'set null' }),
  body: text('body').notNull(),
  clientMsgId: uuid('client_msg_id').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------------------------
// 0067 AI Room Design Engine (ARD prompt 03A, TATVA-DOCS/AI-ROOM-DESIGN-ENGINE)
// ---------------------------------------------------------------------------------------------

/** The structured design spec a generation was compiled from (P06). */
export const workspaceSpecs = pgTable('workspace_specs', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  spec: jsonb('spec').notNull(),
  compilerVersion: text('compiler_version').notNull(),
  promptVersion: text('prompt_version').notNull(),
  instructionHash: text('instruction_hash'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** A member's reference picture with its role (P08). */
export const workspaceReferences = pgTable('workspace_references', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  fileId: uuid('file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'restrict' }),
  role: text('role').notNull(),
  analysisRunId: uuid('analysis_run_id').references(() => aiRuns.id, { onDelete: 'set null' }),
  analysis: jsonb('analysis'),
  analysisStatus: text('analysis_status').notNull().default('pending'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

/** One region or whole-image edit of a version (P09). */
export const workspaceEdits = pgTable('workspace_edits', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  baseVersionId: uuid('base_version_id')
    .notNull()
    .references(() => redesignVersions.id, { onDelete: 'restrict' }),
  maskFileId: uuid('mask_file_id').references(() => files.id, { onDelete: 'restrict' }),
  selection: jsonb('selection').notNull().default({}),
  kind: text('kind').notNull(),
  scope: text('scope').notNull(),
  failureCode: text('failure_code'),
  instruction: text('instruction').notNull(),
  runId: uuid('run_id').references(() => aiRuns.id, { onDelete: 'set null' }),
  resultVersionId: uuid('result_version_id').references(() => redesignVersions.id, {
    onDelete: 'set null',
  }),
  status: text('status').notNull().default('queued'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** One chat turn in a workspace project (P10). */
export const workspaceTurns = pgTable('workspace_turns', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  text: text('text').notNull(),
  intent: jsonb('intent'),
  plannedChanges: jsonb('planned_changes'),
  action: jsonb('action'),
  status: text('status').notNull().default('planned'),
  runId: uuid('run_id').references(() => aiRuns.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** A staff rating of one pair in an image evaluation run (P12). */
export const aiEvalRatings = pgTable('ai_eval_ratings', {
  id: uuid('id').primaryKey().defaultRandom(),
  evalRunId: uuid('eval_run_id')
    .notNull()
    .references(() => aiEvalRuns.id, { onDelete: 'cascade' }),
  caseId: text('case_id').notNull(),
  pairKey: text('pair_key').notNull(),
  leftRef: text('left_ref').notNull(),
  rightRef: text('right_ref').notNull(),
  raterStaffId: uuid('rater_staff_id')
    .notNull()
    .references(() => staff.id),
  choice: text('choice').notNull(),
  scores: jsonb('scores').notNull().default({}),
  failures: text('failures').array().notNull().default([]),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** One step of a J-30 run with its latency and outcome (P13 builds the staff view). */
export const aiRunEvents = pgTable('ai_run_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  runId: uuid('run_id')
    .notNull()
    .references(() => aiRuns.id, { onDelete: 'cascade' }),
  step: text('step').notNull(),
  startedAt: tstz('started_at').notNull(),
  finishedAt: tstz('finished_at'),
  outcome: text('outcome'),
  provider: text('provider'),
  latencyMs: integer('latency_ms'),
  detail: jsonb('detail').notNull().default({}),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------------------------
// 0071 collections (G-05, D-G-02): staff-owned, no member data; reads go through the
// `collection_items_visible` view (one rights rule, library items through their Studio design).
// ---------------------------------------------------------------------------------------------

/** A browse node: `kind` is the 07 family; bridges to tags, styles and Studio groups are optional. */
export const taxonomyNodes = pgTable('taxonomy_nodes', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  slug: text('slug').notNull(),
  parentId: uuid('parent_id').references((): AnyPgColumn => taxonomyNodes.id, {
    onDelete: 'restrict',
  }),
  title: text('title').notNull(),
  description: text('description'),
  seoTitle: text('seo_title'),
  seoDescription: text('seo_description'),
  position: smallint('position').notNull().default(0),
  status: text('status').notNull().default('draft'),
  replacementId: uuid('replacement_id').references((): AnyPgColumn => taxonomyNodes.id, {
    onDelete: 'set null',
  }),
  tagId: uuid('tag_id').references(() => tags.id, { onDelete: 'set null' }),
  styleId: uuid('style_id').references(() => styles.id, { onDelete: 'set null' }),
  studioCategoryId: uuid('studio_category_id').references(() => studioCategories.id, {
    onDelete: 'set null',
  }),
  synonyms: text('synonyms')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Typed spec fields per node (07 section 8.2). */
export const collectionSpecFields = pgTable('collection_spec_fields', {
  id: uuid('id').primaryKey().defaultRandom(),
  nodeId: uuid('node_id')
    .notNull()
    .references(() => taxonomyNodes.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  label: text('label').notNull(),
  type: text('type').notNull(),
  options: jsonb('options')
    .notNull()
    .default(sql`'[]'::jsonb`),
  position: smallint('position').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** A named list: taxonomy, editorial, seasonal (dated) or smart (rule). */
export const collections = pgTable('collections', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  dek: text('dek'),
  kind: text('kind').notNull().default('editorial'),
  primaryNodeId: uuid('primary_node_id').references(() => taxonomyNodes.id, {
    onDelete: 'set null',
  }),
  coverFileId: uuid('cover_file_id').references(() => files.id, { onDelete: 'restrict' }),
  rule: jsonb('rule'),
  status: text('status').notNull().default('draft'),
  startsAt: tstz('starts_at'),
  endsAt: tstz('ends_at'),
  publishedAt: tstz('published_at'),
  unpublishedAt: tstz('unpublished_at'),
  createdByStaffId: uuid('created_by_staff_id')
    .notNull()
    .references(() => staff.id, { onDelete: 'restrict' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** One item: exactly one of a Studio design or a library asset (guarded by a trigger). */
export const collectionItems = pgTable('collection_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  collectionId: uuid('collection_id')
    .notNull()
    .references(() => collections.id, { onDelete: 'cascade' }),
  studioDesignId: uuid('studio_design_id').references(() => studioDesigns.id, {
    onDelete: 'cascade',
  }),
  libraryAssetId: uuid('library_asset_id').references(() => libraryAssets.id, {
    onDelete: 'cascade',
  }),
  position: integer('position').notNull(),
  spec: jsonb('spec')
    .notNull()
    .default(sql`'{}'::jsonb`),
  madeWithAi: boolean('made_with_ai').notNull().default(false),
  pinned: boolean('pinned').notNull().default(false),
  addedByStaffId: uuid('added_by_staff_id')
    .notNull()
    .references(() => staff.id, { onDelete: 'restrict' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** The nodes an item is filed under. */
export const collectionItemNodes = pgTable(
  'collection_item_nodes',
  {
    itemId: uuid('item_id')
      .notNull()
      .references(() => collectionItems.id, { onDelete: 'cascade' }),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => taxonomyNodes.id, { onDelete: 'restrict' }),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.nodeId] })],
);

/** G-07 (0072): de-duplicated design views (viewer key `u:{user}` or `a:{sha256}`), per day. */
export const designViews = pgTable(
  'design_views',
  {
    designId: uuid('design_id')
      .notNull()
      .references(() => studioDesigns.id, { onDelete: 'cascade' }),
    viewerKey: text('viewer_key').notNull(),
    day: date('day').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    viewedAt: tstz('viewed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.designId, t.viewerKey, t.day] })],
);

/** G-10 (0073): people invited to a home project (roles and status as `plan_members`, 0053). */
export const projectMembers = pgTable('project_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => homeProjects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  invitedPhoneHash: text('invited_phone_hash'),
  invitedPhoneLast4: text('invited_phone_last4'),
  role: text('role').notNull(),
  status: text('status').notNull().default('invited'),
  invitedBy: uuid('invited_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  respondedAt: tstz('responded_at'),
  removedAt: tstz('removed_at'),
});

/** G-10 (0073): one row per thing in a project; points at an existing row, never owns bytes. */
export const projectAssets = pgTable('project_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => homeProjects.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'restrict' }),
  studioDesignId: uuid('studio_design_id').references(() => studioDesigns.id, {
    onDelete: 'set null',
  }),
  libraryAssetId: uuid('library_asset_id').references(() => libraryAssets.id, {
    onDelete: 'set null',
  }),
  redesignVersionId: uuid('redesign_version_id').references(() => redesignVersions.id, {
    onDelete: 'cascade',
  }),
  aiRunOutputId: uuid('ai_run_output_id').references(() => aiRunOutputs.id, {
    onDelete: 'cascade',
  }),
  planId: uuid('plan_id').references(() => homePlans.id, { onDelete: 'cascade' }),
  planVersion: integer('plan_version'),
  planRoomId: text('plan_room_id'),
  /** Foreign keys added in G-13 and G-18. */
  canvasDocumentId: uuid('canvas_document_id'),
  videoJobId: uuid('video_job_id'),
  boardId: uuid('board_id').references(() => boards.id, { onDelete: 'cascade' }),
  catalogueProductId: uuid('catalogue_product_id').references(() => catalogueProducts.id, {
    onDelete: 'set null',
  }),
  /** W0.03 (0091): a studio design at a version (composite key of `design_versions`). */
  designProjectId: uuid('design_project_id').references(() => designProjects.id, {
    onDelete: 'cascade',
  }),
  designVersion: integer('design_version'),
  /** W0.03 (0091): a pinned plan or design link names its version. */
  pinned: boolean('pinned').notNull().default(false),
  title: text('title'),
  sourceKind: text('source_kind').notNull(),
  madeWithAi: boolean('made_with_ai').notNull().default(false),
  /** Server-written only (ADR 0008). */
  provenance: jsonb('provenance').notNull().default({}),
  addedBy: uuid('added_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

/** G-13 (0077): a Creative Canvas (infinite, or a migrated A4 board). */
export const canvasDocuments = pgTable('canvas_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').references(() => homeProjects.id, { onDelete: 'cascade' }),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  title: text('title').notNull(),
  kind: text('kind').notNull().default('infinite'),
  sourceBoardId: uuid('source_board_id').references(() => boards.id, { onDelete: 'set null' }),
  version: integer('version').notNull().default(1),
  thumbnailFileId: uuid('thumbnail_file_id').references(() => files.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
  // G-16 (0081): the Yjs state the realtime service last saved, and the document version it matches.
  ydocState: bytea('ydoc_state'),
  ydocVersion: integer('ydoc_version'),
});

/** G-13 (0077): one element of a canvas; boxes are relative to the parent group or frame. */
export const canvasElements = pgTable('canvas_elements', {
  id: uuid('id').primaryKey().defaultRandom(),
  documentId: uuid('document_id')
    .notNull()
    .references(() => canvasDocuments.id, { onDelete: 'cascade' }),
  parentId: uuid('parent_id').references((): AnyPgColumn => canvasElements.id, {
    onDelete: 'cascade',
  }),
  type: text('type').notNull(),
  z: numeric('z').notNull(),
  x: doublePrecision('x').notNull(),
  y: doublePrecision('y').notNull(),
  w: doublePrecision('w').notNull(),
  h: doublePrecision('h').notNull(),
  rotation: real('rotation').notNull().default(0),
  props: jsonb('props').notNull().default({}),
  assetId: uuid('asset_id').references(() => projectAssets.id, { onDelete: 'set null' }),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'restrict' }),
  locked: boolean('locked').notNull().default(false),
  hidden: boolean('hidden').notNull().default(false),
  version: integer('version').notNull().default(1),
  fieldVersions: jsonb('field_versions').notNull().default({}),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

/** G-15 (0080): a named snapshot of a canvas; restore writes a new version. */
export const canvasVersions = pgTable('canvas_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  documentId: uuid('document_id')
    .notNull()
    .references(() => canvasDocuments.id, { onDelete: 'cascade' }),
  number: integer('number').notNull(),
  label: text('label'),
  snapshot: jsonb('snapshot').notNull(),
  fileIds: uuid('file_ids')
    .array()
    .notNull()
    .default(sql`'{}'::uuid[]`),
  elementCount: integer('element_count').notNull(),
  docVersion: integer('doc_version').notNull(),
  restoredFrom: integer('restored_from'),
  madeBy: uuid('made_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** G-15 (0080): a comment thread pinned to an element or a point of a canvas. */
export const canvasThreads = pgTable('canvas_threads', {
  id: uuid('id').primaryKey().defaultRandom(),
  documentId: uuid('document_id')
    .notNull()
    .references(() => canvasDocuments.id, { onDelete: 'cascade' }),
  madeOnVersion: integer('made_on_version').notNull(),
  anchorKind: text('anchor_kind').notNull(),
  elementId: uuid('element_id'),
  x: doublePrecision('x').notNull(),
  y: doublePrecision('y').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  resolvedAt: tstz('resolved_at'),
  resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
  lastActivityAt: tstz('last_activity_at').notNull().defaultNow(),
});

/** G-15 (0080): one comment; a removed comment keeps its row with no body. */
export const canvasComments = pgTable('canvas_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  threadId: uuid('thread_id')
    .notNull()
    .references(() => canvasThreads.id, { onDelete: 'cascade' }),
  authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
  body: text('body'),
  mentions: uuid('mentions')
    .array()
    .notNull()
    .default(sql`'{}'::uuid[]`),
  createdAt: tstz('created_at').notNull().defaultNow(),
  editedAt: tstz('edited_at'),
  deletedAt: tstz('deleted_at'),
});

/** G-15 (0080): each person's read marker on a canvas's comments. */
export const canvasCommentReads = pgTable(
  'canvas_comment_reads',
  {
    documentId: uuid('document_id')
      .notNull()
      .references(() => canvasDocuments.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    readAt: tstz('read_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.userId] })],
);

/** G-15 (0080): one export of a canvas (PNG, JPG or PDF), run by the canvas-export queue. */
export const canvasExports = pgTable('canvas_exports', {
  id: uuid('id').primaryKey().defaultRandom(),
  documentId: uuid('document_id')
    .notNull()
    .references(() => canvasDocuments.id, { onDelete: 'cascade' }),
  requestedBy: uuid('requested_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  format: text('format').notNull(),
  scope: jsonb('scope').notNull(),
  scale: smallint('scale').notNull().default(1),
  docVersion: integer('doc_version').notNull(),
  /** 0100 (W2.01): the paper a PDF is fitted to (A4 or A3, portrait or landscape); null: frame size. */
  paper: text('paper'),
  status: text('status').notNull().default('queued'),
  stage: text('stage'),
  progress: smallint('progress').notNull().default(0),
  pageCount: integer('page_count'),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  errorCode: text('error_code'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  finishedAt: tstz('finished_at'),
  /** 0095 (W1.01): the output level printed on the file at issue time (1 to 5). */
  outputLevel: smallint('output_level'),
});

/** G-15 (0080): a view-only or comment-only link to a canvas (token stored as a hash). */
export const canvasShares = pgTable('canvas_shares', {
  id: uuid('id').primaryKey().defaultRandom(),
  documentId: uuid('document_id')
    .notNull()
    .references(() => canvasDocuments.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  role: text('role').notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  expiresAt: tstz('expires_at').notNull(),
  revokedAt: tstz('revoked_at'),
  lastUsedAt: tstz('last_used_at'),
});

/** G-24 (0082): one credit balance per member, never below zero. */
export const creditAccounts = pgTable('credit_accounts', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  balance: integer('balance').notNull().default(0),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** G-24 (0082): every credit change; append-only (UPDATE refused by trigger). */
export const creditLedger = pgTable('credit_ledger', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  amount: integer('amount').notNull(),
  balanceAfter: integer('balance_after').notNull(),
  capability: aiCapability('capability'),
  aiRunId: uuid('ai_run_id').references(() => aiRuns.id, { onDelete: 'set null' }),
  staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'set null' }),
  reason: text('reason'),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** G-24 (0082): credits per AI capability, staff-edited; provisional until a live run cost exists. */
export const creditPrices = pgTable('credit_prices', {
  capability: aiCapability('capability').primaryKey(),
  credits: integer('credits').notNull(),
  provisional: boolean('provisional').notNull().default(true),
  basis: text('basis').notNull(),
  updatedBy: uuid('updated_by').references(() => staff.id, { onDelete: 'set null' }),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** G-26 (0083): the dead-letter list every worker queue writes after a job's last attempt. */
export const jobFailures = pgTable('job_failures', {
  id: uuid('id').primaryKey().defaultRandom(),
  queue: text('queue').notNull(),
  jobName: text('job_name').notNull(),
  jobId: text('job_id').notNull(),
  attempts: smallint('attempts').notNull(),
  errorClass: text('error_class').notNull(),
  errorCode: text('error_code'),
  objectRef: jsonb('object_ref').notNull().default({}),
  status: text('status').notNull().default('open'),
  handledByStaffId: uuid('handled_by_staff_id').references(() => staff.id, {
    onDelete: 'set null',
  }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  handledAt: tstz('handled_at'),
});

/**
 * Scenario 2 W0.04 (0093): one row per human approval decision, append-only (the freeze trigger
 * allows only the former-member name and a cleared home project). `subject_id` has no foreign key:
 * erasure deletes the subjects and the row stays.
 */
export const approvals = pgTable('approvals', {
  id: uuid('id').primaryKey().defaultRandom(),
  homeProjectId: uuid('home_project_id').references(() => homeProjects.id, {
    onDelete: 'set null',
  }),
  subjectKind: text('subject_kind').notNull(),
  subjectId: uuid('subject_id').notNull(),
  subjectVersion: integer('subject_version').notNull(),
  subjectRefId: uuid('subject_ref_id'),
  scope: text('scope').notNull(),
  decision: text('decision').notNull(),
  approverUserId: uuid('approver_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  approverRole: text('approver_role').notNull(),
  approverNameSnapshot: text('approver_name_snapshot').notNull(),
  wordingVersion: text('wording_version').notNull(),
  wording: text('wording').notNull().default(''),
  contentHash: text('content_hash').notNull(),
  pins: jsonb('pins').notNull().default({}),
  supersedesId: uuid('supersedes_id').references((): AnyPgColumn => approvals.id, {
    onDelete: 'restrict',
  }),
  backfilled: boolean('backfilled').notNull().default(false),
  decidedAt: tstz('decided_at').notNull().defaultNow(),
  /** AI3-10 (0107): a professional's design approval scope, credential and check records. */
  designScope: text('design_scope'),
  credentialRef: text('credential_ref'),
  validationRecordIds: uuid('validation_record_ids').array().notNull().default([]),
});

// ---------------------------------------------------------------------------------------------
// 0088 Tatva AI rulebook (AI3-03)
// ---------------------------------------------------------------------------------------------

export const aiRuleDomain = pgEnum('ai_rule_domain', [
  'architecture',
  'interior',
  'exterior',
  'furniture',
  'wall',
  'ceiling',
  'lighting',
  'decor',
  'materials',
  'spatial',
  'engineering',
  'manufacturing',
]);
export const aiRuleKind = pgEnum('ai_rule_kind', ['instruction', 'constraint', 'check']);
export const aiRuleBasis = pgEnum('ai_rule_basis', [
  'measured',
  'standard',
  'drawing',
  'expert',
  'assumption',
]);
export const aiRuleConfidence = pgEnum('ai_rule_confidence', ['low', 'medium', 'high']);
export const aiRuleStatus = pgEnum('ai_rule_status', [
  'draft',
  'tested',
  'approved',
  'active',
  'retired',
]);
export const aiRuleSourceKind = pgEnum('ai_rule_source_kind', ['seed', 'staff', 'ai']);

/** AI3-03 (0088): one rule version; one active version per id. */
export const aiRules = pgTable(
  'ai_rules',
  {
    id: text('id').notNull(),
    version: integer('version').notNull(),
    domain: aiRuleDomain('domain').notNull(),
    kind: aiRuleKind('kind').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    intendedBehaviour: text('intended_behaviour').notNull().default(''),
    value: jsonb('value').$type<Record<string, unknown>>().notNull().default({}),
    appliesTo: jsonb('applies_to').$type<Record<string, unknown>>().notNull().default({}),
    source: text('source').notNull(),
    basis: aiRuleBasis('basis').notNull(),
    confidence: aiRuleConfidence('confidence').notNull(),
    status: aiRuleStatus('status').notNull().default('draft'),
    sourceKind: aiRuleSourceKind('source_kind').notNull().default('staff'),
    createdBy: uuid('created_by').references(() => staff.id, { onDelete: 'set null' }),
    approvedBy: uuid('approved_by').references(() => staff.id, { onDelete: 'restrict' }),
    approvedAt: tstz('approved_at'),
    approverNote: text('approver_note'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.id, t.version] })],
);

/** AI3-03 (0088): a stored case for one rule version and its last result. */
export const aiRuleTests = pgTable('ai_rule_tests', {
  id: uuid('id').primaryKey().defaultRandom(),
  ruleId: text('rule_id').notNull(),
  version: integer('version').notNull(),
  case: jsonb('case').$type<Record<string, unknown>>().notNull(),
  expected: jsonb('expected').$type<Record<string, unknown>>().notNull(),
  lastResult: text('last_result'),
  lastRunAt: tstz('last_run_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------------------------
// 0089 Tatva knowledge engine (AI3-04)
// ---------------------------------------------------------------------------------------------

export const knowledgeKind = pgEnum('knowledge_kind', [
  'material',
  'palette',
  'style',
  'lighting',
  'ceiling',
  'wall',
  'furniture_size',
  'principle',
]);

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

/**
 * AI3-04 (0089): one knowledge item version; one active version per (kind, key, region). `tsv` is
 * a generated column (read only). pgvector is not added until a retrieval eval shows full-text misses.
 */
export const knowledgeItems = pgTable('knowledge_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: knowledgeKind('kind').notNull(),
  key: text('key').notNull(),
  region: text('region'),
  version: integer('version').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull().default({}),
  basis: aiRuleBasis('basis').notNull(),
  sourceId: text('source_id'),
  tags: text('tags').array().notNull().default([]),
  roomTypes: text('room_types').array().notNull().default([]),
  styles: text('styles').array().notNull().default([]),
  materials: text('materials').array().notNull().default([]),
  budgetBand: text('budget_band'),
  status: aiRuleStatus('status').notNull().default('draft'),
  sourceKind: aiRuleSourceKind('source_kind').notNull().default('staff'),
  createdBy: uuid('created_by').references(() => staff.id, { onDelete: 'set null' }),
  reviewedBy: uuid('reviewed_by').references(() => staff.id, { onDelete: 'restrict' }),
  reviewedAt: tstz('reviewed_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  tsv: tsvector('tsv').generatedAlwaysAs(
    sql`setweight(to_tsvector('english'::regconfig, title), 'A') || setweight(to_tsvector('english'::regconfig, body), 'B') || setweight(to_tsvector('english'::regconfig, knowledge_tags_text(tags)), 'C')`,
  ),
});

/**
 * IE-M4 (0103): a typed design relation (`oak pairs_with cane`) with its source, knowledge type,
 * explanation, use scope and review state. Only approved `ai_retrieval` rows enter a prompt.
 */
export const knowledgeRelations = pgTable('knowledge_relations', {
  id: uuid('id').primaryKey().defaultRandom(),
  subjectKind: text('subject_kind').notNull(),
  subjectKey: text('subject_key').notNull(),
  predicate: text('predicate').notNull(),
  objectKind: text('object_kind'),
  objectKey: text('object_key'),
  objectText: text('object_text'),
  mapsToKind: text('maps_to_kind'),
  mapsToKey: text('maps_to_key'),
  knowledgeType: text('knowledge_type').notNull(),
  condition: text('condition'),
  explanation: text('explanation').notNull(),
  source: text('source').notNull(),
  sourceKind: aiRuleSourceKind('source_kind').notNull().default('staff'),
  useScope: text('use_scope').notNull().default('internal_reference'),
  reviewState: text('review_state').notNull().default('unreviewed'),
  reviewedBy: uuid('reviewed_by').references(() => staff.id, { onDelete: 'restrict' }),
  reviewedAt: tstz('reviewed_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/**
 * Scenario 2 W0.06 (0094, AD-S2-07): one design asset (a model, material, environment or plan
 * reference) under a licence or a catalogue permission. Past `awaiting_permission` a right is
 * required (CHECK); approved and published need that right to allow display (trigger). Rights are
 * read through `asset_rights_v`, never from these columns alone.
 */
export const designAssets = pgTable('design_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  status: libraryAssetStatus('status').notNull().default('awaiting_permission'),
  title: text('title').notNull(),
  fileId: uuid('file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'restrict' }),
  originalFileId: uuid('original_file_id').references(() => files.id, { onDelete: 'restrict' }),
  sourceId: uuid('source_id').references(() => contentSources.id, { onDelete: 'restrict' }),
  licenceId: uuid('licence_id').references(() => contentLicences.id, { onDelete: 'restrict' }),
  permissionId: uuid('permission_id').references(() => catalogueSourcePermissions.id, {
    onDelete: 'restrict',
  }),
  ownerKind: text('owner_kind').notNull(),
  ownerId: uuid('owner_id').notNull(),
  variantId: uuid('variant_id').references(() => catalogueVariants.id, { onDelete: 'restrict' }),
  variantSlot: text('variant_slot'),
  attributionText: text('attribution_text'),
  validation: text('validation').notNull().default('not_required'),
  validationReasons: jsonb('validation_reasons'),
  polygonCount: integer('polygon_count'),
  textureCount: smallint('texture_count'),
  maxTexturePx: integer('max_texture_px'),
  bboxWidthMm: integer('bbox_width_mm'),
  bboxDepthMm: integer('bbox_depth_mm'),
  bboxHeightMm: integer('bbox_height_mm'),
  upAxis: text('up_axis'),
  validatedAt: tstz('validated_at'),
  publishedAt: tstz('published_at'),
  removedAt: tstz('removed_at'),
  createdByStaff: uuid('created_by_staff').references(() => staff.id, { onDelete: 'set null' }),
  createdByUser: uuid('created_by_user').references(() => users.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Scenario 2 W1.02 (0096): one scored run of a release against the benchmark home. Append-only. */
export const scorecardRuns = pgTable('scorecard_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  release: text('release').notNull(),
  setVersion: text('set_version').notNull(),
  adapter: text('adapter').notNull(),
  capabilities: text('capabilities').array().notNull(),
  categoryScores: jsonb('category_scores').notNull().default({}),
  cases: jsonb('cases').notNull().default([]),
  weightedTotal: numeric('weighted_total', { precision: 4, scale: 2 }),
  safetyFailures: text('safety_failures').array().notNull().default([]),
  raterStaffIds: uuid('rater_staff_ids').array().notNull().default([]),
  decision: text('decision').notNull().default('pending'),
  evalRunIds: uuid('eval_run_ids').array().notNull().default([]),
  supersedesId: uuid('supersedes_id').references((): AnyPgColumn => scorecardRuns.id, {
    onDelete: 'restrict',
  }),
  createdByStaffId: uuid('created_by_staff_id').references(() => staff.id, {
    onDelete: 'set null',
  }),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** Scenario 2 W1.02 (0096): one rater's scores for a scorecard run. Append-only. */
export const scorecardRatings = pgTable('scorecard_ratings', {
  id: uuid('id').primaryKey().defaultRandom(),
  runId: uuid('run_id')
    .notNull()
    .references(() => scorecardRuns.id, { onDelete: 'restrict' }),
  raterStaffId: uuid('rater_staff_id')
    .notNull()
    .references(() => staff.id, { onDelete: 'restrict' }),
  scores: jsonb('scores').notNull(),
  safetyFailures: text('safety_failures').array().notNull().default([]),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** Scenario 2 W1.07 (0097): one lock a plan keeps; stopped by `removed_at`, never deleted. */
export const planLocks = pgTable('plan_locks', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  lockId: text('lock_id').notNull(),
  lock: jsonb('lock').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdByNameSnapshot: text('created_by_name_snapshot'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  removedBy: uuid('removed_by').references(() => users.id, { onDelete: 'set null' }),
  removedAt: tstz('removed_at'),
});

/** Scenario 2 W1.09 (0099): one formal issue of a saved plan version (revision A, B, ...). */
export const drawingIssues = pgTable('drawing_issues', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id').notNull(),
  version: integer('version').notNull(),
  homeProjectId: uuid('home_project_id').references(() => homeProjects.id, {
    onDelete: 'set null',
  }),
  sequence: integer('sequence').notNull(),
  revision: text('revision').notNull(),
  purpose: text('purpose').notNull(),
  note: text('note'),
  paper: text('paper').notNull(),
  options: jsonb('options').notNull().default({}),
  lintSummary: jsonb('lint_summary').notNull(),
  statusAtIssue: text('status_at_issue').notNull(),
  issuedBy: uuid('issued_by').references(() => users.id, { onDelete: 'set null' }),
  issuedByNameSnapshot: text('issued_by_name_snapshot'),
  renderStatus: text('render_status').notNull().default('queued'),
  failureReason: text('failure_reason'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Scenario 2 W1.09 (0099): the issued file and the stamped files of an issue; insert-only. */
export const drawingIssueFiles = pgTable('drawing_issue_files', {
  id: uuid('id').primaryKey().defaultRandom(),
  issueId: uuid('issue_id')
    .notNull()
    .references(() => drawingIssues.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  approvalId: uuid('approval_id').references(() => approvals.id, { onDelete: 'restrict' }),
  fileId: uuid('file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'cascade' }),
  pageCount: integer('page_count').notNull(),
  byteSize: integer('byte_size').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** AI3-06 (0104): one remembered line of a workspace project (the chat reads approved rows). */
export const designProjectMemory = pgTable('design_project_memory', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  text: text('text').notNull(),
  sourceTurnId: uuid('source_turn_id').references(() => workspaceTurns.id, {
    onDelete: 'set null',
  }),
  approvedByMember: boolean('approved_by_member').notNull().default(false),
  createdAt: tstz('created_at').notNull().defaultNow(),
  removedAt: tstz('removed_at'),
});

/** AI3-09 (0106): one furniture design in a workspace project (42/03 section 3). */
export const furnitureSpecs = pgTable('furniture_specs', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  catalogueProductId: uuid('catalogue_product_id').references(() => catalogueProducts.id, {
    onDelete: 'set null',
  }),
  category: text('category').notNull(),
  title: text('title').notNull(),
  brief: text('brief').notNull().default(''),
  dims: jsonb('dims').notNull().default([]),
  materials: jsonb('materials').notNull().default([]),
  construction: jsonb('construction').notNull().default([]),
  structure: jsonb('structure'),
  structureRecordId: uuid('structure_record_id'),
  drawings: uuid('drawings').array().notNull().default([]),
  version: integer('version').notNull().default(1),
  licenceId: uuid('licence_id').references(() => contentLicences.id, { onDelete: 'restrict' }),
  runId: uuid('run_id').references(() => aiRuns.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
});

/** AI3-10 (0107): the engineering methods library (42/05 section 6); every row draft by seed. */
export const validationMethods = pgTable(
  'validation_methods',
  {
    id: text('id').notNull(),
    version: text('version').notNull(),
    title: text('title').notNull(),
    layer: integer('layer').notNull(),
    description: text('description').notNull(),
    limits: jsonb('limits').notNull().default({}),
    sources: jsonb('sources').notNull().default([]),
    status: text('status').notNull().default('draft'),
    approvedBy: uuid('approved_by'),
    approvedAt: tstz('approved_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.id, t.version] })],
);

/** AI3-10 (0107): one append-only check record of a workspace project (42/05 section 6). */
export const validationRecords = pgTable('validation_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  // AHS-P02.8 (0137): null for a plan part record, which names `planId` instead.
  projectId: uuid('project_id').references(() => designProjects.id, { onDelete: 'cascade' }),
  homeProjectId: uuid('home_project_id').references(() => homeProjects.id, {
    onDelete: 'cascade',
  }),
  planId: uuid('plan_id').references(() => homePlans.id, { onDelete: 'cascade' }),
  runId: uuid('run_id').notNull(),
  runKind: text('run_kind').notNull().default('ai_run'),
  subjectKind: text('subject_kind').notNull(),
  subjectId: uuid('subject_id'),
  subjectRef: text('subject_ref'),
  subjectLabel: text('subject_label').notNull(),
  subjectVersion: integer('subject_version'),
  layer: integer('layer').notNull(),
  methodId: text('method_id').notNull(),
  methodVersion: text('method_version').notNull(),
  codeVersion: text('code_version').notNull(),
  inputs: jsonb('inputs').notNull(),
  inputSources: jsonb('input_sources').notNull(),
  missing: jsonb('missing').notNull().default([]),
  result: jsonb('result').notNull(),
  status: text('status').notNull(),
  needsEngineer: boolean('needs_engineer').notNull().default(false),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** AI3-12 (0108): why a professional changed a version (one tapped reason code, consented). */
export const designRevisions = pgTable('design_revisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  objectKind: text('object_kind').notNull(),
  objectId: uuid('object_id').notNull(),
  fromVersion: integer('from_version'),
  toVersion: integer('to_version').notNull(),
  actorId: uuid('actor_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  actorRole: text('actor_role').notNull(),
  reasonCode: text('reason_code').notNull(),
  findingIds: text('finding_ids').array().notNull().default([]),
  consentState: text('consent_state').notNull().default('granted'),
  consentBasis: text('consent_basis').notNull(),
  consentVersion: text('consent_version').notNull(),
  withdrawnAt: tstz('withdrawn_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** AI3-12 (0108): a kept Tatva AI concept against another output of the same run, with consent. */
export const aiPreferencePairs = pgTable('ai_preference_pairs', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => designProjects.id, { onDelete: 'cascade' }),
  capability: text('capability').notNull().default('room_redesign'),
  source: text('source').notNull().default('keep'),
  chosenOutputId: uuid('chosen_output_id')
    .notNull()
    .references(() => aiRunOutputs.id, { onDelete: 'cascade' }),
  rejectedOutputId: uuid('rejected_output_id')
    .notNull()
    .references(() => aiRunOutputs.id, { onDelete: 'cascade' }),
  consentState: text('consent_state').notNull().default('granted'),
  consentBasis: text('consent_basis').notNull().default('account_consent'),
  consentVersion: text('consent_version').notNull(),
  withdrawnAt: tstz('withdrawn_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** Scenario 2 W3.01 (0110): one paint or colour code of a maker, always with its source. */
export const specColours = pgTable('spec_colours', {
  id: uuid('id').primaryKey().defaultRandom(),
  makerId: uuid('maker_id')
    .notNull()
    .references(() => catalogueMakers.id, { onDelete: 'restrict' }),
  system: text('system').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  base: text('base'),
  sheen: text('sheen'),
  sourceKind: text('source_kind').notNull(),
  sourceRef: text('source_ref').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** Scenario 2 W3.01 (0110): one specification line of a plan (exactly one product reference). */
export const specItems = pgTable('spec_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  proposedAtVersion: integer('proposed_at_version'),
  lockedAtVersion: integer('locked_at_version'),
  subjectKind: text('subject_kind').notNull(),
  subjectId: text('subject_id').notNull(),
  variantId: uuid('variant_id').references(() => catalogueVariants.id, { onDelete: 'restrict' }),
  finishId: uuid('finish_id').references(() => catalogueFinishes.id, { onDelete: 'restrict' }),
  colourId: uuid('colour_id').references(() => specColours.id, { onDelete: 'restrict' }),
  requiresExact: boolean('requires_exact').notNull().default(false),
  sheen: text('sheen'),
  coats: smallint('coats'),
  notes: text('notes'),
  state: text('state').notNull().default('draft'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** Scenario 2 W3.02 (0111): one sample of a line; record fields written once (trigger). */
export const specSamples = pgTable('spec_samples', {
  id: uuid('id').primaryKey().defaultRandom(),
  lineId: uuid('line_id')
    .notNull()
    .references(() => specItems.id, { onDelete: 'cascade' }),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
  requestedAt: tstz('requested_at').notNull().defaultNow(),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  recordedBy: uuid('recorded_by').references(() => users.id, { onDelete: 'set null' }),
  recordedAt: tstz('recorded_at'),
  note: text('note'),
  batchRef: text('batch_ref'),
  contentHash: text('content_hash'),
  rejectReason: text('reject_reason'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** Scenario 2 W4.04 (0116): milestones proposed in one estimate version, frozen with it. */
export const projectEstimateMilestones = pgTable(
  'project_estimate_milestones',
  {
    projectId: uuid('project_id').notNull(),
    version: integer('version').notNull(),
    seq: integer('seq').notNull(),
    milestoneKey: uuid('milestone_key').notNull().defaultRandom(),
    title: text('title').notNull(),
    plannedDate: date('planned_date', { mode: 'string' }).notNull(),
    agreedCondition: text('agreed_condition').notNull().default(''),
    agreedAmountPaise: bigint('agreed_amount_paise', { mode: 'number' }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.version, t.seq] })],
);

/** W4.04 (0116): the agreed timeline of a job; planned_date fixed at the first accept. */
export const projectMilestones = pgTable('project_milestones', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  milestoneKey: uuid('milestone_key').notNull(),
  seq: integer('seq').notNull(),
  title: text('title').notNull(),
  agreedCondition: text('agreed_condition').notNull().default(''),
  agreedAmountPaise: bigint('agreed_amount_paise', { mode: 'number' }),
  plannedDate: date('planned_date', { mode: 'string' }).notNull(),
  dueDate: date('due_date', { mode: 'string' }).notNull(),
  status: text('status').notNull().default('planned'),
  estimateVersion: integer('estimate_version').notNull(),
  note: text('note'),
  startedAt: tstz('started_at'),
  submittedAt: tstz('submitted_at'),
  confirmedAt: tstz('confirmed_at'),
  withdrawnAt: tstz('withdrawn_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** W4.04 (0116): every date move of a milestone with its reason, append-only. */
export const projectMilestoneDateChanges = pgTable('project_milestone_date_changes', {
  id: uuid('id').primaryKey().defaultRandom(),
  milestoneId: uuid('milestone_id')
    .notNull()
    .references(() => projectMilestones.id, { onDelete: 'cascade' }),
  fromDate: date('from_date', { mode: 'string' }).notNull(),
  toDate: date('to_date', { mode: 'string' }).notNull(),
  reason: text('reason').notNull(),
  changedByUserId: uuid('changed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** W4.01 (0119): a snag or an issue on one job, owned by one of its two people. */
export const projectIssues = pgTable('project_issues', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  milestoneId: uuid('milestone_id').references(() => projectMilestones.id, {
    onDelete: 'set null',
  }),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  detail: text('detail').notNull().default(''),
  severity: text('severity').notNull(),
  ownerUserId: uuid('owner_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  raisedByUserId: uuid('raised_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  dueDate: date('due_date', { mode: 'string' }).notNull(),
  status: text('status').notNull().default('open'),
  planId: uuid('plan_id'),
  planVersion: integer('plan_version'),
  planRoomId: text('plan_room_id'),
  roomName: text('room_name'),
  locationNote: text('location_note'),
  resolutionNote: text('resolution_note'),
  fixedByUserId: uuid('fixed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id, {
    onDelete: 'restrict',
  }),
  reopenCount: integer('reopen_count').notNull().default(0),
  startedAt: tstz('started_at'),
  fixedAt: tstz('fixed_at'),
  acceptedAt: tstz('accepted_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/**
 * W4.02 (0121): one line of the accepted estimate checked at handover by the professional. Keyed by
 * `line_key`; `estimate_version` is the accepted version it was taken from. Frozen once the job closes.
 */
export const projectHandoverLines = pgTable(
  'project_handover_lines',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    lineKey: uuid('line_key').notNull(),
    estimateVersion: integer('estimate_version').notNull(),
    result: text('result'),
    note: text('note'),
    checkedAt: tstz('checked_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.lineKey] })],
);

/** W4.02 (0121): one handover pack PDF request; one active per job; kept while the job exists. */
export const projectExports = pgTable('project_exports', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  requestedByUserId: uuid('requested_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  status: text('status').notNull().default('queued'),
  stage: text('stage').notNull().default('queued'),
  progressDone: integer('progress_done').notNull().default(0),
  progressTotal: integer('progress_total').notNull().default(0),
  pageCount: integer('page_count'),
  byteSize: integer('byte_size'),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  contentHash: text('content_hash'),
  errorCode: text('error_code'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

/** W4.04 (0116), W4.01 (0119): a photo on exactly one milestone, issue or estimate line of a job. */
export const projectEvidence = pgTable('project_evidence', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  milestoneId: uuid('milestone_id').references(() => projectMilestones.id, { onDelete: 'cascade' }),
  issueId: uuid('issue_id').references(() => projectIssues.id, { onDelete: 'cascade' }),
  /** W4.01: `report` or `fix` on an issue photo; null otherwise. */
  role: text('role'),
  lineKey: uuid('line_key'),
  fileId: uuid('file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'cascade' }),
  uploadedByUserId: uuid('uploaded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  caption: text('caption'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/**
 * AHS-P02.4 (0129): one geometry evaluation of one furniture piece's part spec at one plan version,
 * run by the worker's `geom-eval` job. `(plan_id, plan_version)` references `home_plan_versions`.
 */
export const geometryJobs = pgTable('geometry_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => homePlans.id, { onDelete: 'cascade' }),
  planVersion: integer('plan_version').notNull(),
  objectId: text('object_id').notNull(),
  requestedBy: uuid('requested_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  runId: uuid('run_id').references(() => aiRuns.id, { onDelete: 'set null' }),
  specHash: text('spec_hash').notNull(),
  executorId: text('executor_id').notNull(),
  executorVersion: text('executor_version').notNull(),
  compilerVersion: text('compiler_version').notNull(),
  status: text('status').notNull().default('queued'),
  limits: jsonb('limits').notNull(),
  inspection: jsonb('inspection'),
  glbFileId: uuid('glb_file_id').references(() => files.id, { onDelete: 'set null' }),
  pngFileId: uuid('png_file_id').references(() => files.id, { onDelete: 'set null' }),
  cpuMs: integer('cpu_ms'),
  wallMs: integer('wall_ms'),
  peakRssKb: integer('peak_rss_kb'),
  exitCode: smallint('exit_code'),
  errorCode: text('error_code'),
  cancelRequestedAt: tstz('cancel_requested_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  startedAt: tstz('started_at'),
  finishedAt: tstz('finished_at'),
});

/**
 * P2.5 design parity (0140): one act of sharing parts of a home project into an enquiry. Grants
 * nothing: boards and plans are opened through their own conversation share rows; the brief is a
 * snapshot frozen at send.
 */
export const enquiryProjectShares = pgTable('enquiry_project_shares', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id')
    .notNull()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => homeProjects.id, { onDelete: 'cascade' }),
  sharedBy: uuid('shared_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  projectName: text('project_name').notNull(),
  brief: jsonb('brief'),
  sharedAt: tstz('shared_at').notNull().defaultNow(),
});

/** P2.5 (0140): the boards and plans of one enquiry project share, each through its share row. */
export const enquiryProjectShareItems = pgTable('enquiry_project_share_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  shareId: uuid('share_id')
    .notNull()
    .references(() => enquiryProjectShares.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  boardShareId: uuid('board_share_id').references(() => boardShares.id, { onDelete: 'cascade' }),
  planShareId: uuid('plan_share_id').references(() => planShares.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  planVersion: integer('plan_version'),
  position: integer('position').notNull(),
});
