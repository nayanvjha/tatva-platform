/**
 * Drizzle mirror of the SQL migrations, used only for typed queries.
 * The SQL files in ../migrations are the source of truth (07 v1.1 §6); this file never
 * generates migrations. `schema.test.ts` checks it against the migrated database so the
 * two cannot drift. Each migration adds its tables here.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  inet,
  integer,
  jsonb,
  pgEnum,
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
export const legalNoticeKind = pgEnum('legal_notice_kind', ['privacy', 'terms']);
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
  firstReplyMedianS: integer('first_reply_median_s'),
  firstReplySampleSize: integer('first_reply_sample_size').notNull().default(0),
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
  scanStatus: scanStatus('scan_status').notNull().default('pending'),
  moderationStatus: moderationStatus('moderation_status').notNull().default('pending'),
  exifStripped: boolean('exif_stripped').notNull().default(false),
  uploadCompletedAt: tstz('upload_completed_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  deletedAt: tstz('deleted_at'),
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
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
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

export const ALL_TABLES = [
  ...M1_TABLES,
  ...M2_AUTH_TABLES,
  ...M2_DATA_REQUEST_TABLES,
  ...M2_NOTIFICATION_TABLES,
  ...M3_TABLES,
  ...M4_TABLES,
  ...M4_PORTFOLIO_TABLES,
] as const;
