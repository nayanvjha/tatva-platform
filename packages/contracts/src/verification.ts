import { z } from './zod';

/**
 * Verification (P7; 08 §2.9 and §4.4, SRS §14; P7-PLAN §5). Owner routes live under
 * `/professionals/me/verification` plus `GET /verification/requirements` and
 * `GET /professionals/me/dashboard`; staff routes under `/admin/verifications`.
 *
 * Privacy rules carried by these shapes (10 §7.4, SEC-11): an ID number or a reference phone is
 * never in a response except the audited reveal (`RevealResult`); owners never see a staff name
 * or an internal note; per-document results reach the owner only after the case decision
 * (D-P7-37). Verification language is placeholder copy and never public (counsel L-6).
 */
const isoInstant = z.iso.datetime({ offset: false });
const isoDate = z.iso.date();
const id = z.uuid();

/** Lengths fixed by 07 §3.7 and the 0008 CHECKs (D-P7-10, D-P7-40). */
export const VERIFICATION_LIMITS = {
  decision_note_max: 1000,
  outcome_note_max: 500,
  reference_name_min: 2,
  reference_name_max: 60,
  relation_min: 2,
  relation_max: 40,
  references_max: 5,
  documents_max: 10,
  trade_licence_max: 40,
  queue_page_size: 50,
  search_min: 2,
  search_max: 80,
} as const;

/** `professionals.verification_status` (07 enum 16). */
export const ProfessionalVerificationStatus = z.enum([
  'not_started',
  'pending',
  'needs_more',
  'verified',
  'rejected',
  'suspended',
]);
export type ProfessionalVerificationStatus = z.infer<typeof ProfessionalVerificationStatus>;

export const VerificationCaseKind = z.enum(['initial', 're_review']);
export type VerificationCaseKind = z.infer<typeof VerificationCaseKind>;

export const VerificationCaseStatus = z.enum([
  'pending',
  'needs_more',
  'verified',
  'rejected',
  'withdrawn',
]);
export type VerificationCaseStatus = z.infer<typeof VerificationCaseStatus>;

export const VerificationDocStatus = z.enum(['pending', 'accepted', 'needs_more', 'rejected']);
export type VerificationDocStatus = z.infer<typeof VerificationDocStatus>;

/** The 07 reason codes (MVP-D-073, D-P7-31). */
export const VerificationReasonCode = z.enum([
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
export type VerificationReasonCode = z.infer<typeof VerificationReasonCode>;

export const VerificationEventKind = z.enum([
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
export type VerificationEventKind = z.infer<typeof VerificationEventKind>;

export const CoaCheckResult = z.enum(['match', 'not_found', 'name_mismatch']);
export type CoaCheckResult = z.infer<typeof CoaCheckResult>;

export const ReferenceOutcome = z.enum(['pending', 'confirmed', 'not_confirmed', 'unreachable']);
export type ReferenceOutcome = z.infer<typeof ReferenceOutcome>;

/** `moderation_reason_code` values a revocation may carry (D-P7-13, CLI only). */
export const RevocationReasonCode = z.enum([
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
export type RevocationReasonCode = z.infer<typeof RevocationReasonCode>;

/** SRS §14.2 document codes (D-P7-08). */
export const VerificationDocType = z.enum([
  'gov_photo_id',
  'gst_certificate',
  'trade_licence',
  'udyam_registration',
]);
export type VerificationDocType = z.infer<typeof VerificationDocType>;

/** A requirement slot name from the setting (`photo_id`, `business_proof`, later more). */
export const VerificationSlot = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);

export const IdNumberRule = z.enum(['gstin', 'trade_licence', 'udyam']);
export type IdNumberRule = z.infer<typeof IdNumberRule>;

/** Which number each document type carries (SRS §14.2). The photo ID carries none (D-P7-03). */
export const ID_NUMBER_RULE_BY_DOC_TYPE: Readonly<
  Record<VerificationDocType, IdNumberRule | null>
> = {
  gov_photo_id: null,
  gst_certificate: 'gstin',
  trade_licence: 'trade_licence',
  udyam_registration: 'udyam',
};

/** Upper case, no spaces: the form that is checked, sealed and indexed. */
export function normaliseIdNumber(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * Twelve digits, with or without spaces or hyphens: an Aadhaar number shape. No field takes one
 * (MVP-D-083, D-P7-04); the request is refused before anything is stored.
 */
export function looksLikeAadhaar(value: string): boolean {
  return /^[0-9]{12}$/.test(value.replace(/[\s-]/g, ''));
}

const ID_NUMBER_PATTERN: Readonly<Record<IdNumberRule, RegExp>> = {
  gstin: /^[0-9]{2}[A-Z0-9]{13}$/,
  udyam: /^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$/,
  trade_licence: /^[A-Z0-9][A-Z0-9/.-]{0,39}$/,
};

/** Validation of one ID number against its rule; the Aadhaar refusal comes first. */
export function checkIdNumber(
  rule: IdNumberRule,
  value: string,
): 'ok' | 'aadhaar_not_accepted' | 'id_number_format' {
  if (looksLikeAadhaar(value)) return 'aadhaar_not_accepted';
  return ID_NUMBER_PATTERN[rule].test(normaliseIdNumber(value)) ? 'ok' : 'id_number_format';
}

/** The last characters shown in place of a number ("GSTIN ending K1Z7"). */
export function idNumberLast4(value: string): string {
  return normaliseIdNumber(value).slice(-4);
}

/** Indian mobile in E.164 (+91 and 10 digits from 6 to 9), as `PhoneField` sends it. */
const ReferencePhone = z.string().regex(/^\+91[6-9][0-9]{9}$/, 'phone_format');

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

export const SlotRequirement = z.enum(['always', 'when_business_name']);
export type SlotRequirement = z.infer<typeof SlotRequirement>;

/**
 * `settings.verification.requirements`, version `fd1-default-1` onward (D-P7-05, D-P7-08). The
 * standard is data: a new version changes P-06 and ADM-24 without code. Unknown keys are kept.
 */
export const VerificationRequirementsSetting = z
  .object({
    version: z.string().min(1).max(40),
    is_placeholder: z.boolean(),
    slots: z
      .array(
        z
          .object({
            slot: VerificationSlot,
            required: SlotRequirement,
            documents: z
              .array(
                z
                  .object({
                    doc_type: VerificationDocType,
                    accepts_id_number: z.boolean(),
                    id_number_rule: IdNumberRule.optional(),
                  })
                  .passthrough(),
              )
              .min(1),
          })
          .passthrough(),
      )
      .min(1),
    mime_allowed: z.array(z.string()).min(1),
    max_photos_per_document: z.number().int().min(1).max(2),
    references: z.object({ required: z.number().int().min(0).max(5) }).passthrough(),
    first_project: z
      .object({ required: z.boolean(), min_attached_photos: z.number().int().min(0) })
      .passthrough(),
  })
  .passthrough();
export type VerificationRequirementsSetting = z.infer<typeof VerificationRequirementsSetting>;

/** The `placeholder-1` shape seed 001 wrote; still read so an old row cannot break P-01. */
export const LegacyVerificationRequirementsSetting = z
  .object({
    documents: z.array(
      z
        .object({
          doc_type: z.string(),
          one_of: z.array(z.string()).optional(),
          required: z.boolean(),
        })
        .passthrough(),
    ),
    references_required: z.number().int().min(0),
  })
  .passthrough();
export type LegacyVerificationRequirementsSetting = z.infer<
  typeof LegacyVerificationRequirementsSetting
>;

/** `settings.verification.sla_hours` (FND-VER-5): the J-08 clock, 24 calendar hours (D-P7-38). */
export const VerificationSlaHoursSetting = z.number().int().min(1).max(168);

// ---------------------------------------------------------------------------------------------
// Owner realm
// ---------------------------------------------------------------------------------------------

/** 1. GET /verification/requirements: the standard, resolved for the signed-in professional. */
export const VerificationRequirementsDetail = z
  .object({
    version: z.string(),
    is_placeholder: z.boolean(),
    slots: z.array(
      z
        .object({
          slot: VerificationSlot,
          required: SlotRequirement,
          /** Resolved for this professional (business proof only when a business name is set). */
          required_for_me: z.boolean(),
          documents: z.array(
            z
              .object({
                doc_type: VerificationDocType,
                accepts_id_number: z.boolean(),
                id_number_rule: IdNumberRule.nullable(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
    mime_allowed: z.array(z.string()),
    max_photos_per_document: z.number().int(),
    references: z.object({ required: z.number().int() }).strict(),
    first_project: z
      .object({ required: z.boolean(), min_attached_photos: z.number().int() })
      .strict(),
    /** COA follows `categories.requires_registration = 'coa'` (D-P7-45). */
    coa: z
      .object({
        required_for_category_ids: z.array(id),
        required_for_me: z.boolean(),
        number_on_profile: z.boolean(),
      })
      .strict(),
  })
  .strict();
export type VerificationRequirementsDetail = z.infer<typeof VerificationRequirementsDetail>;

export const ReferenceInput = z
  .object({
    name: z.string().trim().min(VERIFICATION_LIMITS.reference_name_min).max(60),
    phone: ReferencePhone,
    relation: z.string().trim().min(VERIFICATION_LIMITS.relation_min).max(40),
  })
  .strict();
export type ReferenceInput = z.infer<typeof ReferenceInput>;

const IdNumberInput = z.string().trim().min(1).max(VERIFICATION_LIMITS.trade_licence_max);

/** Aadhaar first, then the format for the document type (400 `VALIDATION_FAILED`). */
function checkDocumentNumber(
  doc: { doc_type?: VerificationDocType; id_number?: string },
  ctx: z.RefinementCtx,
): void {
  if (doc.id_number === undefined) return;
  if (looksLikeAadhaar(doc.id_number)) {
    ctx.addIssue({ code: 'custom', path: ['id_number'], message: 'aadhaar_not_accepted' });
    return;
  }
  if (!doc.doc_type) return;
  const rule = ID_NUMBER_RULE_BY_DOC_TYPE[doc.doc_type];
  if (rule === null) {
    ctx.addIssue({ code: 'custom', path: ['id_number'], message: 'id_number_not_accepted' });
  } else if (checkIdNumber(rule, doc.id_number) !== 'ok') {
    ctx.addIssue({ code: 'custom', path: ['id_number'], message: 'id_number_format' });
  }
}

function distinctReferencePhones(refs: { phone: string }[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  refs.forEach((r, i) => {
    if (seen.has(r.phone)) {
      ctx.addIssue({
        code: 'custom',
        path: ['references', i, 'phone'],
        message: 'same_phone_twice',
      });
    }
    seen.add(r.phone);
  });
}

export const SubmitDocument = z
  .object({
    slot: VerificationSlot,
    doc_type: VerificationDocType,
    file_id: id,
    back_file_id: id.optional(),
    id_number: IdNumberInput.optional(),
  })
  .strict()
  .superRefine((doc, ctx) => {
    checkDocumentNumber(doc, ctx);
    if (doc.back_file_id && doc.back_file_id === doc.file_id) {
      ctx.addIssue({ code: 'custom', path: ['back_file_id'], message: 'same_file_twice' });
    }
  });
export type SubmitDocument = z.infer<typeof SubmitDocument>;

/** 2. POST /professionals/me/verification (Idempotency-Key required). */
export const SubmitVerification = z
  .object({
    documents: z.array(SubmitDocument).min(1).max(VERIFICATION_LIMITS.documents_max),
    references: z.array(ReferenceInput).max(VERIFICATION_LIMITS.references_max),
  })
  .strict()
  .superRefine((body, ctx) => {
    distinctReferencePhones(body.references, ctx);
    const slots = new Set<string>();
    body.documents.forEach((d, i) => {
      if (slots.has(d.slot)) {
        ctx.addIssue({ code: 'custom', path: ['documents', i, 'slot'], message: 'slot_twice' });
      }
      slots.add(d.slot);
    });
  });
export type SubmitVerification = z.infer<typeof SubmitVerification>;

export const ResubmitDocument = z
  .object({
    replaces_document_id: id,
    file_id: id,
    back_file_id: id.optional(),
    /** Another document of the same slot (e.g. a trade licence instead of the GST certificate). */
    doc_type: VerificationDocType.optional(),
    id_number: IdNumberInput.optional(),
  })
  .strict()
  .superRefine((doc, ctx) => {
    checkDocumentNumber(doc, ctx);
    if (doc.back_file_id && doc.back_file_id === doc.file_id) {
      ctx.addIssue({ code: 'custom', path: ['back_file_id'], message: 'same_file_twice' });
    }
  });
export type ResubmitDocument = z.infer<typeof ResubmitDocument>;

export const ResubmitReference = ReferenceInput.extend({
  replaces_index: z
    .number()
    .int()
    .min(0)
    .max(VERIFICATION_LIMITS.references_max - 1),
}).strict();
export type ResubmitReference = z.infer<typeof ResubmitReference>;

/**
 * 3. POST /professionals/me/verification/documents: only the items sent back (VERIFY-017).
 * Never answers 409 `VERIFICATION_OPEN`; 409 `NO_OPEN_CASE` when nothing waits for the owner.
 */
export const ResubmitVerification = z
  .object({
    documents: z.array(ResubmitDocument).max(VERIFICATION_LIMITS.documents_max),
    references: z.array(ResubmitReference).max(2),
  })
  .strict()
  .refine((b) => b.documents.length + b.references.length > 0, {
    message: 'nothing_to_resubmit',
    path: ['documents'],
  })
  .superRefine((body, ctx) => distinctReferencePhones(body.references, ctx));
export type ResubmitVerification = z.infer<typeof ResubmitVerification>;

/** Facts homeowners may see once verified (H-33 in P8): types and months, never numbers. */
export const VerificationFacts = z
  .object({
    verified_at: isoInstant.nullable(),
    checked_doc_types: z.array(VerificationDocType),
    coa_checked_at: isoInstant.nullable(),
  })
  .strict();
export type VerificationFacts = z.infer<typeof VerificationFacts>;

/** 4. GET /professionals/me/verification (P-11). No number, no phone, no staff name. */
export const VerificationStatusView = z
  .object({
    verification_status: ProfessionalVerificationStatus,
    verified_at: isoInstant.nullable(),
    coa_checked_at: isoInstant.nullable(),
    current_case: z
      .object({
        id,
        kind: VerificationCaseKind,
        status: VerificationCaseStatus,
        submitted_at: isoInstant,
        decided_at: isoInstant.nullable(),
        decision_reason_code: VerificationReasonCode.nullable(),
        /** The note written for the professional, shown as "Note from Tatva". */
        decision_note: z.string().nullable(),
        documents: z.array(
          z
            .object({
              id,
              slot: VerificationSlot,
              doc_type: VerificationDocType,
              /** `pending` for every item until the case is decided (D-P7-37). */
              status: VerificationDocStatus,
              reason_code: VerificationReasonCode.nullable(),
              note: z.string().nullable(),
              decided_at: isoInstant.nullable(),
              has_back: z.boolean(),
              file_id: id.nullable(),
              replaced_at: isoInstant.nullable(),
            })
            .strict(),
        ),
        references: z.array(
          z
            .object({
              index: z.number().int().min(0),
              /** Shown to the owner who gave it; null once erased (D-P7-10). */
              name: z.string().nullable(),
              relation: z.string(),
              status: ReferenceOutcome,
              needs_replacement: z.boolean(),
            })
            .strict(),
        ),
      })
      .strict()
      .nullable(),
    proposed_change: z
      .object({
        field: z.enum([
          'business_name',
          'gstin',
          'coa_registration_no',
          'primary_category',
          'coa_category',
        ]),
        submitted_at: isoInstant,
      })
      .strict()
      .nullable(),
    revocation: z
      .object({ reason_code: RevocationReasonCode, since: isoInstant })
      .strict()
      .nullable(),
    last_rejection: z
      .object({ reason_code: VerificationReasonCode, note: z.string().nullable(), at: isoInstant })
      .strict()
      .nullable(),
    history: z.array(z.object({ kind: VerificationEventKind, at: isoInstant }).strict()),
    facts: VerificationFacts,
  })
  .strict();
export type VerificationStatusView = z.infer<typeof VerificationStatusView>;

/** One verification banner per screen (P-10, P-11; D-P7-21 labels). */
export const VerificationBannerState = z.enum([
  'not_started',
  'pending',
  'needs_more',
  'verified',
  'rejected',
  'suspended',
]);
export type VerificationBannerState = z.infer<typeof VerificationBannerState>;

/** 5. GET /professionals/me/dashboard (P-10, P7.5-01). */
export const ProfessionalDashboard = z
  .object({
    banner: z
      .object({
        state: VerificationBannerState,
        items: z.array(
          z
            .object({
              kind: z.enum(['document', 'reference']),
              doc_type: VerificationDocType.nullable(),
              reason_code: VerificationReasonCode.nullable(),
              note: z.string().nullable(),
            })
            .strict(),
        ),
        decided_at: isoInstant.nullable(),
        suspended_at: isoInstant.nullable(),
        reason_code: z.union([VerificationReasonCode, RevocationReasonCode]).nullable(),
      })
      .strict(),
    chip: z
      .object({
        state: VerificationBannerState,
        /** "Verified" shows for the first session after the decision, then the wordmark (D-P7-22). */
        first_session_after_decision: z.boolean(),
      })
      .strict(),
    missing_items: z.array(z.string()),
    /** Null unless verified (VERIFY-027); zero until P8 and P9 add the sources (D-P7-19). */
    counts: z
      .object({
        profile_views_7d: z.number().int().nonnegative(),
        enquiries_7d: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    deletion: z.object({ execute_after: isoInstant }).strict().nullable(),
    onboarding_done: z.boolean(),
  })
  .strict();
export type ProfessionalDashboard = z.infer<typeof ProfessionalDashboard>;

// ---------------------------------------------------------------------------------------------
// Admin realm (ops and super admin; support 403 STAFF_ROLE_REQUIRED, D-P7-39)
// ---------------------------------------------------------------------------------------------

/** 6. GET /admin/verifications (no audit, VERIFY-008). */
export const AdminVerificationQuery = z
  .object({
    status: z.enum(['pending', 'needs_more', 'verified', 'rejected']).default('pending'),
    kind: VerificationCaseKind.optional(),
    past_24h: z.enum(['true', 'false']).optional(),
    q: z.string().trim().min(VERIFICATION_LIMITS.search_min).max(80).optional(),
    sort: z.enum(['waiting', 'newest']).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  })
  .strict();
export type AdminVerificationQuery = z.infer<typeof AdminVerificationQuery>;

const ProfessionalRef = z
  .object({
    id,
    display_name: z.string(),
    business_name: z.string().nullable(),
    primary_category: z.object({ id, name: z.string() }).strict(),
  })
  .strict();

export const AdminVerificationRow = z
  .object({
    id,
    kind: VerificationCaseKind,
    status: VerificationCaseStatus,
    professional: ProfessionalRef,
    submitted_at: isoInstant,
    waiting_s: z.number().int().nonnegative(),
    sla_due_at: isoInstant,
    sla_breached: z.boolean(),
    replaced_at: isoInstant.nullable(),
    documents_count: z.number().int().nonnegative(),
    documents_scanning: z.number().int().nonnegative(),
    possible_duplicate: z.boolean(),
    requires_coa: z.boolean(),
    decided_at: isoInstant.nullable(),
    decided_by_name: z.string().nullable(),
  })
  .strict();
export type AdminVerificationRow = z.infer<typeof AdminVerificationRow>;

export const AdminVerificationList = z
  .object({
    items: z.array(AdminVerificationRow),
    /** For the tabs and the rail badge (NTF-07, NTF-09 are the badge count, D-P7-14). */
    counts: z
      .object({
        pending: z.number().int().nonnegative(),
        needs_more: z.number().int().nonnegative(),
        past_24h: z.number().int().nonnegative(),
      })
      .strict(),
    total: z.number().int().nonnegative(),
    page: z.number().int().min(1),
  })
  .strict();
export type AdminVerificationList = z.infer<typeof AdminVerificationList>;

const StaffStamp = z.object({ name: z.string(), at: isoInstant }).strict();

export const AdminVerificationDocument = z
  .object({
    id,
    slot: VerificationSlot,
    doc_type: VerificationDocType,
    file_id: id.nullable(),
    back_file_id: id.nullable(),
    file_state: z.enum(['scanning', 'ready', 'blocked', 'deleted']),
    /** When the front photo was uploaded (the ADM-24 facts row, "uploaded ..."). */
    uploaded_at: isoInstant.nullable(),
    has_id_number: z.boolean(),
    id_number_last4: z.string().nullable(),
    status: VerificationDocStatus,
    reason_code: VerificationReasonCode.nullable(),
    note: z.string().nullable(),
    decided: StaffStamp.nullable(),
    replaced_at: isoInstant.nullable(),
  })
  .strict();
export type AdminVerificationDocument = z.infer<typeof AdminVerificationDocument>;

export const AdminVerificationReference = z
  .object({
    index: z.number().int().min(0),
    name: z.string().nullable(),
    relation: z.string(),
    phone_last4: z.string().nullable(),
    outcome: ReferenceOutcome,
    outcome_note: z.string().nullable(),
    needs_replacement: z.boolean(),
    contacted: StaffStamp.nullable(),
    erased_at: isoInstant.nullable(),
  })
  .strict();
export type AdminVerificationReference = z.infer<typeof AdminVerificationReference>;

/** The case-level COA record (route 11 answers with it). */
export const AdminVerificationCoa = z
  .object({
    required: z.boolean(),
    result: CoaCheckResult.nullable(),
    checked_on: isoDate.nullable(),
    checked_by_name: z.string().nullable(),
  })
  .strict();
export type AdminVerificationCoa = z.infer<typeof AdminVerificationCoa>;

/** 7. GET /admin/verifications/{id} (X-Access-Reason; audit `verification.read_private` first). */
export const AdminVerificationCase = z
  .object({
    id,
    kind: VerificationCaseKind,
    status: VerificationCaseStatus,
    requirements_version: z.string(),
    requirements_is_placeholder: z.boolean(),
    submitted_at: isoInstant,
    sla_due_at: isoInstant,
    sla_breached: z.boolean(),
    decided: StaffStamp.nullable(),
    decision_reason_code: VerificationReasonCode.nullable(),
    decision_note: z.string().nullable(),
    /** The staff reason recorded with the decision (the audit row), for the read-only case. */
    decision_reason: z.string().nullable(),
    professional: z
      .object({
        id,
        display_name: z.string(),
        business_name: z.string().nullable(),
        categories: z.array(z.object({ id, name: z.string(), requires_coa: z.boolean() }).strict()),
        primary_category_id: id,
        localities: z.array(z.object({ id, name: z.string() }).strict()),
        years_experience: z.number().int().nullable(),
        gstin_last4: z.string().nullable(),
        coa_registration_no: z.string().nullable(),
        portfolio_count: z.number().int().nonnegative(),
        verification_status: ProfessionalVerificationStatus,
        deletion_requested_at: isoInstant.nullable(),
        erase_after: isoInstant.nullable(),
      })
      .strict(),
    documents: z.array(AdminVerificationDocument),
    references: z.array(AdminVerificationReference),
    coa: AdminVerificationCoa,
    /** Kind of match only, never the other account (D-P7-12, D-P7-28). */
    possible_duplicates: z.array(
      z.object({ matched_on: z.enum(['gstin', 'id_number', 'phone']) }).strict(),
    ),
    previous_decisions: z.array(
      z
        .object({
          kind: VerificationEventKind,
          at: isoInstant,
          by_name: z.string().nullable(),
          reason_code: z.string().nullable(),
        })
        .strict(),
    ),
    proposed_change: z
      .object({ field: z.string(), from: z.string().nullable(), to: z.string().nullable() })
      .strict()
      .nullable(),
    preview: z
      .object({
        headline: z.string().nullable(),
        bio: z.string().nullable(),
        cover_file_id: id.nullable(),
        projects: z.array(
          z.object({ id, title: z.string(), image_file_ids: z.array(id) }).strict(),
        ),
      })
      .strict(),
  })
  .strict();
export type AdminVerificationCase = z.infer<typeof AdminVerificationCase>;

/** 8. POST /admin/verifications/{id}/reveal (X-Access-Reason; 30 per hour; `no-store`). */
export const RevealRequest = z.discriminatedUnion('field', [
  z.object({ field: z.literal('id_number'), document_id: id }).strict(),
  z
    .object({
      field: z.literal('reference_phone'),
      reference_index: z
        .number()
        .int()
        .min(0)
        .max(VERIFICATION_LIMITS.references_max - 1),
    })
    .strict(),
]);
export type RevealRequest = z.infer<typeof RevealRequest>;

export const RevealResult = z
  .object({
    field: z.enum(['id_number', 'reference_phone']),
    target_id: z.string(),
    value: z.string(),
  })
  .strict();
export type RevealResult = z.infer<typeof RevealResult>;

const DecisionNote = z.string().trim().max(VERIFICATION_LIMITS.decision_note_max);

/** The note an unmasked Aadhaar image is sent back with (D-P7-04, ADM-24 frame). */
export const AADHAAR_UNMASKED_NOTE = 'Upload a masked Aadhaar showing only the last 4 digits.';

/** 9. PATCH /admin/verifications/{id}/documents/{documentId} (X-Action-Reason, D-P7-34). */
export const DocumentDecision = z
  .object({
    status: z.enum(['accepted', 'needs_more', 'rejected']),
    reason_code: VerificationReasonCode.optional(),
    note: DecisionNote.optional(),
    /**
     * An unmasked Aadhaar image (MVP-D-083, D-P7-04): only with "Needs a new copy" and
     * `document_type_not_accepted`; the photos are deleted at once and the fixed note is used.
     */
    aadhaar_unmasked: z.literal(true).optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.status === 'accepted' && d.reason_code) {
      ctx.addIssue({ code: 'custom', path: ['reason_code'], message: 'not_for_accepted' });
    }
    if (
      d.aadhaar_unmasked &&
      (d.status !== 'needs_more' || d.reason_code !== 'document_type_not_accepted')
    ) {
      ctx.addIssue({ code: 'custom', path: ['aadhaar_unmasked'], message: 'aadhaar_rule' });
    }
    if (d.reason_code === 'other' && !d.note) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'note_required_for_other' });
    }
  });
export type DocumentDecision = z.infer<typeof DocumentDecision>;

/** 10. PATCH /admin/verifications/{id}/references/{index} (X-Action-Reason). */
export const ReferenceOutcomeUpdate = z
  .object({
    outcome: z.enum(['confirmed', 'not_confirmed', 'unreachable']),
    outcome_note: z.string().trim().max(VERIFICATION_LIMITS.outcome_note_max).optional(),
  })
  .strict();
export type ReferenceOutcomeUpdate = z.infer<typeof ReferenceOutcomeUpdate>;

/** 11. POST /admin/verifications/{id}/coa-check (X-Action-Reason). */
export const CoaCheck = z
  .object({
    result: CoaCheckResult,
    checked_on: isoDate,
    note: z.string().trim().max(VERIFICATION_LIMITS.outcome_note_max).optional(),
  })
  .strict();
export type CoaCheck = z.infer<typeof CoaCheck>;

/**
 * 12. POST /admin/verifications/{id}/decision. X-Action-Reason C1 for verified and needs_more,
 * C2 (at least 10 characters) for rejected. Rules (D-P7-11): needs_more and rejected need a
 * reason code; rejected also needs a note for the professional.
 */
export const VerificationDecision = z
  .object({
    outcome: z.enum(['verified', 'needs_more', 'rejected']),
    reason_code: VerificationReasonCode.optional(),
    note: DecisionNote.optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.outcome === 'verified' && d.reason_code) {
      ctx.addIssue({ code: 'custom', path: ['reason_code'], message: 'not_for_verified' });
    }
    if (d.outcome === 'rejected' && !d.note) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'note_required_for_rejected' });
    }
  });
export type VerificationDecision = z.infer<typeof VerificationDecision>;

export const VerificationDecisionResult = z
  .object({ case: AdminVerificationCase, next_case_id: id.nullable() })
  .strict();
export type VerificationDecisionResult = z.infer<typeof VerificationDecisionResult>;

/** 409 `INVALID_STATE` details when a colleague decided first (the ADM-24 banner). */
export const DecidedFirstDetails = z
  .object({
    reason: z.literal('already_decided'),
    status: VerificationCaseStatus,
    decided_by: z.string().nullable(),
    decided_at: isoInstant.nullable(),
  })
  .strict();
export type DecidedFirstDetails = z.infer<typeof DecidedFirstDetails>;

/** 422 `DECISION_INCOMPLETE` details: which rule is not met (D-P7-11). */
export const DecisionIncompleteDetails = z
  .object({
    rules: z.array(
      z.enum([
        'documents_not_accepted',
        'references_not_confirmed',
        'files_scanning',
        'coa_not_matched',
        'nothing_sent_back',
      ]),
    ),
  })
  .strict();
export type DecisionIncompleteDetails = z.infer<typeof DecisionIncompleteDetails>;

/** 422 `MISSING_DOCUMENTS` details: the slots, references and first project still missing. */
export const MissingDocumentsDetails = z
  .object({
    slots: z.array(VerificationSlot),
    references_missing: z.number().int().nonnegative(),
    first_project: z.boolean(),
  })
  .strict();
export type MissingDocumentsDetails = z.infer<typeof MissingDocumentsDetails>;
