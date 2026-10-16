import { Inject, Injectable } from '@nestjs/common';
import {
  VerificationEventKind,
  type ProfessionalDashboard,
  type ReferenceOutcome,
  type VerificationDocType,
  type VerificationReasonCode,
  type VerificationRequirementsDetail,
  type VerificationStatusView,
} from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import { FIELD_CRYPTO, type FieldCrypto } from '../../common/field-crypto';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { requirementsStandard, slotRequiredFor, type RequirementsStandard } from './requirements';
import { OPEN_CASE_STATUSES } from './state';
import {
  checkedDocTypes,
  latestCase,
  type CaseRow,
  type DocumentRow,
  type Runner,
} from './verification-reads';

type VerificationReferenceItem = schema.VerificationReferenceItem;

export type ProRow = typeof schema.professionals.$inferSelect;

/** Case statuses after a staff decision: only then do per-item results reach the owner (D-P7-37). */
const DECIDED: ReadonlySet<string> = new Set(['needs_more', 'verified', 'rejected']);
/** The header chip says "Verified" for this long after the decision (D-P7-22, D-P7-56). */
const VERIFIED_CHIP_MS = 24 * 3_600_000;
const PROPOSED_FIELDS = new Set([
  'business_name',
  'gstin',
  'coa_registration_no',
  'primary_category',
  'coa_category',
]);

/** A reference sent back reads as the 07 reason code the decision would carry (D-P7-61). */
const REFERENCE_REASON: Partial<Record<ReferenceOutcome, VerificationReasonCode>> = {
  unreachable: 'reference_unreachable',
  not_confirmed: 'reference_negative',
};

/**
 * Owner read models for verification (P7-PLAN §5 routes 1, 4 and 5): the requirements resolved
 * for the professional, the P-11 status, the P-10 dashboard, and the duplicate flags staff see
 * (2.3). No ID number and no reference phone ever leaves here; the owner sees the names of the
 * references they gave until a final decision erases them.
 */
@Injectable()
export class VerificationViews {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(FIELD_CRYPTO) private readonly crypto: FieldCrypto,
    private readonly settings: SettingsService,
  ) {}

  /** The standard from the setting, whichever shape is stored (never the raw setting). */
  async standard(): Promise<RequirementsStandard> {
    return requirementsStandard(
      await this.settings.get(
        SETTING.verificationRequirements.key,
        SETTING.verificationRequirements.schema,
      ),
    );
  }

  async slaHours(): Promise<number> {
    return this.settings.get(SETTING.verificationSlaHours.key, SETTING.verificationSlaHours.schema);
  }

  /** The professional row of a member, or null when they have none. */
  async professional(userId: string, runner: Runner = this.db.db): Promise<ProRow | null> {
    const [row] = await runner
      .select()
      .from(schema.professionals)
      .where(and(eq(schema.professionals.userId, userId), isNull(schema.professionals.deletedAt)));
    return row ?? null;
  }

  async requireProfessional(userId: string, runner: Runner = this.db.db): Promise<ProRow> {
    const row = await this.professional(userId, runner);
    if (!row) throw new ApiError('NOT_FOUND', { reason: 'not_started' });
    return row;
  }

  /** Held categories (primary and additional) with the COA flag. */
  async heldCategories(pro: ProRow, runner: Runner = this.db.db) {
    const additional = await runner
      .select({ id: schema.professionalCategories.categoryId })
      .from(schema.professionalCategories)
      .where(eq(schema.professionalCategories.professionalId, pro.id));
    const ids = [pro.primaryCategoryId, ...additional.map((a) => a.id)];
    return runner
      .select({
        id: schema.categories.id,
        requiresRegistration: schema.categories.requiresRegistration,
      })
      .from(schema.categories)
      .where(inArray(schema.categories.id, ids));
  }

  /** Route 1: GET /verification/requirements, resolved for the signed-in member (VERIFY-001). */
  async requirements(userId: string): Promise<VerificationRequirementsDetail> {
    const standard = await this.standard();
    const pro = await this.professional(userId);
    const coaCategories = await this.db.db
      .select({ id: schema.categories.id })
      .from(schema.categories)
      .where(
        and(
          eq(schema.categories.requiresRegistration, 'coa'),
          eq(schema.categories.status, 'active'),
        ),
      )
      .orderBy(asc(schema.categories.sortOrder), asc(schema.categories.id));
    const held = pro ? await this.heldCategories(pro) : [];
    const businessName = pro?.businessName ?? null;
    return {
      version: standard.version,
      is_placeholder: standard.isPlaceholder,
      slots: standard.slots.map((s) => ({
        slot: s.slot,
        required: s.required,
        required_for_me: slotRequiredFor(s, { businessName }),
        documents: s.documents.map((d) => ({
          doc_type: d.docType,
          accepts_id_number: d.acceptsIdNumber,
          id_number_rule: d.idNumberRule,
        })),
      })),
      mime_allowed: standard.mimeAllowed,
      max_photos_per_document: standard.maxPhotosPerDocument,
      references: { required: standard.referencesRequired },
      first_project: {
        required: standard.firstProject.required,
        min_attached_photos: standard.firstProject.minAttachedPhotos,
      },
      coa: {
        required_for_category_ids: coaCategories.map((c) => c.id),
        required_for_me: held.some((c) => c.requiresRegistration === 'coa'),
        number_on_profile: Boolean(pro?.coaRegistrationNo),
      },
    };
  }

  async documents(caseId: string, runner: Runner = this.db.db): Promise<DocumentRow[]> {
    return runner
      .select()
      .from(schema.verificationDocuments)
      .where(eq(schema.verificationDocuments.caseId, caseId))
      .orderBy(asc(schema.verificationDocuments.createdAt), asc(schema.verificationDocuments.slot));
  }

  /** Documents in the standard's slot order (photo ID first), unknown slots last. */
  private async inSlotOrder(docs: DocumentRow[]): Promise<DocumentRow[]> {
    const order = (await this.standard()).slots.map((s) => s.slot);
    const rank = (slot: string) => {
      const i = order.indexOf(slot);
      return i === -1 ? order.length : i;
    };
    return [...docs].sort((a, b) => rank(a.slot) - rank(b.slot));
  }

  /** Route 4: GET /professionals/me/verification (P-11). */
  async status(pro: ProRow, runner: Runner = this.db.db): Promise<VerificationStatusView> {
    const c = await latestCase(runner, pro.id);
    const events = await runner
      .select({ kind: schema.verificationEvents.kind, at: schema.verificationEvents.createdAt })
      .from(schema.verificationEvents)
      .where(eq(schema.verificationEvents.professionalId, pro.id))
      .orderBy(asc(schema.verificationEvents.createdAt), asc(schema.verificationEvents.id));
    const lastRejection =
      pro.verificationStatus === 'rejected' ? await this.lastRejected(pro.id, runner) : null;
    return {
      verification_status: pro.verificationStatus,
      verified_at: iso(pro.verifiedAt),
      coa_checked_at: iso(pro.coaCheckedAt),
      current_case: c ? await this.ownCase(c, runner) : null,
      proposed_change: proposedChange(c),
      revocation:
        pro.verificationSuspendedAt && pro.verificationSuspensionReasonCode
          ? {
              reason_code: pro.verificationSuspensionReasonCode,
              since: pro.verificationSuspendedAt.toISOString(),
            }
          : null,
      last_rejection:
        lastRejection?.decisionReasonCode && lastRejection.decidedAt
          ? {
              reason_code: lastRejection.decisionReasonCode,
              note: lastRejection.decisionNote,
              at: lastRejection.decidedAt.toISOString(),
            }
          : null,
      history: events
        .filter((e) => VerificationEventKind.safeParse(e.kind).success)
        .map((e) => ({ kind: e.kind, at: e.at.toISOString() })),
      facts: await this.facts(pro, runner),
    };
  }

  /** Facts homeowners may see once verified (H-33 in P8): types and dates, never numbers. */
  async facts(pro: ProRow, runner: Runner = this.db.db) {
    return {
      verified_at: pro.verificationStatus === 'verified' ? iso(pro.verifiedAt) : null,
      checked_doc_types: await checkedDocTypes(runner, pro.id, pro.verificationStatus),
      coa_checked_at: iso(pro.coaCheckedAt),
    };
  }

  /** The case as its owner sees it: results only after the decision (D-P7-37). */
  private async ownCase(
    c: CaseRow,
    runner: Runner,
  ): Promise<NonNullable<VerificationStatusView['current_case']>> {
    const decided = DECIDED.has(c.status);
    const docs = await this.inSlotOrder(await this.documents(c.id, runner));
    return {
      id: c.id,
      kind: c.kind,
      status: c.status,
      submitted_at: c.submittedAt.toISOString(),
      decided_at: decided ? iso(c.decidedAt) : null,
      decision_reason_code: decided ? c.decisionReasonCode : null,
      decision_note: decided ? c.decisionNote : null,
      documents: docs.map((d) => ({
        id: d.id,
        slot: d.slot,
        doc_type: d.docType as VerificationDocType,
        status: decided ? d.status : 'pending',
        reason_code: decided ? d.reasonCode : null,
        note: decided ? d.note : null,
        decided_at: decided ? iso(d.decidedAt) : null,
        has_back: d.backFileId !== null,
        file_id: d.fileId,
        replaced_at: iso(d.replacedAt),
      })),
      references: c.referencesData.map((r, index) => ({
        index,
        name: this.referenceName(r),
        relation: r.relation,
        status: decided ? r.outcome : 'pending',
        needs_replacement: decided ? r.needs_replacement : false,
      })),
    };
  }

  /** The owner gave this name; it is opened for them only, and is null once erased. */
  private referenceName(r: VerificationReferenceItem): string | null {
    if (r.erased_at || !r.name_enc || r.enc_key_version === null) return null;
    if (!this.crypto.configured) throw new ApiError('SERVICE_UNAVAILABLE', { reason: 'keys' });
    return this.crypto.openText('vref.name', r.name_enc, r.enc_key_version);
  }

  private async lastRejected(professionalId: string, runner: Runner): Promise<CaseRow | null> {
    const [row] = await runner
      .select()
      .from(schema.verificationCases)
      .where(
        and(
          eq(schema.verificationCases.professionalId, professionalId),
          eq(schema.verificationCases.status, 'rejected'),
        ),
      )
      .orderBy(desc(schema.verificationCases.decidedAt))
      .limit(1);
    return row ?? null;
  }

  /** Route 5: GET /professionals/me/dashboard (P-10, P7.5-01). */
  async dashboard(pro: ProRow, runner: Runner = this.db.db): Promise<ProfessionalDashboard> {
    const state = pro.verificationStatus;
    const c = await latestCase(runner, pro.id);
    const items: ProfessionalDashboard['banner']['items'] = [];
    let decidedAt: string | null = null;
    let reasonCode: ProfessionalDashboard['banner']['reason_code'] = null;
    if (c && (state === 'needs_more' || state === 'rejected') && DECIDED.has(c.status)) {
      decidedAt = iso(c.decidedAt);
      reasonCode = c.decisionReasonCode;
      if (c.status === 'needs_more') {
        for (const d of await this.inSlotOrder(await this.documents(c.id, runner))) {
          if (d.status === 'needs_more' || d.status === 'rejected') {
            items.push({
              kind: 'document',
              doc_type: d.docType as VerificationDocType,
              reason_code: d.reasonCode,
              note: d.note,
            });
          }
        }
        for (const r of c.referencesData) {
          if (r.needs_replacement) {
            items.push({
              kind: 'reference',
              doc_type: null,
              reason_code: REFERENCE_REASON[r.outcome] ?? null,
              note: null,
            });
          }
        }
      }
    } else if (state === 'verified') {
      decidedAt = iso(pro.verifiedAt);
    } else if (state === 'suspended') {
      reasonCode = pro.verificationSuspensionReasonCode;
    }
    const [views] =
      state === 'verified'
        ? await runner
            .select({ n: sql<number>`count(*)::int` })
            .from(schema.analyticsEvents)
            .where(
              and(
                eq(schema.analyticsEvents.name, 'profile_viewed'),
                eq(schema.analyticsEvents.entityId, pro.id),
                gt(schema.analyticsEvents.occurredAt, sql`now() - interval '7 days'`),
              ),
            )
        : [];
    const [deletion] = await runner
      .select({ executeAfter: schema.dataRequests.executeAfter })
      .from(schema.dataRequests)
      .where(
        and(
          eq(schema.dataRequests.userId, pro.userId),
          eq(schema.dataRequests.kind, 'deletion'),
          eq(schema.dataRequests.status, 'pending'),
        ),
      );
    return {
      banner: {
        state,
        items,
        decided_at: decidedAt,
        suspended_at: iso(pro.verificationSuspendedAt),
        reason_code: reasonCode,
      },
      chip: {
        state,
        first_session_after_decision:
          state === 'verified' && (await this.recentlyVerified(pro.id, runner)),
      },
      missing_items: pro.profileMissingItems,
      counts:
        state === 'verified' ? { profile_views_7d: Number(views?.n ?? 0), enquiries_7d: 0 } : null,
      deletion: deletion?.executeAfter
        ? { execute_after: deletion.executeAfter.toISOString() }
        : null,
      onboarding_done: pro.onboardingCompletedAt !== null,
    };
  }

  /** A verified or reinstated event in the last 24 hours (D-P7-56). */
  private async recentlyVerified(professionalId: string, runner: Runner): Promise<boolean> {
    const [row] = await runner
      .select({ at: schema.verificationEvents.createdAt })
      .from(schema.verificationEvents)
      .where(
        and(
          eq(schema.verificationEvents.professionalId, professionalId),
          inArray(schema.verificationEvents.kind, ['verified', 'reinstated']),
        ),
      )
      .orderBy(desc(schema.verificationEvents.createdAt))
      .limit(1);
    return row !== undefined && Date.now() - row.at.getTime() < VERIFIED_CHIP_MS;
  }

  /**
   * Possible duplicates of a case (D-P7-12, VERIFY-007, MVP-D-065), computed on read and never
   * blocking: the same blind index under the same document type on another professional's case,
   * or the profile GSTIN on another live profile or behind another professional's GST
   * certificate. Kind of match only: never the other account or the number.
   */
  async possibleDuplicates(
    caseId: string,
    runner: Runner = this.db.db,
  ): Promise<{ matched_on: 'gstin' | 'id_number' }[]> {
    const [c] = await runner
      .select({ professionalId: schema.verificationCases.professionalId })
      .from(schema.verificationCases)
      .where(eq(schema.verificationCases.id, caseId));
    if (!c) return [];
    const flags: { matched_on: 'gstin' | 'id_number' }[] = [];
    const idMatch = await runner.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n
        FROM verification_documents mine
        JOIN verification_documents other
          ON other.doc_type = mine.doc_type AND other.id_number_hmac = mine.id_number_hmac
        JOIN verification_cases oc ON oc.id = other.case_id
       WHERE mine.case_id = ${caseId}
         AND mine.id_number_hmac IS NOT NULL
         AND oc.professional_id <> ${c.professionalId}`);
    if (Number(idMatch[0]?.n ?? 0) > 0) flags.push({ matched_on: 'id_number' });

    const [pro] = await runner
      .select({ gstin: schema.professionals.gstin })
      .from(schema.professionals)
      .where(eq(schema.professionals.id, c.professionalId));
    if (pro?.gstin) {
      const [sameProfile] = await runner
        .select({ id: schema.professionals.id })
        .from(schema.professionals)
        .where(
          and(
            eq(schema.professionals.gstin, pro.gstin),
            ne(schema.professionals.id, c.professionalId),
            isNull(schema.professionals.deletedAt),
          ),
        )
        .limit(1);
      let gstinMatch = sameProfile !== undefined;
      if (!gstinMatch && this.crypto.configured) {
        const index = this.crypto.blindIndex('gst_certificate', pro.gstin);
        const rows = await runner.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n
            FROM verification_documents d
            JOIN verification_cases oc ON oc.id = d.case_id
           WHERE d.doc_type = 'gst_certificate' AND d.id_number_hmac = ${index}
             AND oc.professional_id <> ${c.professionalId}`);
        gstinMatch = Number(rows[0]?.n ?? 0) > 0;
      }
      if (gstinMatch) flags.push({ matched_on: 'gstin' });
    }
    return flags;
  }
}

function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function proposedChange(c: CaseRow | null): VerificationStatusView['proposed_change'] {
  if (!c || c.kind !== 're_review' || !OPEN_CASE_STATUSES.has(c.status)) return null;
  const field = Object.keys(c.proposedChanges ?? {}).find((k) => PROPOSED_FIELDS.has(k));
  if (!field) return null;
  return {
    field: field as NonNullable<VerificationStatusView['proposed_change']>['field'],
    submitted_at: c.submittedAt.toISOString(),
  };
}
